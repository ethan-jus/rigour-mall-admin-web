import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createServer } from 'vite'
import { createRenderer, createSSRApp, nextTick, reactive, ssrContextKey } from 'vue'
import { renderToString } from 'vue/server-renderer'

async function mount(t, path, props = {}, grants) {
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
        if (id === 'virtual:listing-permissions') {
          return 'export const hasGlobalPermission = ' + (grants ? 'k => (' + JSON.stringify(grants) + ')[k] === "ALL"' : '() => true') + ', linkFor = () => ""'
        }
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
  return { state: vm.$.setupState, toast, render: () => renderToString(createSSRApp(view, props)) }
}

const gift = { skuCode: 'G1', quantity: 2, unitMode: 'CASE' }
const promotion = {
  ruleNo: 'TEST', ruleType: 'DEFAULT_GIFT', version: 3, status: 'DRAFT', enabled: true,
  minOrderAmount: 120, gift, allowedActions: ['ACTIVATE', 'EDIT'],
}
const labels = { promotionUnit: { CASE: '整箱', SINGLE: '单个' } }

for (const ruleType of ['DEFAULT_GIFT', 'PRODUCT_GIFT']) {
  test(ruleType + ' 新建按原型预填金额，已有规则继续使用保存值', async t => {
    const props = { formId: 'TEST', ruleType, labels, busy: true }
    const { state } = await mount(t, 'views/PromotionEditor', { ...props, rule: null })
    assert.equal(state.amount, ruleType === 'DEFAULT_GIFT' ? 2000 : 500)
    assert.equal(state.defaultChanged, false)
    const existing = { ...promotion, ruleType, minOrderAmount: ruleType === 'DEFAULT_GIFT' ? 1 : 0 }
    const { state: edited } = await mount(t, 'views/PromotionEditor', { ...props, rule: existing })
    assert.equal(edited.amount, existing.minOrderAmount)
  })

  test(ruleType + ' 选品加载或失败时阻止提交，重试后保留修改并可保存', async t => {
    const pending = Promise.withResolvers()
    const saved = []
    const save = draft => saved.push(draft)
    let calls = 0
    t.mock.method(globalThis, 'fetch', async () => ++calls === 1 ? pending.promise : Response.json([{ skus: [{ ...gift, defaultPackQty: 6 }] }]))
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
    state.gift.quantity = 400000000
    state.save()
    assert.equal(saved.length, 0)
    state.gift.quantity = 2
    state.gift.skuCode = 'HIDDEN'
    state.save()
    assert.equal(saved.length, 0)
    state.gift.skuCode = gift.skuCode
    state.save()
    assert.equal(saved.length, 1)
    assert.equal(saved[0].minOrderAmount, 188)
  })
}

