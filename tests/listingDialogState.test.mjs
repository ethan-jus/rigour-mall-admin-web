import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createServer } from 'vite'
import { createRenderer, ssrContextKey } from 'vue'

async function mount(t, path, props = {}) {
  const vite = await createServer({
    server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    plugins: [{
      name: 'listing-permissions', enforce: 'pre',
      resolveId(id) {
        if (id === '../router') return 'virtual:listing-permissions'
        if (id === './PromotionItemEditor.vue') return 'virtual:promotion-item-editor'
      },
      load(id) {
        if (id === 'virtual:listing-permissions') return 'export const hasGlobalPermission = () => true, linkFor = () => ""'
        if (id === 'virtual:promotion-item-editor') return 'export default {}'
      },
    }],
  })
  t.after(() => vite.close())
  const { default: view } = await vite.ssrLoadModule('/src/' + path + '.vue')
  const toast = await vite.ssrLoadModule('/src/toast.ts')
  const renderer = createRenderer({
    createComment: () => ({}), insert() {}, remove() {}, parentNode: () => null, nextSibling: () => null,
  })
  const app = renderer.createApp({ ...view, render: () => null }, props)
  app.provide(ssrContextKey, { modules: new Set() })
  const vm = app.mount({})
  t.after(() => { app.unmount(); toast.clearToast() })
  await setImmediate()
  toast.clearToast()
  return { state: vm.$.setupState, toast }
}

const gift = { skuCode: 'G1', quantity: 2, unitMode: 'CASE' }
const promotion = {
  ruleNo: 'TEST', ruleType: 'DEFAULT_GIFT', version: 3, status: 'DRAFT', enabled: true,
  minOrderAmount: 120, gift, allowedActions: ['ACTIVATE', 'EDIT'],
}
const labels = { promotionUnit: { CASE: '整箱', SINGLE: '单个' } }

for (const ruleType of ['DEFAULT_GIFT', 'PRODUCT_GIFT']) {
  test(ruleType + ' 选品加载或失败时阻止提交，重试后保留修改并可保存', async t => {
    const pending = Promise.withResolvers()
    const saved = []
    const save = draft => saved.push(draft)
    let calls = 0
    t.mock.method(globalThis, 'fetch', async () => ++calls === 1 ? pending.promise : Response.json([{ skus: [gift] }]))
    const { state, toast } = await mount(t, 'views/PromotionEditor', {
      formId: 'TEST', ruleType, labels, busy: false, rule: { ...promotion, ruleType, condition: gift },
      onSave: save, onSaveDefault: save,
    })
    assert.equal(state.productsReady, false)
    state.amount = 188
    state.save()
    assert.match(toast.currentToast.value.message, /正在加载/)
    pending.reject(new TypeError('fetch failed'))
    await setImmediate()
    assert.equal(state.productsReady, false)
    state.save()
    assert.match(toast.currentToast.value.message, /重新加载/)
    assert.equal(saved.length, 0)
    state.loadProducts()
    state.loadProducts()
    await setImmediate()
    assert.equal(calls, 2)
    assert.equal(state.productsReady, true)
    state.save()
    assert.equal(saved.length, 1)
    assert.equal(saved[0].minOrderAmount, 188)
  })
}

