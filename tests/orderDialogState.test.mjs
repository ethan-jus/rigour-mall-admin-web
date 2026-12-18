import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createServer } from 'vite'
import { createRenderer, h, nextTick, reactive, ssrContextKey } from 'vue'

// 只挂载弹窗的 setup 和生命周期，使用实际的请求、状态和权限判断，不依赖浏览器。
async function dialog(t, name, props) {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    plugins: [{
      name: 'order-dialog-permissions', enforce: 'pre',
      resolveId(id) { if (id === '../router') return 'virtual:order-dialog-permissions' },
      load(id) { if (id === 'virtual:order-dialog-permissions') return 'export const hasGlobalPermission = () => true, staff = { value: null }' },
    }],
  })
  t.after(() => vite.close())
  const folder = name === 'MemberRecords' ? 'components' : 'views'
  const { default: view } = await vite.ssrLoadModule('/src/' + folder + '/' + name + '.vue')
  const { clearToast } = await vite.ssrLoadModule('/src/toast.ts')
  const renderer = createRenderer({
    createComment: () => ({}), insert() {}, remove() {}, parentNode: () => null, nextSibling: () => null,
  })
  const dialogView = { ...view, render: () => null }
  const inputs = reactive(props)
  const app = renderer.createApp({ render: () => h(dialogView, inputs) })
  app.provide(ssrContextKey, { modules: new Set() })
  const vm = app.mount({})
  t.after(() => { app.unmount(); clearToast() })
  return { state: vm.$.subTree.component.setupState, inputs }
}

test('现金折扣翻页或重新筛选失败，重试沿用请求页和筛选，旧统计不混入新查询', async t => {
  const pages = []
  let failed = false
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/regions')) return Response.json([])
    const q = new URL(url, 'http://localhost').searchParams
    const page = Number(q.get('page'))
    pages.push([page, q.get('name')])
    if (failed) throw new TypeError('fetch failed')
    return Response.json({ page, total: 21, size: Number(q.get('size')), items: [] })
  })
  const { state } = await dialog(t, 'CashDiscountDialog', { labels: { cashRegionMode: {} } })
  await setImmediate()
  assert.equal(state.page.page, 1)
  failed = true
  await state.load(2)
  assert.equal(state.page, undefined)
  failed = false
  await state.load()
  assert.equal(state.page.page, 2)
  state.keyword = ' 限时 '
  failed = true
  state.search()
  await setImmediate()
  failed = false
  await state.load()
  assert.deepEqual(pages.slice(1), [[2, null], [2, null], [1, '限时'], [1, '限时']])
})

test('合同加载中打开不重复请求，关闭与撤权取消未完成的打印，超时后可重试', async t => {
  const pending = Promise.withResolvers()
  const fetch = t.mock.method(globalThis, 'fetch', () => pending.promise)
  const { state, inputs } = await dialog(t, 'OrderContractDialog', { orderNo: 'TEST', embedded: true, allowExport: true, labels: { contractStatus: {} } })
  assert(state.busy)
  state.open()
  assert.equal(fetch.mock.callCount(), 1)
  pending.resolve(Response.json({ contractNo: 'CT', orderNo: 'TEST', content: '测试合同', status: 'PENDING_SIGN' }))
  await setImmediate()
  assert.equal(state.contract.contractNo, 'CT')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  state.output('print')
  assert.match(state.printLabel, /准备打印/)
  state.close()
  assert.equal(state.printDocument, '')
  state.output('print')
  t.mock.timers.tick(10_000)
  assert.equal(state.printDocument, '')
  assert.match(state.outputError, /超时/)
  state.output('print')
  assert(state.printDocument)
  inputs.allowExport = false
  await nextTick()
  assert.equal(state.printDocument, '')
  state.output('print')
  assert.equal(state.printDocument, '')
})

test('订单切换后较晚返回的旧请求不覆盖当前合同，未关联合同时允许重新查询', async t => {
  const slow = Promise.withResolvers()
  let retry = false
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('/FIRST/')) return slow.promise
    if (!retry) return Response.json({ detail: '当前订单尚未关联合同' }, { status: 404 })
    return Response.json({ contractNo: 'NEW', orderNo: 'SECOND', content: '新订单合同' })
  })
  const { state, inputs } = await dialog(t, 'OrderContractDialog', { orderNo: 'FIRST', labels: {} })
  inputs.orderNo = 'SECOND'
  await setImmediate()
  assert.equal(state.contract, undefined)
  assert.match(state.error, /尚未关联合同/)
  retry = true
  await state.load()
  slow.resolve(Response.json({ contractNo: 'OLD', orderNo: 'FIRST' }))
  await setImmediate()
  assert.equal(state.contract.contractNo, 'NEW')
  assert.equal(state.error, '')
})