test('默认满额赠有修改时不能使旧配置生效，还原后可生效，刷新失败必须重试', async t => {
  const writes = []
  let refreshFails = false
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.includes('scene=PROMOTION')) return Response.json([{ skus: [{ ...gift, defaultPackQty: 6 }] }])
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
  const withdrawn = { ...promotion, ruleType: 'PRODUCT_GIFT', condition: { ...gift, available: true, conditionListed: false } }
  assert.match(state.conditionHint(withdrawn), /条件商品未在售/)
  assert.equal(state.availabilityIssue(withdrawn), '')
  assert.equal(state.conditionHint({ ...withdrawn, condition: { ...gift, conditionListed: true } }), '')
  assert.equal(state.conditionHint({ ...withdrawn, condition: { ...gift, available: false, conditionListed: false } }), '')
  assert.equal(state.conditionHint({ ...withdrawn, condition: gift }), '')
  assert.equal(state.conditionHint({ ...promotion, gift: { ...gift, conditionListed: null } }), '')
  const unavailable = { ...promotion, gift: { ...gift, available: false } }
  assert.match(state.availabilityIssue(unavailable), /赠品不可用/)
  state.updateStatus(unavailable)
  assert.deepEqual(writes, [])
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
  const field = listing ? 'saleProductNo' : 'ruleNo'
  test((listing ? '在售' : '促销') + '拒绝其他编号或缺少编号的详情，重试仅回填原记录', async t => {
    const row = { [field]: 'A01', allowedActions: ['VIEW', 'EDIT'] }
    const responses = [{ ...row, [field]: 'A02' }, { allowedActions: ['EDIT'] }, row]
    const requests = []
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      if (url.endsWith('/A01')) {
        requests.push(init?.method ?? 'GET')
        return Response.json(responses.shift())
      }
      return Response.json({ items: [], total: 0, size: 10, page: 1 })
    })
    const { state } = await mount(t, listing ? 'pages/OnSale' : 'views/PromotionManager', listing ? {} : { labels })
    if (listing) state.openDialog({ kind: 'edit', row })
    else state.open({ kind: 'edit', rule: row })
    for (let i = 0; i < 2; i++) {
      await setImmediate()
      assert.equal(state.detail, null)
      assert.match(state.detailTask.error.value, /编号不匹配，请刷新列表/)
      state.loadDetail()
    }
    await setImmediate()
    assert.equal(state.detail[field], 'A01')
    assert.equal(state.detailTask.error.value, '')
    assert.deepEqual(requests, ['GET', 'GET', 'GET'])
  })

  test((listing ? '在售' : '促销') + '读取详情期间可退出，重开后旧结果及旧错误不干扰新详情', async t => {
    const old = Promise.withResolvers(), stale = Promise.withResolvers()
    let calls = 0, retries = 0
    t.mock.method(globalThis, 'fetch', async url => {
      if (url.endsWith('/OLD')) { calls++; return old.promise }
      if (url.endsWith('/STALE')) return stale.promise
      if (url.endsWith('/RETRY')) {
        if (!retries++) throw new TypeError('fetch failed')
        return Response.json({ [field]: 'RETRY', name: '重试成功' })
      }
      if (url.endsWith('/NEW')) return Response.json({ [field]: 'NEW', name: '新记录' })
      return Response.json({ items: [], total: 0, size: 10, page: 1 })
    })
    const { state, toast } = await mount(t, listing ? 'pages/OnSale' : 'views/PromotionManager', listing ? {} : { labels: {} })
    const open = no => listing ? state.openDialog({ kind: 'edit', row: { saleProductNo: no, allowedActions: ['EDIT'] } }) : state.open({ kind: 'edit', rule: { ruleNo: no, allowedActions: ['EDIT'] } })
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
    old.resolve(Response.json({ [field]: 'OLD', name: '旧记录' }))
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

test('在售操作缺少对应单据授权时不打开编辑、删除或详情', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ items: [], total: 0, size: 10, page: 1 }))
  const { state } = await mount(t, 'pages/OnSale')
  const row = { saleProductNo: 'ZS12', allowedActions: [] }
  for (const kind of ['edit', 'delete', 'detail']) {
    state.openDialog({ kind, row })
    assert.equal(state.dialog, null)
  }
})

test('在售菜单仅有个人范围促销、导入、新增和编辑时不能操作全局货架', async t => {
  const seen = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    seen.push([url, init?.method ?? 'GET'])
    return Response.json({ items: [], page: 1, size: 10, total: 0 })
  })
  const grants = { onSale: 'ALL', 'onSale.promotions': 'SELF', 'onSale.import': 'SELF', 'onSale.create': 'SELF', 'onSale.edit': 'SELF' }
  const { state } = await mount(t, 'pages/OnSale', {}, grants)
  const { state: promotions } = await mount(t, 'views/PromotionManager', { labels }, grants)
  seen.length = 0
  const row = { saleProductNo: 'ZS2', allowedActions: ['VIEW', 'EDIT', 'DELETE', 'PUBLISH'] }
  for (const kind of ['create', 'edit', 'delete']) {
    state.openDialog({ kind, row })
    promotions.open({ kind, rule: { ...promotion, allowedActions: ['EDIT', 'DELETE'] } })
    assert.equal(state.dialog, null)
    assert.equal(promotions.view.kind, 'list')
  }
  assert.equal(promotions.canToggleDefault, false)
  assert.equal(promotions.canSaveDefault, false)
  assert.equal(state.canImport, false)
  state.downloadTemplate()
  state.downloadExport()
  assert.deepEqual(state.actionsFor(row), [])
  assert.deepEqual(seen, [])
})

test('在售概览按已发布品类和在售池统计，停售商品数量包含待发布', async t => {
  const stats = { publishedCategoryCount: 2, totalCount: 12, onSaleCount: 8, visibleCount: 6, offShelfCount: 1, pendingCount: 3 }
  t.mock.method(globalThis, 'fetch', async () => Response.json({ items: [], total: 0, size: 10, page: 1, stats }))
  const { state } = await mount(t, 'pages/OnSale')
  assert.deepEqual(state.cards.map(card => card.value), [2, 12, 8, 4])
  assert.deepEqual(state.cards.map(card => card.foot), ['已发布品类', '已引入在售池', '小程序可见 6 个', '停售 / 待发布'])
})