test('默认满额赠有修改时不能使旧配置生效，还原后可生效，刷新失败必须重试', async t => {
  const writes = []
  let refreshFails = false
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.endsWith('/saleable-options')) return Response.json([])
    if (init.method === 'PATCH') {
      writes.push(JSON.parse(init.body))
      return Response.json({})
    }
    if (refreshFails) throw new TypeError('fetch failed')
    return Response.json({ items: [], total: 0, size: 10, page: 1, defaultPromotion: promotion })
  })
  const { state } = await mount(t, 'views/PromotionManager', { labels })
  const { state: editor } = await mount(t, 'views/PromotionEditor', {
    formId: 'TEST', ruleType: promotion.ruleType, labels, busy: false, rule: promotion,
  })
  state.defaultEditor = editor
  assert.match(state.defaultHint, /已保存/)
  for (const field of [{ skuCode: '' }, { skuCode: 'G2' }, { quantity: 3 }, { unitMode: 'SINGLE' }]) {
    Object.assign(editor.gift, field)
    assert.equal(state.defaultChanged, true)
    state.updateStatus(promotion)
    editor.resetDefault()
    assert.equal(state.defaultChanged, false)
  }
  editor.amount = 200
  assert.match(state.defaultHint, /尚未保存/)
  state.updateStatus(promotion)
  assert.deepEqual(writes, [])
  editor.amount = promotion.minOrderAmount
  refreshFails = true
  state.updateStatus(promotion)
  state.updateStatus(promotion)
  await setImmediate()
  assert(state.listError)
  state.updateStatus(promotion)
  assert.deepEqual(writes, [{ active: true, version: 3 }])
  refreshFails = false
  await state.loadPage()
  assert.equal(state.pending, false)
})

for (const listing of [true, false]) {
  test((listing ? '在售' : '促销') + '读取详情期间可退出，重开后旧结果及旧错误不干扰新详情', async t => {
    const old = Promise.withResolvers(), stale = Promise.withResolvers()
    let calls = 0, retries = 0
    t.mock.method(globalThis, 'fetch', async url => {
      if (url.endsWith('/OLD')) { calls++; return old.promise }
      if (url.endsWith('/STALE')) return stale.promise
      if (url.endsWith('/RETRY')) {
        if (!retries++) throw new TypeError('fetch failed')
        return Response.json({ name: '重试成功' })
      }
      if (url.endsWith('/NEW')) return Response.json({ name: '新记录' })
      return Response.json({ items: [], total: 0, size: 10, page: 1 })
    })
    const { state, toast } = await mount(t, listing ? 'pages/OnSale' : 'views/PromotionManager', listing ? {} : { labels: {} })
    const open = no => listing ? state.openDialog({ kind: 'edit', row: { saleProductNo: no } }) : state.open({ kind: 'edit', rule: { ruleNo: no } })
    const close = listing ? state.closeDialog : state.close
    open('OLD')
    state.loadDetail()
    assert.equal(calls, 1)
    assert.equal(state.detailTask.busy.value, true)
    close()
    assert.equal(listing ? state.dialog : state.view.kind, listing ? null : 'list')
    open('STALE')
    close()
    open('NEW')
    await setImmediate()
    assert.equal(state.detail.name, '新记录')
    old.resolve(Response.json({ name: '旧记录' }))
    stale.reject(new TypeError('fetch failed'))
    await setImmediate()
    assert.equal(state.detail.name, '新记录')
    assert.equal(toast.currentToast.value, undefined)
    close()
    open('RETRY')
    await setImmediate()
    assert(state.detailTask.error.value)
    state.loadDetail()
    await setImmediate()
    assert.equal(state.detail.name, '重试成功')
    assert.equal(state.detailTask.error.value, '')
  })
}

test('模板下载复用同一请求，不阻止关闭导入弹窗', async t => {
  const pending = Promise.withResolvers()
  let requests = 0, closed = false
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/import-template')) { requests++; return pending.promise }
    return Response.json({ items: [], total: 0, size: 10, page: 1 })
  })
  const { state } = await mount(t, 'pages/OnSale')
  state.downloadTemplate()
  const { state: dialog } = await mount(t, 'views/ListingImportDialog', {
    labels: {}, canEdit: true, templateBusy: state.templateBusy, onClose: () => { closed = true },
  })
  assert(state.templateBusy)
  dialog.close()
  assert(closed)
  state.downloadTemplate()
  assert.equal(requests, 1)
  pending.reject(new TypeError('fetch failed'))
  await setImmediate()
  assert.equal(state.templateBusy, false)
})