test('订单预览就绪前及就绪时都不打印，确认时只打印本单的独立文档并防连点', async t => {
  const { state } = await dialog(t, 'OrderPrintPreview', { fields: { title: '订单 A' } })
  const calls = []
  const doc = { defaultView: { focus() { calls.push('focus') }, print() { calls.push('print') } } }
  doc.body = { ownerDocument: doc, querySelector: s => s === '.order-sheet' ? {} : null }
  state.print()
  await state.prepare({ currentTarget: { contentDocument: doc } })
  assert.equal(doc.title, '订单 A')
  assert.deepEqual(calls, [])
  t.mock.timers.enable({ apis: ['setTimeout'] })
  state.print()
  state.print()
  assert.deepEqual(calls, ['focus', 'print'])
  t.mock.timers.tick(500)
  state.print()
  assert.deepEqual(calls, ['focus', 'print', 'focus', 'print'])
  t.mock.timers.tick(500)
  doc.body.querySelector = () => null
  state.print()
  assert.match(state.error, /失效/)
  assert.equal(calls.length, 4)
})

test('售后记录反查仅定位指定售后单和对应实购行，普通订单不携带售后焦点', async t => {
  const calls = []
  const afterSales = [{ afterSaleNo: 'AS-1' }, { afterSaleNo: 'AS-2' }]
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('/system/dicts')) {
      const codes = new URL(url, 'http://localhost').searchParams.get('codes').split(',')
      return Response.json(Object.fromEntries(codes.map(code => [code, [{ code: 'TEST', label: '测试' }]])))
    }
    calls.push(url)
    return Response.json({
      order: { orderNo: 'ORD-1', allowedActions: ['VIEW_ORDER'] }, afterSales,
      items: [
        { itemKind: 'SALE', orderItemId: '1', afterSaleStatus: 'DONE', afterSaleNo: 'AS-1' },
        { itemKind: 'GIFT', orderItemId: '2', afterSaleNo: 'AS-2' },
        { itemKind: 'SALE', orderItemId: '2', afterSaleStatus: 'DONE', afterSaleNo: 'AS-2' },
      ],
    })
  })
  const { state: records } = await dialog(t, 'MemberRecords', { detail: { user: {} }, tab: 'after' })
  await setImmediate()
  records.view('ORD-1', 'order', 'AS-2')
  await setImmediate()
  assert.equal(records.selectedOrder.focusAfterSaleNo, 'AS-2')
  const { state } = await dialog(t, 'OrderDetailDialog', { ...records.selectedOrder, labels: {} })
  await setImmediate()
  assert.equal(state.visibleAfterSales[0].afterSaleNo, 'AS-2')
  assert.equal(state.detail.afterSales[0].afterSaleNo, 'AS-1')
  assert.deepEqual(state.visibleItems.map(row => row.focused), [true, false, false])
  assert.equal(state.visibleItems[0].item.itemKind, 'SALE')
  assert.equal(state.visibleItems[0].item.orderItemId, '2')
  let located = false
  state.detailBody = { querySelector: selector => {
    assert.equal(selector, '.current-after-sale')
    return { scrollIntoView: () => { located = true } }
  } }
  await nextTick()
  assert(located)
  records.view('ORD-1')
  await setImmediate()
  assert.equal(records.selectedOrder.focusAfterSaleNo, undefined)
  const { state: normal } = await dialog(t, 'OrderDetailDialog', { ...records.selectedOrder, labels: {} })
  await setImmediate()
  assert.equal(normal.visibleAfterSales[0].afterSaleNo, 'AS-1')
  assert(!normal.visibleItems.some(row => row.focused))
  assert.deepEqual(calls, ['/api/admin/v1/trade/orders/ORD-1?focusAfterSaleNo=AS-2', '/api/admin/v1/trade/orders/ORD-1'])
})