test('促销按钮权限独立于货架操作，服务端未授权的动作仍不可用', async t => {
  const active = { ...promotion, status: 'ACTIVE', allowedActions: ['EDIT', 'DISABLE_DEFAULT', 'DEACTIVATE'] }
  const ordinary = { ...active, ruleType: 'PRODUCT_GIFT', allowedActions: ['EDIT', 'DELETE'] }
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push([url, init?.method ?? 'GET'])
    return Response.json({ items: [ordinary], total: 1, size: 10, page: 1, defaultPromotion: active })
  })
  const shelfOnly = { onSale: 'ALL', 'onSale.create': 'ALL', 'onSale.edit': 'ALL',
    'onSale.delete': 'ALL', 'onSale.status': 'ALL' }
  const { state } = await mount(t, 'views/PromotionManager', { labels }, shelfOnly)
  requests.length = 0
  assert.equal(state.canToggleDefault, false)
  assert.equal(state.canSaveDefault, false)
  assert.equal(state.defaultActionAllowed, false)
  state.toggleDefault()
  state.saveDefault({ enabled: false, version: 3 })
  state.open({ kind: 'edit', rule: ordinary })
  state.open({ kind: 'delete', rule: ordinary })
  assert.equal(state.view.kind, 'list')
  assert.deepEqual(requests, [])
  const grants = { onSale: 'ALL', 'onSale.promotions': 'ALL' }
  const { state: publisher } = await mount(t, 'views/PromotionManager', { labels }, grants)
  assert.equal(publisher.canToggleDefault, true)
  assert.equal(publisher.canSaveDefault, true)
  assert.equal(publisher.defaultActionAllowed, true)
  assert.equal(publisher.canOperate(ordinary, 'EDIT'), true)
  assert.equal(publisher.canOperate(ordinary, 'DELETE'), false)
  assert.equal(publisher.canOperate({ ...ordinary, status: 'DRAFT', activatedAt: null }, 'DELETE'), true)
  assert.equal(publisher.canOperate({ ...ordinary, allowedActions: [] }, 'EDIT'), false)
  publisher.open({ kind: 'create' })
  assert.equal(publisher.view.kind, 'create')
  const { state: shelf } = await mount(t, 'pages/OnSale', {}, grants)
  shelf.openDialog({ kind: 'create' })
  assert.equal(shelf.dialog, null)
  assert.deepEqual(shelf.actionsFor({ allowedActions: ['PUBLISH'] }), [])
})

test('在售新增和编辑提交时重新核对发布权限，不能通过表单改写商品状态', async t => {
  const writes = []
  const row = { saleProductNo: 'ZS17', status: 'PENDING', version: 1, allowedActions: ['EDIT', 'PUBLISH'] }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (init?.method && init.method !== 'GET') writes.push(init.method)
    return Response.json(url.endsWith('/ZS17') ? row : { items: [], total: 0, size: 10, page: 1 })
  })
  const grants = { onSale: 'ALL', 'onSale.create': 'ALL', 'onSale.edit': 'ALL', 'onSale.status': 'SELF' }
  const { state } = await mount(t, 'pages/OnSale', {}, grants)
  state.openDialog({ kind: 'create' })
  state.save({ status: 'ON_SALE' })
  state.closeDialog()
  state.openDialog({ kind: 'edit', row })
  await setImmediate()
  assert.equal(state.detail.saleProductNo, row.saleProductNo)
  state.save({ status: 'ON_SALE' })
  await setImmediate()
  assert.deepEqual(writes, [])
})

