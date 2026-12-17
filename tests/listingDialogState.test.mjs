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
        if (id === './PromotionEditor.vue') return 'virtual:promotion-editor'
      },
      load(id) {
        if (id === 'virtual:listing-permissions') return 'export const hasGlobalPermission = () => true, linkFor = () => ""'
        if (id === 'virtual:promotion-editor') return 'export default {}'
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