test('售后焦点缺失或不唯一不误指其他申请，撤销订单权限后不显示详情', async t => {
  const order = { orderNo: 'ORD-1', allowedActions: ['VIEW_ORDER'] }
  const afterSales = [{ afterSaleNo: 'AS-1' }]
  t.mock.method(globalThis, 'fetch', async () => Response.json({ order, afterSales }))
  const { state } = await dialog(t, 'OrderDetailDialog', { orderNo: 'ORD-1', focusAfterSaleNo: 'AS-2', labels: {} })
  await setImmediate()
  assert.match(state.error, /售后单/)
  afterSales.push({ afterSaleNo: 'AS-2' }, { afterSaleNo: 'AS-2' })
  await state.loadDetail()
  assert.match(state.error, /售后单/)
  assert.equal(state.detail, null)
  afterSales.pop()
  order.allowedActions.length = 0
  await state.loadDetail()
  assert.match(state.error, /查看权限/)
  assert.equal(state.detail, null)
})

test('详情点打印仅进入预览，撤销导出权限或订单版本过期会关闭预览', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    order: { orderNo: 'TEST', allowedActions: ['VIEW_ORDER', 'EXPORT_ORDER'] },
  }))
  const { state } = await dialog(t, 'OrderDetailDialog', { orderNo: 'TEST', labels: {} })
  await setImmediate()
  assert.equal(state.previewOpen, false)
  state.previewOrder()
  await nextTick()
  assert.equal(state.previewOpen, true)
  state.detail.order.allowedActions.pop()
  await nextTick()
  assert.equal(state.previewOpen, false)
  state.previewOrder()
  assert.equal(state.previewOpen, false)
  state.detail.order.allowedActions.push('EXPORT_ORDER')
  await nextTick()
  state.previewOrder()
  assert.equal(state.previewOpen, true)
  state.stale = true
  await nextTick()
  assert.equal(state.previewOpen, false)
})

test('关闭后重开电子合同重新核对权限，已取消的读取不能覆盖新结果', async t => {
  const slow = Promise.withResolvers()
  const signals = []
  t.mock.method(globalThis, 'fetch', async (_, { signal }) => {
    signals.push(signal)
    return signals.length === 1 ? slow.promise : Response.json({ contractNo: 'NEW', orderNo: 'TEST' })
  })
  const { state } = await dialog(t, 'OrderContractDialog', { orderNo: 'TEST', embedded: true, labels: {} })
  state.open()
  state.close()
  assert(signals[0].aborted)
  state.open()
  await setImmediate()
  slow.reject(new TypeError('fetch failed'))
  await setImmediate()
  assert.equal(signals.length, 2)
  assert.equal(state.contract.contractNo, 'NEW')
  assert.equal(state.error, '')
})

test('支付方式保存触发的模板刷新不受前一次慢查询失败影响', async t => {
  const slow = Promise.withResolvers()
  const fetch = t.mock.method(globalThis, 'fetch', async (_, { signal }) => {
    if (!fetch.mock.callCount()) {
      signal.addEventListener('abort', () => slow.reject(new Error('aborted')), { once: true })
      return slow.promise
    }
    return Response.json([{ templateCode: 'TEST', title: '新模板' }])
  })
  const { state } = await dialog(t, 'OrderTemplateSettings', { labels: {} })
  state.refresh()
  await setImmediate()
  assert.equal(fetch.mock.callCount(), 2)
  assert.equal(state.templates[0].templateCode, 'TEST')
  assert.equal(state.error, '')
})

test('现金规则删除冲突关闭旧确认，刷新后需重新选中，避免继续提交旧版本', async t => {
  let reads = 0
  let writes = 0
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.endsWith('/regions')) return Response.json([])
    if (init.method === 'DELETE') {
      writes++
      return Response.json({ detail: '版本已变更' }, { status: 409 })
    }
    reads++
    return Response.json({ page: 1, total: 0, size: 10, items: [] })
  })
  const { state } = await dialog(t, 'CashDiscountDialog', { labels: { cashRegionMode: {} } })
  await setImmediate()
  state.removing = { id: '100', version: 1, enabled: false }
  state.remove()
  await setImmediate()
  assert.equal(state.removing, undefined)
  state.remove()
  assert.equal(writes, 1)
  assert.equal(reads, 2)
})