test('仅有在售和导入权限时可打开模板与新增导入，不能单条新增、覆盖或发布', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ items: [], page: 1, size: 10, total: 0 }))
  const grants = { onSale: 'ALL', 'onSale.import': 'ALL' }
  const { state: page } = await mount(t, 'pages/OnSale', {}, grants)
  assert.equal(page.canImport, true)
  page.openDialog({ kind: 'create' })
  assert.equal(page.dialog, null)
  assert.deepEqual(page.actionsFor({ allowedActions: ['EDIT', 'PUBLISH'] }), [])
  const props = { labels: { importMode: { CREATE_ONLY: '新增', CREATE_OR_UPDATE: '新增与更新' },
    duplicate: { SKIP: '跳过', OVERWRITE: '覆盖' } }, canEdit: false, templateBusy: false }
  const { state } = await mount(t, 'views/ListingImportDialog', props, grants)
  assert.equal(state.canImport, true)
  assert.deepEqual(state.options.modes.map(([code]) => code), ['CREATE_ONLY'])
  assert.deepEqual(state.options.strategies.map(([code]) => code), ['SKIP'])
  const { state: createOnly } = await mount(t, 'views/ListingImportDialog', props,
    { onSale: 'ALL', 'onSale.create': 'ALL' })
  assert.equal(createOnly.canImport, false)
})

test('在售导入复核菜单与全局编辑权限，过期弹窗不能继续覆盖', async t => {
  const labels = { importMode: { CREATE_ONLY: '新增', CREATE_OR_UPDATE: '新增与更新' },
    duplicate: { SKIP: '跳过', OVERWRITE: '覆盖' } }
  const grants = { onSale: 'ALL', 'onSale.create': 'ALL', 'onSale.import': 'ALL', 'onSale.edit': 'SELF' }
  const props = { labels, canEdit: true, templateBusy: false }
  const { state } = await mount(t, 'views/ListingImportDialog', props, grants)
  assert.equal(state.canImport, true)
  assert.deepEqual(state.options.modes.map(([mode]) => mode), ['CREATE_ONLY'])
  assert.deepEqual(state.options.strategies.map(([mode]) => mode), ['SKIP'])
  state.selectImportFile([new File(['SKU'], '导入.csv')])
  state.importMode = 'CREATE_OR_UPDATE'
  state.duplicateStrategy = 'OVERWRITE'
  state.submit()
  assert.match(state.error, /有效的导入方式/)
  const { state: hidden } = await mount(t, 'views/ListingImportDialog', props, { ...grants, onSale: 'SELF' })
  assert.equal(hidden.canImport, false)
})

test('在售主图、详情和编辑共用站内预览，换图关闭旧预览，失败图不能打开', async t => {
  const image = reactive({ file_key: 'a', url: '/photo-a' })
  const { state, render } = await mount(t, 'components/ListingImagePreview', { image, alt: '球杆', caption: '主图' })
  const html = await render()
  assert.match(html, /<button[^>]*aria-label="预览主图"/)
  assert.doesNotMatch(html, /<a\b|target="_blank"/)
  state.openPreview()
  assert.equal(state.previewOpen, true)
  state.previewFailed = true
  image.url = '/photo-b'
  await nextTick()
  assert.equal(state.previewOpen, false)
  state.openPreview()
  assert.equal(state.previewFailed, false)
  state.previewOpen = false
  state.unavailable = true
  state.openPreview()
  assert.equal(state.previewOpen, false)
  image.url = null
  await nextTick()
  assert.equal(state.unavailable, false)
  assert.match(await render(), /暂无预览/)
  state.openPreview()
  assert.equal(state.previewOpen, false)
})

test('买赠同名商品按各自 SKU 区分，保留门槛和赠送数量', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ items: [], total: 0, size: 10, page: 1 }))
  const { state } = await mount(t, 'views/PromotionManager', { labels })
  const condition = { ...gift, productName: '赛事台球', skuCode: 'BILLIARD001', quantity: 4 }
  const present = { ...gift, productName: '赛事台球', skuCode: 'BILLIARD002' }
  assert.equal(state.skuLabel(condition), 'SKU BILLIARD001')
  assert.equal(state.skuLabel(present), 'SKU BILLIARD002')
  assert.equal(state.quantityLabel(condition), '4整箱')
  assert.equal(state.quantityLabel(present), '2整箱')
  assert.equal(state.skuLabel({ ...present, skuCode: '' }), '—')
})

const saleLabels = {
  status: { PENDING: '待发布', ON_SALE: '在售', OFF_SHELF: '停售' },
  unit: { SINGLE: '单个', CASE: '整箱' }, productUnit: { 件: '件' }, productAuxUnit: { 箱: '箱' },
}
const item = {
  saleProductNo: 'ZS106', productCode: 'A01', productName: '球杆', categoryName: '训练配件',
  skuCode: 'A-06', spec: '标准', baseUnit: '件', baseSalePrice: 19.5, supplierName: '示例供应商',
  saleUnitMode: 'CASE', casePackQty: 6, boxQty: 6, status: 'ON_SALE', description: '球杆说明',
  version: 2, allowedActions: ['VIEW', 'EDIT', 'OFF_SHELF'],
  images: [{ file_key: 'main', url: '/main' }, { file_key: 'next', url: '/next' }],
}

test('在售新增、只读详情、列表编辑和二次确认分别使用当前标题与最新授权，取消不发写请求', async t => {
  const writes = []
  let allowedActions = item.allowedActions
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (init?.method && init.method !== 'GET') writes.push(init.method)
    return Response.json(url.endsWith('/ZS106') ? { ...item, allowedActions } : { items: [], total: 0, size: 10, page: 1 })
  })
  const { state } = await mount(t, 'pages/OnSale')
  state.openDialog({ kind: 'create' })
  assert.equal(state.dialogTitle, '新增 · 在售商品')
  assert.match(state.dialogDescription, /1–10 张/)
  state.closeDialog()
  state.openDialog({ kind: 'detail', row: item })
  await setImmediate()
  assert.equal(state.dialogTitle, '查看 · 球杆')
  assert.equal(state.dialogDescription, undefined)
  const original = state.detail
  state.openDialog({ kind: 'edit', row: original })
  assert.equal(state.dialog.kind, 'detail')
  state.closeDialog()
  allowedActions = ['VIEW']
  state.openDialog({ kind: 'edit', row: original })
  await setImmediate()
  assert.equal(state.dialogTitle, '编辑 · 在售商品')
  assert.deepEqual(state.detail.allowedActions, ['VIEW'])
  state.save({ description: '过期窗口不能保存' })
  await setImmediate()
  state.closeDialog()
  state.labels = saleLabels
  const [operation] = state.actionsFor(item)
  state.openDialog({ kind: 'status', row: item, operation })
  assert.equal(state.dialogTitle, '确认停售')
  state.closeDialog()
  state.openDialog({ kind: 'status', row: { ...item, allowedActions }, operation })
  assert.equal(state.dialog, null)
  assert.deepEqual(writes, [])
})

test('在售详情首屏按原型十项顺序展示，保留在售编号、规格和每张图片的预览入口', async t => {
  const { render } = await mount(t, 'views/ListingDetail', { listing: item, labels: saleLabels })
  const html = await render()
  const labels = [...html.matchAll(/<dt[^>]*>([^<]+)<\/dt>/g)].map(match => match[1])
  assert.deepEqual(labels, ['商品名称', '商品编码', '品类', '售价', '供应商', '基础单位', '整箱数量',
    '状态', '效果图', '商品描述', '在售编号', 'SKU 编码', '规格', '单位方式'])
  assert.match(html, /<summary[^>]*>在售编号与规格<\/summary>/)
  assert.match(html, /ZS106/)
  assert.match(html, /A-06/)
  assert.match(html, /aria-label="预览主图"/)
  assert.match(html, /aria-label="预览效果图2"/)
  assert.doesNotMatch(html, /<input|<select|<textarea/)
})

test('在售编辑保留绑定和只读带出字段，换主图、移除和非法箱规只影响当前表单', async t => {
  const saved = []
  const { state, render } = await mount(t, 'views/ListingEditor', {
    listing: item, labels: saleLabels, busy: false, onSave: draft => saved.push(draft),
  })
  const html = await render()
  assert.equal([...html.matchAll(/<input\b[^>]*\breadonly\b/g)].length, 4)
  assert.match(html, /maxlength="6000"/)
  assert.match(html, /type="file"[^>]*multiple/)
  state.setMainImage(1)
  state.removeImage(1)
  assert.deepEqual(item.images.map(image => image.file_key), ['main', 'next'])
  for (const quantity of [0, 0.5, 2147483648]) {
    state.casePackQty = quantity
    state.save()
  }
  assert.deepEqual(saved, [])
  state.casePackQty = 8
  state.save()
  assert.deepEqual(saved[0], {
    productCode: 'A01', skuCode: 'A-06', saleUnitMode: 'CASE', casePackQty: 8,
    status: 'ON_SALE', description: '球杆说明', imageFileKeys: ['next'],
  })
  state.removeImage(0)
  state.save()
  assert.equal(saved.length, 1)
})

test('在售新增默认待发布，选品前和未授权直接发布均禁止提交，只提交已选 SKU', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json([{
    productCode: item.productCode, productName: item.productName, categoryName: item.categoryName,
    categoryEnabled: true, baseUnit: item.baseUnit, supplierName: item.supplierName, description: item.description,
    image: item.images[0], skus: [{ skuCode: item.skuCode, alreadyListed: false,
      defaultPackQty: 6, saleUnitMode: 'CASE', baseSalePrice: item.baseSalePrice }],
  }]))
  const saved = []
  const { state } = await mount(t, 'views/ListingEditor', {
    listing: null, labels: saleLabels, busy: false, onSave: draft => saved.push(draft),
  }, { onSale: 'ALL', 'onSale.create': 'ALL' })
  assert.equal(state.status, 'PENDING')
  assert.equal(state.disableFields, true)
  state.save()
  state.selectProduct(item.skuCode)
  assert.equal(state.product.categoryName, item.categoryName)
  assert.equal(state.product.supplierName, item.supplierName)
  assert.equal(state.product.baseSalePrice, 19.5)
  assert.equal(state.casePackQty, 6)
  assert.equal(state.description, item.description)
  state.status = 'ON_SALE'
  state.save()
  assert.deepEqual(saved, [])
  state.status = 'PENDING'
  state.save()
  assert.deepEqual(saved[0].imageFileKeys, ['main'])
  assert.equal(saved[0].skuCode, item.skuCode)
  assert.equal(saved[0].status, 'PENDING')
})

test('买赠空金额按不限保存，新增和编辑清空名称都用所选商品及当前数量生成名称', async t => {
  const records = []
  const goods = { productName: '球杆', skus: [{ ...gift, defaultPackQty: 6 }] }
  t.mock.method(globalThis, 'fetch', async () => Response.json([goods]))
  for (const rule of [null, { ...promotion, name: '旧名称', ruleType: 'PRODUCT_GIFT', condition: gift }]) {
    const { state } = await mount(t, 'views/PromotionEditor', {
      formId: 'TEST', ruleType: 'PRODUCT_GIFT', labels, busy: false, rule, onSave: draft => records.push(draft),
    })
    state.condition = { ...gift, quantity: 3 }
    state.gift = { ...gift, quantity: 1 }
    state.name = ' '
    state.inputAmount({ target: { value: '' } })
    state.save()
    assert.equal(records.at(-1).name, '球杆满3送1')
    assert.equal(records.at(-1).minOrderAmount, 0)
    state.name = '  活动一  '
    state.inputAmount({ target: { value: '12345678901234567.1234' } })
    state.save()
    assert.equal(records.at(-1).name, '活动一')
    assert.equal(records.at(-1).minOrderAmount, '12345678901234567.1234')
    const count = records.length
    for (const invalid of ['-1', '0.00001', '100000000000000000']) {
      state.amount = invalid
      state.save()
    }
    state.amount = 0
    state.name = '字'.repeat(121)
    state.save()
    assert.equal(records.length, count)
  }
  assert.equal(records.length, 4)
})

test('默认满额赠仍要求正金额，等值金额不算修改，超长商品名称需另填规则名', async t => {
  const saved = []
  t.mock.method(globalThis, 'fetch', async () => Response.json([{ productName: '字'.repeat(120), skus: [{ ...gift, defaultPackQty: 6 }] }]))
  const { state } = await mount(t, 'views/PromotionEditor', {
    formId: 'TEST', ruleType: 'DEFAULT_GIFT', labels, busy: false, rule: promotion, onSaveDefault: draft => saved.push(draft),
  })
  state.amount = '120.0000'
  assert.equal(state.defaultChanged, false)
  for (const value of ['', '0', '0.0000']) {
    state.amount = value
    state.save()
  }
  assert.equal(saved.length, 0)
  state.amount = '0.0001'
  state.save()
  assert.equal(saved[0].minOrderAmount, 0.0001)
  const { state: edit, toast } = await mount(t, 'views/PromotionEditor', {
    formId: 'TEST', ruleType: 'PRODUCT_GIFT', labels, busy: false, rule: null, onSave: draft => saved.push(draft),
  })
  edit.condition = edit.gift = { ...gift }
  edit.save()
  assert.equal(saved.length, 1)
  assert.match(toast.currentToast.value.message, /名称不能超过/)
})
