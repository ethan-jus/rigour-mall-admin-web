import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createServer } from 'vite'
import { createRenderer, h, nextTick, reactive, ssrContextKey } from 'vue'
import { routeLocationKey } from 'vue-router'

// 只挂载弹窗的 setup 和生命周期，使用实际的请求、状态和权限判断，不依赖浏览器。
async function dialog(t, name, props, permissions) {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    plugins: [{
      name: 'order-dialog-permissions', enforce: 'pre',
      resolveId(id) { if (id === '../router') return 'virtual:order-dialog-permissions' },
      load(id) {
        if (id === 'virtual:order-dialog-permissions') return `
          import { ref } from 'vue'
          export const staff = ref(${JSON.stringify(permissions ? { permissions } : null)})
          export const can = code => !!staff.value?.permissions[code]
          export const hasGlobalPermission = code => !staff.value || staff.value.permissions[code] === 'ALL'
          export const linkFor = () => undefined
        `
      },
    }],
  })
  t.after(() => vite.close())
  const folder = name === 'MemberRecords' ? 'components' : ['Orders', 'Warehouse'].includes(name) ? 'pages' : 'views'
  const { default: view } = await vite.ssrLoadModule('/src/' + folder + '/' + name + '.vue')
  const { clearToast } = await vite.ssrLoadModule('/src/toast.ts')
  const renderer = createRenderer({
    createComment: () => ({}), insert() {}, remove() {}, parentNode: () => null, nextSibling: () => null,
  })
  const dialogView = { ...view, render: () => null }
  const inputs = reactive(props)
  const app = renderer.createApp({ render: () => h(dialogView, inputs) })
  app.provide(ssrContextKey, { modules: new Set() })
  if (name === 'Warehouse') app.provide(routeLocationKey, { meta: { resourceId: '11' } })
  const vm = app.mount({})
  t.after(() => { app.unmount(); clearToast() })
  const session = permissions && await vite.ssrLoadModule('virtual:order-dialog-permissions')
  return { state: vm.$.subTree.component.setupState, inputs, session }
}

test('现金折扣切回全国时禁用城市操作，再按省选择时保留手选范围', async t => {
  const cities = [{ code: '410100', name: '郑州市' }, { code: '410300', name: '洛阳市' }]
  const province = { code: '410000', name: '河南省', children: cities }
  t.mock.method(globalThis, 'fetch', async url => Response.json(url.endsWith('/regions')
    ? [province] : { page: 1, total: 0, size: 10, items: [] }))
  const { state } = await dialog(t, 'CashDiscountDialog', {
    labels: { cashRegionMode: { NATIONWIDE: '全国', PROVINCE: '按省份多选' } },
  })
  await setImmediate()
  state.openEditor()
  assert.equal(state.cityOptions.length, 0)
  state.toggleProvince(state.editor, province)
  assert.equal(state.cityOptions.length, 2)
  state.toggleCity('410100')
  state.editor.area = 'NATIONWIDE'
  assert.equal(state.cityOptions.length, 0)
  state.editor.area = 'PROVINCE'
  assert.equal(state.cityOptions.length, 2)
  assert.deepEqual([...state.checkedCities], ['410300'])
})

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

test('发票反查只允许核对原订单的账期合同，撤权、现金单和其他只读入口不开放，不能借反查导出', async t => {
  const order = { orderNo: 'DD1', settlementMode: 'CREDIT', allowedActions: ['VIEW_ORDER', 'EXPORT_ORDER'] }
  t.mock.method(globalThis, 'fetch', async () => Response.json({ order }))
  const { state, inputs, session } = await dialog(t, 'OrderDetailDialog', {
    orderNo: 'DD1', readonly: true, invoiceStage: 'ISSUED', labels: {},
  }, { orders: 'ALL', 'orders.export': 'ALL', invoiceDone: 'ALL' })
  await setImmediate()
  assert(state.canViewContract && !state.canExport)
  session.staff.value.permissions.orders = 'UNIT'
  assert(!state.canViewContract)
  session.staff.value.permissions.orders = 'ALL'
  inputs.invoiceStage = 'PENDING'
  await nextTick()
  assert(!state.canViewContract)
  session.staff.value.permissions.invoicePending = 'ALL'
  assert(state.canViewContract)
  state.detail.order.allowedActions = []
  assert(!state.canViewContract)
  state.detail.order.allowedActions = ['VIEW_ORDER']
  state.detail.order.settlementMode = 'CASH'
  assert(!state.canViewContract)
  state.detail.order.settlementMode = 'CREDIT'
  inputs.invoiceStage = undefined
  await nextTick()
  assert(!state.canViewContract)
  inputs.readonly = false
  await nextTick()
  assert(state.canViewContract && !state.canExport)
})

test('发票预览撤权后重授不显示之前的文件，切换原件版本忽略旧响应', async t => {
  const slow = Promise.withResolvers()
  const files = [{ versionNo: 1, current: false }, { versionNo: 2, current: true }]
  t.mock.method(globalThis, 'fetch', async path => path.endsWith('/files/1') ? slow.promise :
    path.endsWith('/files/2') ? new Response('第二版') :
    Response.json({ requestNo: 'FP1', status: 'ISSUED', actions: ['invoiceDone.preview'], files }))
  const { state, inputs, session } = await dialog(t, 'InvoiceFileActions', { requestNo: 'FP1', versionNo: 1 },
    { invoiceDone: 'ALL', 'invoiceDone.preview': 'ALL' })
  state.open()
  await setImmediate()
  inputs.versionNo = 2
  await nextTick()
  slow.resolve(new Response('第一版'))
  await setImmediate()
  assert(!state.preview)
  state.open()
  await setImmediate()
  assert.equal(await state.preview.body.text(), '第二版')
  delete session.staff.value.permissions['invoiceDone.preview']
  session.staff.value.permissions['invoiceDone.preview'] = 'ALL'
  assert(!state.preview)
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

const salePermissions = {
  orders: 'ALL', 'orders.afterSale': 'ALL', 'orders.afterSaleApply': 'ALL', 'orders.afterSaleReview': 'ALL',
  'orders.afterSaleReturn': 'UNIT', warehouseDetail: 'UNIT', 'warehouseDetail.afterSale': 'UNIT',
  'warehouseDetail.afterSaleCheck': 'UNIT', 'warehouseDetail.afterSaleShip': 'UNIT',
}

test('订单查看即使有全部操作权限也不改价、不预查代申请，售后仅能读取详情', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([String(url), init.method ?? 'GET'])
    return Response.json({
      order: { orderNo: 'DD1', version: 1, displayStatus: 'COMPLETED', allowedActions: ['VIEW_ORDER', 'EDIT_ORDER', 'SET_SALES_DISCOUNT'] },
      salesDiscount: { eligible: true },
      afterSales: [{ afterSaleNo: 'A', allowedActions: ['DETAIL', 'REVIEW', 'WAREHOUSE_CHECK'] }],
    })
  })
  const { state } = await dialog(t, 'OrderDetailDialog', { orderNo: 'DD1', labels: {}, manageAfterSales: true },
    { ...salePermissions, 'orders.priceAdjust': 'ALL' })
  await setImmediate()
  assert(!state.writable && !state.canApply)
  assert.deepEqual(state.saleActions.get('A'), ['DETAIL'])
  state.save({ version: 1 })
  state.openSale('REVIEW', 'A')
  state.openSale('APPLY')
  assert.equal(state.saleTarget, undefined)
  state.openSale('DETAIL', 'A')
  assert.equal(state.saleTarget.action, 'DETAIL')
  assert.deepEqual(calls, [['/api/admin/v1/trade/orders/DD1', 'GET']])
})

test('单仓刷新会话时按员工与实际权限范围销毁旧售后弹窗，无关权限变更保留现场', async t => {
  const signed = { no: 'PS1', orderNo: 'DD1', lineId: '2', status: 'UNVERIFIED', qty: 2, signedQty: 2, applicableQty: 1 }
  const record = { no: 'A1', orderNo: 'DD1', lineId: '3', status: 'AFTERSALE', afterSale: { allowedActions: ['DETAIL'] } }
  const inventory = { skus: [], transfers: [], ledger: [], lots: [], balances: [], activities: [signed, record] }
  let count = 0
  let delayed
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/by-unit/11')) return Response.json({ id: '1', actions: [] })
    if (url.endsWith('/regions')) return Response.json([])
    assert(url.endsWith('/1/inventory'))
    count++
    if (delayed) return delayed.promise
    return Response.json(inventory)
  })
  const { state, session } = await dialog(t, 'Warehouse', {}, { ...salePermissions })
  await setImmediate()
  state.tab = '已实签'
  state.filters.keyword = 'DD1'
  state.openSale(state.data.activities[0], 'APPLY')
  assert.equal(state.sale.action, 'APPLY')
  const update = (permissions, username) => {
    session.staff.value = { permissions, username }
  }
  update({ ...salePermissions, 'orders.priceAdjust': 'ALL' })
  await setImmediate()
  assert.equal(state.sale.action, 'APPLY')
  assert.equal(count, 1)
  update({ ...salePermissions, 'orders.afterSaleApply': 'UNIT' })
  assert.equal(state.sale, undefined)
  await setImmediate()
  assert.equal(count, 2)
  assert.equal(state.tab, '已实签')
  assert.equal(state.filters.keyword, 'DD1')
  state.openSale(state.data.activities[0], 'APPLY')
  assert.equal(state.sale, undefined)
  state.openSale(state.data.activities[1], 'DETAIL')
  assert.equal(state.sale.action, 'DETAIL')
  const scope = { ...salePermissions, 'orders.afterSaleApply': 'UNIT' }
  // 只撤回销售查看权限，仓库仍可查看不含金额的详情。
  delayed = Promise.withResolvers()
  update({ ...scope, 'orders.afterSale': 'UNIT' })
  assert.equal(state.sale, undefined)
  await setImmediate()
  assert.equal(count, 3)
  const old = delayed
  delayed = undefined
  update({ ...scope, 'warehouseDetail.afterSale': 'ALL' })
  old.resolve(Response.json({ ...inventory, activities: [signed] }))
  await setImmediate()
  assert.equal(count, 4)
  assert.equal(state.data.activities.length, 2)
  state.openSale(state.data.activities[1], 'DETAIL')
  assert.equal(state.sale.action, 'DETAIL')
  update({ ...scope, 'warehouseDetail.afterSale': 'UNIT' })
  assert.equal(state.sale, undefined)
  await setImmediate()
  state.openSale(state.data.activities[1], 'DETAIL')
  assert.equal(state.sale.action, 'DETAIL')
  update(scope, 'another-staff')
  assert.equal(state.sale, undefined)
  await setImmediate()
  assert.equal(count, 6)
  assert.equal(state.filters.keyword, '')
  const beforeRevoke = state.data.activities[1]
  state.openSale(beforeRevoke, 'DETAIL')
  assert.equal(state.sale.action, 'DETAIL')
  update({ warehouseDetail: 'UNIT' }, 'another-staff')
  assert.equal(state.sale, undefined)
  state.saleSaved('A1')
  await setImmediate()
  assert.equal(count, 7)
  state.openSale(beforeRevoke, 'DETAIL')
  assert.equal(state.sale, undefined)
  update({ orders: 'ALL' }, 'another-staff')
  await setImmediate()
  assert.equal(state.warehouse, undefined)
  assert.equal(state.data.activities.length, 0)
  assert.equal(count, 7)
})

test('订单查看只查售后，编辑逐单校验权限，旧接口和非唯一单号均不允许操作', async t => {
  const afterSales = [
    { afterSaleNo: 'A', status: 'PENDING_REVIEW' },
    { afterSaleNo: 'B', allowedActions: ['DETAIL', 'APPLY', 'CLOSE', 'RETURN_SHIP', 'REVIEW', 'REVIEW'] },
    { afterSaleNo: 'C', allowedActions: ['DETAIL', 'WAREHOUSE_CHECK', 'EXCHANGE_SHIP'] },
    { afterSaleNo: 'D', allowedActions: ['REVIEW'] }, { afterSaleNo: 'D' },
  ]
  const refunds = [{ refundNo: 'R2' }, { refundNo: 'R1', afterSaleNo: 'B' }]
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    order: { orderNo: 'DD1', allowedActions: ['VIEW_ORDER'] }, afterSales, payment: { refunds },
  }))
  const { state, inputs, session } = await dialog(t, 'OrderDetailDialog', { orderNo: 'DD1', labels: {} }, salePermissions)
  await setImmediate()
  assert(!state.canApply)
  assert.equal(state.saleActions.size, 0)
  assert.deepEqual(state.refunds, [])
  inputs.manageAfterSales = true
  await nextTick()
  assert.deepEqual(state.refunds, refunds)
  assert.deepEqual(Object.fromEntries(state.saleActions), { A: [], B: ['DETAIL'], C: ['DETAIL'], D: [] })
  state.openSale('REVIEW', 'B')
  assert.equal(state.saleTarget, undefined)
  inputs.mode = 'edit'
  await nextTick()
  assert.deepEqual(Object.fromEntries(state.saleActions), {
    A: [], B: ['DETAIL', 'REVIEW'], C: ['DETAIL', 'WAREHOUSE_CHECK', 'EXCHANGE_SHIP'], D: [],
  })
  state.openSale('REVIEW', 'A')
  state.openSale('RETURN_SHIP', 'B')
  state.openSale('WAREHOUSE_CHECK', 'B')
  assert.equal(state.saleTarget, undefined)
  state.openSale('WAREHOUSE_CHECK', 'C')
  state.openSale('EXCHANGE_SHIP', 'C')
  assert.deepEqual(state.saleTarget, { orderNo: 'DD1', action: 'WAREHOUSE_CHECK', afterSaleNo: 'C' })
  delete session.staff.value.permissions['warehouseDetail.afterSaleCheck']
  await nextTick()
  assert.equal(state.saleTarget, undefined)
  assert.deepEqual(state.saleActions.get('C'), ['DETAIL', 'EXCHANGE_SHIP'])
  for (const flag of ['supply', 'readonly']) {
    inputs[flag] = true
    await nextTick()
    assert(!state.canApply)
    assert.equal(state.saleActions.size, 0)
    assert.deepEqual(state.refunds, [])
    inputs[flag] = false
  }
  await nextTick()
  inputs.mode = 'discount'
  await nextTick()
  assert(!state.canApply)
  assert.equal(state.saleActions.size, 0)
  inputs.mode = 'view'
  await nextTick()
  session.staff.value.permissions['orders.afterSale'] = 'UNIT'
  assert(!state.canApply)
  assert.equal(state.saleActions.size, 0)
  assert.deepEqual(state.refunds, [])
  assert.equal(fetch.mock.callCount(), 1)
})

test('未放行、已取消、待出库、无权限和无实签余量均不显示代申请，部分签收按候选结果办理', async t => {
  let available = 0
  const queries = []
  t.mock.method(globalThis, 'fetch', async path => {
    if (!path.endsWith('/options')) return Response.json({ order: { orderNo: 'DD1', allowedActions: ['VIEW_ORDER'] } })
    queries.push(path)
    return Response.json({ orderNo: 'DD1', items: [{ receiptId: '1', itemKind: 'SALE', signedQty: 1, available }] })
  })
  const { state, session } = await dialog(t, 'OrderDetailDialog', {
    orderNo: 'DD1', manageAfterSales: true, mode: 'edit', labels: {},
  }, { ...salePermissions })
  await setImmediate()
  const order = state.detail.order
  const check = async (patch, allowed) => {
    state.detail = { order: { ...order, ...patch } }
    await setImmediate()
    assert.equal(state.canApply, allowed)
    state.openSale('APPLY')
    assert.equal(!!state.saleTarget, allowed)
    state.saleTarget = undefined
  }
  await check({ displayStatus: null, paymentStatus: 'UNPAID' }, false)
  await check({ displayStatus: 'COMPLETED', paymentStatus: 'CANCELED' }, false)
  await check({ displayStatus: 'COMPLETED', closedAt: '2026-01-01T00:00:00Z' }, false)
  await check({ displayStatus: 'PENDING_OUTBOUND' }, false)
  delete session.staff.value.permissions['orders.afterSaleApply']
  await check({ displayStatus: 'COMPLETED' }, false)
  assert.equal(queries.length, 0)
  session.staff.value.permissions['orders.afterSaleApply'] = 'ALL'
  await setImmediate()
  assert(!state.canApply)
  await check({ displayStatus: 'PENDING_SIGN' }, false)
  available = 1
  await check({ displayStatus: 'PENDING_SIGN' }, true)
  await check({ displayStatus: 'COMPLETED' }, true)
  assert.equal(queries.length, 4)
})

test('权限撤回后旧的实签余量不能重新开放代申请，刷新失败不能提交', async t => {
  const pending = Promise.withResolvers()
  let count = 0
  t.mock.method(globalThis, 'fetch', async path => {
    if (!path.endsWith('/options')) return Response.json({
      order: { orderNo: 'DD1', displayStatus: 'COMPLETED', allowedActions: ['VIEW_ORDER'] },
    })
    if (++count === 1) return pending.promise
    throw new TypeError('fetch failed')
  })
  const { state, session } = await dialog(t, 'OrderDetailDialog', {
    orderNo: 'DD1', manageAfterSales: true, mode: 'edit', labels: {},
  }, { ...salePermissions })
  await setImmediate()
  delete session.staff.value.permissions['orders.afterSaleApply']
  await nextTick()
  session.staff.value.permissions['orders.afterSaleApply'] = 'ALL'
  await setImmediate()
  pending.resolve(Response.json({ orderNo: 'DD1', items: [{ receiptId: '1', available: 1 }] }))
  await setImmediate()
  assert.equal(count, 2)
  assert(!state.canApply)
  state.openSale('APPLY')
  assert.equal(state.saleTarget, undefined)
})

test('订单售后预查区分空余量、临时错误和可办理，重复刷新只请求一次，失败不回退旧候选', async t => {
  const current = { order: { orderNo: 'DD1', displayStatus: 'COMPLETED', allowedActions: ['VIEW_ORDER'] } }
  const goods = { receiptId: '9007199254740993', itemKind: 'SALE', available: 2, signedQty: 3 }
  const pending = Promise.withResolvers()
  const replies = [
    () => Response.json({ orderNo: 'DD1', items: [] }),
    () => Response.json({ detail: '内部数据库错误' }, { status: 500 }),
    () => pending.promise,
    () => Response.json({ detail: '签收状态已变化，请刷新' }, { status: 409 }),
    () => Response.json({ orderNo: 'DD2', items: [goods] }),
    () => Response.json({ orderNo: 'DD1', items: [goods] }),
  ]
  let options = 0, refreshed = 0
  t.mock.method(globalThis, 'fetch', async path => path.endsWith('/options')
    ? replies[options++]() : Response.json(current))
  const { state } = await dialog(t, 'OrderDetailDialog', {
    orderNo: 'DD1', manageAfterSales: true, mode: 'edit', labels: {}, onRefresh: () => refreshed++,
  }, { ...salePermissions })
  await setImmediate()
  assert.match(state.applyNotice, /未找到本单可申请/)
  assert(!state.canApply && !state.applyError)
  state.refreshAfterSales()
  state.refreshAfterSales()
  await setImmediate()
  assert.equal(refreshed, 1)
  assert.equal(options, 2)
  assert(state.applyError && !state.canApply)
  assert.equal(state.applyNotice, '系统繁忙，请稍后重试')
  state.refreshAfterSales()
  await setImmediate()
  assert(state.checkingSale && !state.canApply)
  state.refreshAfterSales()
  state.openSale('APPLY')
  assert.equal(state.saleTarget, undefined)
  assert.equal(refreshed, 2)
  pending.resolve(Response.json({ orderNo: 'DD1', items: [goods, { ...goods, itemKind: 'GIFT', receiptId: '2' }] }))
  await setImmediate()
  assert(state.canApply && !state.applyError && !state.checkingSale)
  assert.match(state.applyNotice, /实购商品.*赠品不能单独退款/)
  state.refreshAfterSales()
  await setImmediate()
  assert(!state.canApply && state.applyError)
  assert.equal(state.applyNotice, '签收状态已变化，请刷新')
  state.refreshAfterSales()
  await setImmediate()
  assert(!state.canApply)
  state.refreshAfterSales()
  await setImmediate()
  assert(state.canApply)
  assert.equal(state.applyNotice, '')
  assert.equal(options, 6)
})

test('订单代申请防止缺失、超量和重复的签收行，已打开的申请不跨员工会话延用', async t => {
  const valid = { receiptId: '1', itemKind: 'GIFT', signedQty: 2, available: 1 }
  let items = [{ ...valid, signedQty: 0 }]
  let closed = 0, saved = 0
  t.mock.method(globalThis, 'fetch', async path => Response.json(path.endsWith('/options')
    ? { orderNo: 'DD1', items } : { order: { orderNo: 'DD1', displayStatus: 'COMPLETED', allowedActions: ['VIEW_ORDER'] } }))
  const { state, session } = await dialog(t, 'OrderDetailDialog', {
    orderNo: 'DD1', manageAfterSales: true, mode: 'edit', labels: {}, onClose: () => closed++, onSaved: () => saved++,
  }, { ...salePermissions })
  await setImmediate()
  assert(!state.canApply && state.applyError)
  for (const invalid of [[valid, valid], [{ ...valid, receiptId: ' ' }], [{ ...valid, itemKind: 'UNKNOWN' }]]) {
    items = invalid
    state.refreshAfterSales()
    await setImmediate()
    assert(!state.canApply && state.applyError)
    assert.match(state.applyNotice, /不完整或重复/)
  }
  items = [valid]
  state.refreshAfterSales()
  await setImmediate()
  assert.match(state.applyNotice, /仅有赠品.*换货.*不能单独退货退款/)
  state.openSale('APPLY')
  assert.equal(state.saleTarget.action, 'APPLY')
  session.staff.value.permissions['orders.afterSaleApply'] = 'UNIT'
  state.saleSaved('AS1')
  await nextTick()
  assert.equal(saved, 0)
  assert.equal(state.saleTarget, undefined)
  assert.equal(state.applyNotice, '')
  session.staff.value.permissions['orders.afterSaleApply'] = 'ALL'
  await setImmediate()
  state.openSale('APPLY')
  assert.equal(state.saleTarget.action, 'APPLY')
  session.staff.value = { username: 'next-test-user', permissions: { ...salePermissions } }
  await nextTick()
  assert.equal(state.saleTarget, undefined)
  assert.equal(state.detail, null)
  assert.equal(closed, 1)
})

test('订单代申请仅用可申请实签批次，赠品换货连点只申请一次，回执按售后单号重查并定位赠品', async t => {
  const calls = []
  let saved = 0
  const receiptId = '9007199254740993'
  const response = Promise.withResolvers()
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    calls.push(path)
    if (path.endsWith('/options')) return Response.json({ orderNo: 'DD1', items: [
      { receiptId: '1', available: 0 }, { receiptId, itemKind: 'GIFT', signedQty: 3, available: 2 },
    ] })
    if (init.method === 'POST') {
      assert.equal(JSON.parse(init.body).type, 'EXCHANGE')
      assert.deepEqual(JSON.parse(init.body).items, [{ receiptId, quantity: 2 }])
      assert(init.headers.get('Idempotency-Key'))
      return response.promise
    }
    return Response.json({
      order: { orderNo: 'DD1', displayStatus: 'PARTIAL_OUTBOUND', allowedActions: ['VIEW_ORDER'] },
      afterSales: [{ afterSaleNo: 'A1' }, ...(saved ? [{ afterSaleNo: 'A2', allowedActions: ['DETAIL'] }] : [])],
      items: [{ itemKind: 'GIFT', afterSaleNo: 'A2' }],
    })
  })
  const { state } = await dialog(t, 'OrderDetailDialog', {
    orderNo: 'DD1', labels: {}, manageAfterSales: true, mode: 'edit', onSaved: () => saved++,
  }, salePermissions)
  await setImmediate()
  state.openSale('APPLY')
  const { state: sale } = await dialog(t, 'AfterSaleDialog', { target: state.saleTarget, onSaved: state.saleSaved })
  await setImmediate()
  assert.equal(sale.candidates.length, 1)
  assert.equal(sale.selectedId, receiptId)
  assert.equal(sale.maximum, 2)
  sale.type = 'EXCHANGE'
  sale.quantity = 2
  sale.reason = '商品破损'
  const submit = sale.submit()
  await sale.submit()
  assert.equal(saved, 0)
  response.resolve(Response.json({ afterSaleNo: 'A2' }, { status: 201 }))
  await submit
  await setImmediate()
  state.saleSaved('A2')
  assert.equal(saved, 1)
  assert.equal(state.saleTarget, undefined)
  assert.equal(state.visibleAfterSales[0].afterSaleNo, 'A2')
  assert(state.visibleItems[0].focused)
  assert.deepEqual(calls, [
    '/api/admin/v1/trade/orders/DD1', '/api/admin/v1/orders/DD1/after-sales/options',
    '/api/admin/v1/orders/DD1/after-sales/options', '/api/admin/v1/orders/DD1/after-sales',
    '/api/admin/v1/trade/orders/DD1?focusAfterSaleNo=A2', '/api/admin/v1/orders/DD1/after-sales/options',
  ])
})

const itemId = '9007199254740993'
const afterSale = { orderNo: 'DD1', afterSaleNo: 'A1', warehouseId: '11', itemId }
const saleLine = { itemId, goods: { skuCode: 'SP1' }, approved: 5, received: 0 }

async function saleDialog(t, action, overrides = {}, permitted) {
  const calls = []
  const target = { ...afterSale, action }
  const detail = { ...target, version: 7, allowedActions: [action], history: [],
    items: [{ ...saleLine, allowedActions: [action] }], ...overrides }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (init.method !== 'POST') return Response.json(detail)
    calls.push({ url, body: JSON.parse(init.body), key: init.headers.get('Idempotency-Key') })
    return Response.json({ afterSaleNo: 'A1' })
  })
  const { state } = await dialog(t, 'AfterSaleDialog', { target, permitted })
  await setImmediate()
  return { state, calls }
}

test('仓库详情按指定明细授权，不能给其他行登记换货签收或推断结案', async t => {
  const { state } = await saleDialog(t, 'DETAIL', {
    allowedActions: ['DETAIL', 'EXCHANGE_RECEIPT', 'SETTLE'],
    items: [saleLine, { ...saleLine, itemId: '9007199254740992', allowedActions: ['EXCHANGE_RECEIPT'] }],
  }, ['DETAIL', 'EXCHANGE_RECEIPT', 'CLOSE'])
  assert.deepEqual(state.nextActions, [])
  state.detail = { ...state.detail, items: [{ ...saleLine, allowedActions: ['EXCHANGE_RECEIPT'] }] }
  assert.deepEqual(state.nextActions, ['EXCHANGE_RECEIPT'])
  assert(!state.editable)
})

test('签收必须有整单及逐行授权，依据不可为空，按选定明细提交并防止重复登记', async t => {
  const { state, calls } = await saleDialog(t, 'EXCHANGE_RECEIPT')
  const detail = state.detail
  state.detail = { ...detail, allowedActions: [] }
  await state.submit()
  state.detail = { ...detail, items: [saleLine] }
  await state.submit()
  state.detail = detail
  state.remark = '  '
  await state.submit()
  assert.match(state.error, /签收依据/)
  assert.equal(calls.length, 0)
  state.remark = ' 客户签收回单已核对 '
  await state.submit()
  await state.submit()
  assert.equal(calls.length, 1)
  assert(calls[0].key)
  assert.equal(calls[0].url, '/api/admin/v1/orders/DD1/after-sales/A1/receipts?warehouseId=11')
  assert.deepEqual(calls[0].body, { version: 7, itemId, remark: '客户签收回单已核对' })
})

for (const [action, path, expected] of [
  ['RESERVE', 'reservations', { version: 7, itemId }],
  ['CLOSE', 'closures', { version: 7, remark: '已核对' }],
  ['SETTLE', 'settlements', { version: 7 }],
]) {
  test(action + ' 按服务端动作提交，保留版本和仓库范围，不接收手填金额或到账状态', async t => {
    const { state, calls } = await saleDialog(t, action)
    state.remark = '已核对'
    await state.submit()
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, '/api/admin/v1/orders/DD1/after-sales/A1/' + path + '?warehouseId=11')
    assert.deepEqual(calls[0].body, expected)
    assert(calls[0].key)
  })
}

test('核收要求手填实收，短少、破损、拒收必须有说明，拒收只可填零', async t => {
  const { state, calls } = await saleDialog(t, 'WAREHOUSE_CHECK')
  for (const quantity of ['', 0, -1, 6, 2.5]) {
    state.quantity = quantity
    await state.submit()
    assert.match(state.error, /整数件数/)
  }
  for (const [quality, quantity] of [['QUALIFIED', 4], ['DAMAGED', 5], ['REJECTED', 0]]) {
    state.quality = quality
    state.quantity = quantity
    await state.submit()
    assert.match(state.error, /差异说明/)
  }
  state.remark = '拒收整批'
  state.quantity = 1
  await state.submit()
  assert.match(state.error, /拒收/)
  assert.equal(calls.length, 0)
  state.quantity = 0
  await state.submit()
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].body, { version: 7, itemId, quantity: 0, quality: 'REJECTED', remark: '拒收整批', fileIds: [] })
})

test('换货快递和自送均须新商品照片，快递还须运单号', async t => {
  const { state, calls } = await saleDialog(t, 'EXCHANGE_SHIP')
  for (const mode of ['SELF', 'EXPRESS']) {
    state.mode = mode
    await state.submit()
    assert.match(state.error, /新商品照片/)
  }
  state.photos = [{ id: '77', url: 'blob:test' }]
  await state.submit()
  assert.match(state.error, /运单号/)
  assert.equal(calls.length, 0)
  state.mode = 'SELF'
  await state.submit()
  assert.deepEqual(calls[0].body, { version: 7, itemId, remark: '', mode: 'SELF', fileIds: ['77'] })
})

test('审核冲突锁定旧表单，不自动重试或触发成功；关闭后可刷新进度并重新核对授权', async t => {
  const calls = []
  let refreshed = 0
  let saved = 0
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push(url)
    if (init.method === 'POST') return Response.json({ detail: '记录已变更，请刷新' }, { status: 409 })
    if (url.endsWith('/after-sales/A2')) return Response.json({
      orderNo: 'DD1', afterSaleNo: 'A2', version: 2, allowedActions: ['REVIEW'], items: [],
    })
    return Response.json({
      order: { orderNo: 'DD1', allowedActions: ['VIEW_ORDER'] },
      afterSales: [{ afterSaleNo: 'A1' }, { afterSaleNo: 'A2', status: refreshed ? 'PROCESSING' : 'PENDING_REVIEW',
        allowedActions: refreshed ? ['DETAIL'] : ['REVIEW'] }],
    })
  })
  const { state } = await dialog(t, 'OrderDetailDialog', {
    orderNo: 'DD1', labels: {}, manageAfterSales: true, mode: 'edit', focusPendingReview: true,
    onRefresh: () => refreshed++, onSaved: () => saved++,
  }, salePermissions)
  await setImmediate()
  assert.equal(state.visibleAfterSales[0].afterSaleNo, 'A2')
  state.openSale('REVIEW', 'A2')
  const { state: sale } = await dialog(t, 'AfterSaleDialog', { target: state.saleTarget, onSaved: state.saleSaved })
  await setImmediate()
  assert(sale.editable)
  await sale.submit()
  assert(!sale.editable)
  assert.match(sale.error, /刷新/)
  await sale.submit()
  state.saleTarget = undefined
  assert.equal(calls.length, 3)
  assert.equal(refreshed, 0)
  assert.equal(saved, 0)
  state.refreshAfterSales()
  await setImmediate()
  assert.equal(refreshed, 1)
  assert.equal(calls.length, 4)
  assert.deepEqual(state.saleActions.get('A2'), ['DETAIL'])
})

test('待审核提醒沿用已查询条件，换筛选时取消旧请求，响应缺少统计时关闭筛选和导出', async t => {
  const requests = []
  let downgrade = false
  t.mock.method(globalThis, 'fetch', async (path, { signal }) => {
    const params = new URL(path, 'http://localhost').searchParams
    if (path.includes('/dicts')) return Response.json(Object.fromEntries(params.get('codes').split(',')
      .map(code => [code, [{ code: 'TEST', label: '测试' }]])))
    if (path.includes('/account-rules')) return Response.json({})
    requests.push({ params, signal })
    if (params.has('keyword') && !params.has('afterSalePendingReview')) {
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    }
    return Response.json({ page: 1, total: 1, size: 10, items: [{ pendingReviewCount: 2 }],
      stats: downgrade ? {} : { pendingReviewOrderCount: 1, pendingReviewCount: 2 } })
  })
  const { state, session } = await dialog(t, 'Orders', {}, { ...salePermissions, 'orders.export': 'ALL' })
  await setImmediate()
  assert.deepEqual(state.pendingSummary, { orders: 1, cases: 2 })
  state.showPendingReviews()
  await setImmediate()
  assert.equal(requests[1].params.get('afterSalePendingReview'), 'true')
  state.filters = { keyword: '案例' }
  state.applyFilters()
  state.filters.afterSalePendingReview = true
  state.applyFilters()
  await setImmediate()
  const queries = requests.filter(({ params }) => params.has('keyword'))
  assert.equal(queries.length, 2)
  assert(queries[0].signal.aborted)
  assert.equal(queries[1].params.get('keyword'), '案例')
  assert.equal(queries[1].params.get('afterSalePendingReview'), 'true')
  assert(state.canExportList)
  downgrade = true
  state.refreshOrders()
  await setImmediate()
  assert.match(state.error, /待审核范围/)
  assert(!state.canExportList)
  delete session.staff.value.permissions['orders.afterSale']
  await nextTick()
  assert.equal(state.pendingSummary, undefined)
  assert.equal(state.table, null)
  assert.equal(state.applied.afterSalePendingReview, undefined)
  assert(!state.canExportList)
  session.staff.value.permissions['orders.afterSale'] = 'ALL'
  state.resetFilters()
  await setImmediate()
  assert.equal(state.pendingSummary, undefined)
  assert.equal(state.error, '')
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

test('合同确认时间跟随所选版本按北京时间显示，缺失时不借用生效时间或其他版本的确认时间', async t => {
  const active = { versionNo: 1, confirmedAt: '2026-12-20T17:02:03Z', activatedAt: '2026-12-21T04:56:00Z' }
  const candidate = { versionNo: 2, confirmedAt: '2026-12-31T16:30:05Z', activatedAt: null }
  t.mock.method(globalThis, 'fetch', async () => Response.json([
    { templateCode: 'BOTH', active, candidate },
    { templateCode: 'ACTIVE', active },
    { templateCode: 'PENDING', active, candidate: { ...candidate, confirmedAt: null } },
    { templateCode: 'HISTORY', readOnly: true, active: { versionNo: 1, activatedAt: active.activatedAt } },
    { templateCode: 'EMPTY' },
  ]))
  const { state } = await dialog(t, 'OrderTemplateSettings', { labels: {} })
  await setImmediate()
  assert.equal(state.confirmedTime, '2027-01-01 00:30:05')
  state.selectTemplate('ACTIVE')
  assert.equal(state.confirmedTime, '2026-12-21 01:02:03')
  for (const code of ['PENDING', 'HISTORY', 'EMPTY']) {
    state.selectTemplate(code)
    assert.equal(state.confirmedTime, '—')
  }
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

test('退款后详情独立展示支付、核销和退款状态，内部核验信息不覆盖业务状态', async t => {
  const order = { orderNo: 'DD771', allowedActions: ['VIEW_ORDER'], settlementMode: 'CASH',
    paymentStage: 'RELEASED', paymentStatus: 'PAID', paymentWarning: '已全额退款' }
  t.mock.method(globalThis, 'fetch', async () => Response.json({ order, items: [],
    payment: { financialStatus: 'CONFIRMED', refundStatus: 'SUCCESS' } }))
  const labels = { paymentStatus: { PAID: '已支付' }, financialStatus: { AUTO_SETTLED: '已核销' },
    payMode: { CASH: '现金支付' }, refundStatus: { SUCCESS: '退款成功' } }
  const { state } = await dialog(t, 'OrderDetailDialog', { orderNo: 'DD771', labels })
  await setImmediate()
  assert(!state.paymentFacts.flat().includes(order.paymentWarning))
  assert.deepEqual(state.paymentFacts[1], ['支付状态', '已支付', 'chip-success'])
  assert.deepEqual(state.paymentFacts[2], ['系统核销', '已核销', 'chip-success'])
  assert.equal(state.paymentFacts[3][1], '退款成功')
})

test('订单账期异常时不展示预警文案、错误逾期天数或催收动作', async t => {
  t.mock.method(globalThis, 'fetch', async path => {
    if (path.includes('/dicts')) {
      const params = new URL(path, 'http://localhost').searchParams
      return Response.json(Object.fromEntries(params.get('codes').split(',').map(code => [code, [{ code: 'TEST', label: '测试' }]])))
    }
    if (path.includes('/account-rules')) return Response.json({})
    return Response.json({ page: 1, size: 10, total: 0, items: [], stats: { pendingReviewOrderCount: 0, pendingReviewCount: 0 } })
  })
  const { state } = await dialog(t, 'Orders', {}, salePermissions)
  await setImmediate()
  const order = { settlementMode: 'CREDIT', paymentStage: 'RELEASED', paymentStatus: 'UNPAID', creditDays: 30, createdAt: '2021-01-01', dueDate: '2021-01-31' }
  assert(state.creditWarning(order).days.includes('逾期'))
  assert.equal(state.creditWarning({ ...order, paymentWarning: '账期合同缺失' }), null)
  for (const dueDate of [null, undefined, '2026-02-30']) {
    assert.equal(state.creditWarning({ ...order, dueDate }), null)
  }
  for (const creditDays of [null, 0, -1, 3.5]) {
    assert.equal(state.creditWarning({ ...order, creditDays }), null)
  }
  assert.equal(state.creditWarning({ ...order, paymentStage: 'PENDING_SIGN' }), null)
})

test('订单摘要按实购行数区分单行品类与跨行合计，不能把整单数量当成首行件数', async t => {
  const { state } = await dialog(t, 'Orders', {}, {})
  const goods = { productName: '球杆', categoryName: '球具', quantity: 2, unitName: '支', lineCount: 1 }
  assert.equal(state.goodsNote(goods), '2 支 · 球具')
  assert.equal(state.goodsNote({ ...goods, categoryName: null }), '2 支')
  assert.equal(state.goodsNote({ ...goods, lineCount: 3, quantity: 33, unitName: '件' }), '实购 3 项 · 合计 33 件')
})

test('内部风控预览跟随口径和两级阈值，编辑草稿不写入，不显示倒置或空阈值', async t => {
  const risk = { basis: 'OVERDUE', stageOneDays: 7, stageTwoDays: 31, basisConfirmed: true }
  const calls = []
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    calls.push([path, init.method ?? 'GET'])
    return Response.json({ risk, modes: [], version: 1 })
  })
  const { state } = await dialog(t, 'OrderAccountSettingsDialog', { labels: {} }, { orders: 'ALL', 'orders.accountRules': 'ALL' })
  await setImmediate()
  assert.deepEqual(state.riskFlow, ['逾期天数', '7天 · 一级关注', '31天 · 二级升级'])
  Object.assign(state.risk, { basis: 'AGING', stageOneDays: 12, stageTwoDays: 39 })
  assert.deepEqual(state.riskFlow, ['应收账龄', '12天 · 一级关注', '39天 · 二级升级'])
  for (const second of ['', 11, 12, 13.5, 90]) {
    state.risk.stageTwoDays = second
    assert.deepEqual(state.riskFlow, [])
  }
  assert.deepEqual(state.saved.risk, risk)
  assert.deepEqual(calls, [['/api/admin/v1/credit/account-rules', 'GET']])
})

test('仅改到期提醒保留原折数，改成新步长后不能再写旧精度，权限收回禁止保存', async t => {
  const current = { version: 5, defaultTermCode: 'CASH', cashDiscountEnabled: true, cashDiscount: 8.27,
    accountLimit: 10000.25, remindDays: 3, risk: {}, modes: [{ termCode: 'CASH', name: '现金支付', days: 0, enabled: true }] }
  const writes = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.match(url, /credit\/account-rules$/)
    if (init.method === 'PUT') {
      const body = JSON.parse(init.body)
      writes.push(body)
      Object.assign(current, body, { version: body.version + 1 })
    }
    return Response.json(current)
  })
  const { state, session } = await dialog(t, 'OrderAccountSettingsDialog', { labels: {} },
    { orders: 'ALL', 'orders.accountRules': 'ALL' })
  await setImmediate()
  assert.equal(state.pricing.cashDiscount, '8.27')
  assert.equal(state.keepingLegacyDiscount, true)
  assert.deepEqual(state.changes, [])
  state.pricing.remindDays = '0'
  state.save()
  state.save()
  await setImmediate()
  assert.equal(writes.length, 1)
  assert.deepEqual(writes[0], { version: 5, cashDiscountEnabled: true, cashDiscount: 8.27,
    accountLimit: 10000.25, remindDays: 0, modes: [{ termCode: 'CASH', name: '现金支付', days: 0, enabled: true, preferred: true }] })
  state.pricing.cashDiscount = '8.28'
  assert.match(state.preview.error, /步长/)
  state.save()
  assert.equal(writes.length, 1)
  state.pricing.cashDiscount = '8.3'
  state.save()
  await setImmediate()
  assert.equal(writes[1].cashDiscount, 8.3)
  assert.equal(writes[1].version, 6)
  assert.equal(state.keepingLegacyDiscount, false)
  state.pricing.cashDiscount = '8.27'
  state.save()
  assert.match(state.preview.error, /步长/)
  state.pricing.cashDiscount = '9'
  delete session.staff.value.permissions['orders.accountRules']
  state.save()
  await setImmediate()
  assert.equal(writes.length, 2)
})

test('账期启用和默认选择须有生效合同，权限不足或模板状态未核实时不放行', async t => {
  const modes = [
    { termCode: 'CASH', name: '现金支付', days: 0, enabled: true },
    { termCode: 'COD', name: '货到付款', days: 7, enabled: true, templateCode: 'COD_TEMPLATE' },
    { termCode: 'T15', name: '十五天', days: 15, enabled: false, templateCode: 'TEMPLATE_15' },
  ]
  const input = { version: 1, defaultTermCode: 'CASH', modes }
  const writes = []
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    if (init.method === 'PUT') writes.push(JSON.parse(init.body))
    return Response.json(input)
  })
  const { state, session } = await dialog(t, 'OrderAccountSettingsDialog', { labels: {} },
    { orders: 'ALL', 'orders.accountRules': 'ALL' })
  await setImmediate()
  const [cash, cod, credit] = state.modes
  assert.equal(state.templateState(cash), '即时付款 · 无账期合同')
  assert.equal(state.paymentPreview(cash), '即时付款 · 0天 · 默认')
  assert.equal(state.paymentPreview(cod), '7天 · 生效状态未核实')
  assert.equal(state.canPrefer(cash), true)
  assert.equal(state.canPrefer(cod), false)
  assert.equal(state.missingContract(credit), true)
  state.adding = { name: '十天', days: 10 }
  state.addMode()
  assert.equal(state.modes.at(-1).enabled, false)
  assert.equal(state.missingContract(state.modes.at(-1)), true)
  state.save()
  await setImmediate()
  assert.equal(writes.length, 1, '未变更的历史启用档位不阻塞新增停用账期')
  assert.equal(writes[0].modes.at(-1).enabled, false)
  state.modes[1].days = 8
  state.save()
  state.modes[1].days = 7
  state.preferred = 1
  state.save()
  state.preferred = 0
  state.modes[2].enabled = true
  state.save()
  await setImmediate()
  assert.equal(writes.length, 1, '调整已启用档位天数、切换默认或新启用均被拦截')
  session.staff.value.permissions['orders.contractTemplates'] = 'ALL'
  assert.equal(state.missingContract(credit), true)
  state.contracts = { templates: [{ templateCode: credit.templateCode, candidate: { status: 'DRAFT' } }] }
  assert.equal(state.missingContract(credit), true)
  state.contracts.templates[0].active = { status: 'ACTIVE', versionNo: 2 }
  assert.equal(state.canPrefer(state.modes[2]), true)
  assert.equal(state.templateState(state.modes[2]), '对应合同：已生效 · V2')
  assert.equal(state.paymentPreview(state.modes[2]), '15天')
  const entry = state.contracts.templates[0]
  state.contracts.templates.push({ ...entry })
  assert.equal(state.templateFor(credit), undefined)
  assert.equal(state.canPrefer(state.modes[2]), false)
  state.contracts.templates.pop()
  entry.readOnly = true
  assert.equal(state.templateFor(credit), undefined)
  assert.equal(state.paymentPreview(state.modes[2]), '15天 · 待合同生效')
  entry.readOnly = false
  assert.equal(state.canPrefer(state.modes[2]), true)
  session.staff.value.permissions['orders.contractTemplates'] = 'NONE'
  assert.equal(state.canPrefer(state.modes[2]), false)
})

test('仅有账期权限也能读取已生效的档位，不加载合同正文，保存不携带就绪声明', async t => {
  const modes = [
    { termCode: 'CASH', name: '现金', days: 0, enabled: true },
    { termCode: 'COD', name: '货到付款', days: 7, enabled: false, templateCode: 'T_COD' },
    { termCode: 'T15', name: '十五天', days: 15, enabled: false, templateCode: 'TEMPLATE_15' },
  ]
  const input = { version: 1, defaultTermCode: 'CASH', modes, contractReadyTerms: ['COD'] }
  const writes = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.match(url, /credit\/account-rules$/)
    if (init.method === 'PUT') writes.push(JSON.parse(init.body))
    return Response.json(input)
  })
  const { state } = await dialog(t, 'OrderAccountSettingsDialog', { labels: {} },
    { orders: 'ALL', 'orders.accountRules': 'ALL' })
  await setImmediate()
  assert.equal(state.templateState(state.modes[1]), '对应合同：已生效')
  assert.equal(state.templateState(state.modes[2]), '对应合同：尚未生效')
  assert.equal(state.missingContract(state.modes[1]), false)
  assert.equal(state.missingContract(state.modes[2]), true)
  state.modes[1].enabled = true
  state.preferred = 1
  state.save()
  await setImmediate()
  assert.equal(writes.length, 1)
  assert.equal(writes[0].modes[1].preferred, true)
  assert.equal(writes[0].contractReadyTerms, undefined)
})

test('刷新合同期间和刷新失败后不拿上次生效版本判断启用资格', async t => {
  const load = Promise.withResolvers()
  const fetch = t.mock.method(globalThis, 'fetch', async () => fetch.mock.callCount() === 0
    ? Response.json([{ templateCode: 'T15', active: { status: 'ACTIVE' } }]) : load.promise)
  const { state } = await dialog(t, 'OrderTemplateSettings', { labels: {} })
  await setImmediate()
  assert.equal(state.verifiedTemplates[0].active.status, 'ACTIVE')
  const refresh = state.refresh()
  assert.equal(state.verifiedTemplates, undefined)
  load.reject(new TypeError('fetch failed'))
  await refresh
  assert.equal(state.verifiedTemplates, undefined)
  assert.equal(state.templates[0].templateCode, 'T15')
})

test('翻页插入订单后先清理过期总额，全量读取失败时禁止导出，重试首页恢复全量和筛选统计', async t => {
  let matched = 21
  let fail = false
  t.mock.method(globalThis, 'fetch', async path => {
    const q = new URL(path, 'http://localhost').searchParams
    if (path.includes('/dicts')) return Response.json(Object.fromEntries(q.get('codes').split(',')
      .map(code => [code, [{ code: 'TEST', label: '测试' }]])))
    if (path.includes('/account-rules')) return Response.json({})
    const full = !q.has('keyword')
    if (full && fail) return Response.json({ message: '总额暂不可用' }, { status: 503 })
    const total = matched + Number(full)
    return Response.json({ page: +q.get('page'), total, size: +q.get('size'), items: [],
      stats: { orderCount: total, totalPayableAmount: matched * 10 + (full ? 99 : 0) } })
  })
  const { state } = await dialog(t, 'Orders', {}, { ...salePermissions, 'orders.export': 'ALL' })
  await setImmediate()
  state.filters = { keyword: '测试' }
  state.applyFilters()
  await setImmediate()
  assert.equal(state.overview.totalPayableAmount, 309)
  assert.equal(state.table.stats.totalPayableAmount, 210)
  matched++
  fail = true
  await state.turnPage(2)
  assert(state.error)
  assert.equal(state.overview, null)
  assert(!state.canExportList)
  fail = false
  await state.loadPage()
  assert.equal(state.error, '')
  assert.equal(state.table.page, 1)
  assert.equal(state.table.stats.totalPayableAmount, 220)
  assert.equal(state.overview.totalPayableAmount, 319)
  assert(state.canExportList)
  matched--
  await state.turnPage(2)
  assert.equal(state.table.page, 1)
  assert.equal(state.table.stats.totalPayableAmount, 210)
  assert.equal(state.overview.totalPayableAmount, 309)
})

test('供应商账款待开票按原型显示，点击只切换已提交筛选的进项票状态', async t => {
  const applied = { keyword: '验收', status: 'OPEN', settlementMode: 'MONTHLY', invoiceStatus: 'ISSUED' }
  const queries = []
  const { state, inputs, session } = await dialog(t, 'LedgerHeader', {
    kind: 'payables', applied, summary: { pendingInvoiceCount: 2 }, busy: false, exporting: false,
    labels: { finance_payable_status: [{ code: 'OPEN', label: '待付款' },
      { code: 'PAID', label: '已付款' }, { code: 'CLOSED', label: '已关闭' }] },
    onSearch: filters => queries.push(filters),
  }, { payables: 'ALL' })
  const card = state.cards.at(-1)
  assert.deepEqual([card.name, card.foot, card.value, card.unit], ['待开票', '进项发票', 2, '单'])
  assert.deepEqual(state.statuses.map(item => item.code), ['OPEN', 'PAID'])
  state.draft.keyword = '未提交'
  state.showPendingInvoices()
  assert.deepEqual(queries, [{ ...applied, invoiceStatus: 'PENDING' }])
  inputs.applied = queries[0]
  await nextTick()
  state.showPendingInvoices()
  assert.deepEqual(queries[1], { ...applied, invoiceStatus: undefined })
  inputs.busy = true
  await nextTick()
  state.showPendingInvoices()
  inputs.busy = false
  session.staff.value.permissions = {}
  await nextTick()
  state.showPendingInvoices()
  assert.equal(queries.length, 2)
})

const templateAccess = { orders: 'ALL', 'orders.contractTemplates': 'ALL' }

test('合同区分无权单独查看电子章、无可用图片和加载失败，撤权后隐藏旧图片', async t => {
  const archive = { orderNo: 'DD1', contractNo: 'HT1', content: '订单合同', sealUrl: null }
  t.mock.method(globalThis, 'fetch', async () => Response.json(archive))
  const { state, session } = await dialog(t, 'OrderContractDialog', { orderNo: 'DD1', labels: {} }, { orders: 'ALL' })
  await setImmediate()
  assert.equal(state.sealStatus, '无权单独查看电子章图片')
  assert.equal(state.contract.content, '订单合同')
  session.staff.value.permissions = templateAccess
  await state.load()
  assert.equal(state.sealStatus, '未提供可查看的电子章')
  archive.sealUrl = 'https://example.invalid/seal'
  await state.load()
  assert.equal(state.sealUrl, archive.sealUrl)
  assert.equal(state.sealStatus, '使用合同生成时留存的图片')
  state.sealFailed = true
  assert.equal(state.sealStatus, '加载失败，请刷新合同')
  assert.equal(state.sealUrl, '')
  await state.load()
  assert.equal(state.sealUrl, archive.sealUrl)
  session.staff.value.permissions = { ...templateAccess, 'orders.contractTemplates': 'UNIT' }
  assert.equal(state.sealUrl, '')
  assert.equal(state.sealStatus, '无权单独查看电子章图片')
})

const activeReference = {
  templateCode: 'CT-OLD', title: '参考模板',
  active: { versionNo: 7, status: 'ACTIVE', content: '模板原文 {{orderNo}}', sealUrl: 'https://example.invalid/seal' },
  candidate: { versionNo: 8, status: 'DRAFT', content: '新版草稿' },
}

test('合同缺档需显式预览，只按本单留存编码读取唯一生效版本，不使用现账期或草稿，不生成合同或副本', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push([url, init.method ?? 'GET'])
    if (url.endsWith('/contract')) return Response.json({ detail: '订单未留存独立合同' }, { status: 404 })
    if (url.endsWith('/template-reference')) return Response.json({ orderNo: 'OLD/A', templateCode: 'CT-OLD' })
    return Response.json([{ ...activeReference, templateCode: 'CT-NEW' }, activeReference])
  })
  const { state } = await dialog(t, 'OrderContractDialog', {
    orderNo: 'OLD/A', embedded: true, labels: {}, allowExport: true,
  }, templateAccess)
  await setImmediate()
  assert.equal(requests.length, 1)
  assert.equal(state.needsReference, true)
  await Promise.all([state.previewReference(), state.previewReference()])
  assert.deepEqual(requests, [
    ['/api/admin/v1/trade/orders/OLD%2FA/contract', 'GET'],
    ['/api/admin/v1/trade/orders/OLD%2FA/contract/template-reference', 'GET'],
    ['/api/admin/v1/contract/templates', 'GET'],
  ])
  assert.deepEqual({ ...state.reference }, {
    templateCode: 'CT-OLD', title: '参考模板', versionNo: 7, content: '模板原文 {{orderNo}}',
  })
  assert.equal(state.contract, undefined)
  state.output('download')
  state.output('print')
  assert.equal(state.printDocument, '')
  assert.equal(state.outputError, '')
  state.closeReference()
  assert.equal(state.reference, undefined)
  assert.equal(state.error, '订单未留存独立合同')
})

test('原合同缺少正文时只用其模板编码，完整正文、无留存编码、非缺档错误或跨单响应均不查模板', async t => {
  const archive = { orderNo: 'DD1', contractNo: 'HT1', versionNo: 2, templateCode: 'CT-OLD', content: ' ' }
  let source = archive
  const requests = []
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url)
    if (url.endsWith('/templates')) return Response.json([activeReference])
    if (source === 'network') throw new TypeError()
    if (typeof source === 'number') return Response.json({}, { status: source })
    return Response.json(source)
  })
  const { state } = await dialog(t, 'OrderContractDialog', { orderNo: 'DD1', labels: {}, allowExport: true }, templateAccess)
  await setImmediate()
  await state.previewReference()
  assert.equal(state.reference.versionNo, 7)
  state.closeReference()
  state.output('print')
  state.output('download')
  assert.equal(state.printDocument, '')
  assert.equal(state.outputError, '')
  assert.deepEqual({ ...state.contract }, archive)
  for (source of [{ ...archive, content: '旧版正文' }, { ...archive, templateCode: '' },
    { ...archive, orderNo: 'DD2' }, 403, 500, 'network']) {
    await state.load()
    await state.previewReference()
    assert.equal(state.reference, undefined)
  }
  assert.deepEqual(requests.filter(url => !url.endsWith('/contract')), ['/api/admin/v1/contract/templates'])
})

test('无本单原始关联、错单、无权限、同码冲突或无生效正文均不得降级展示其他模板', async t => {
  let link = { orderNo: 'DD1', templateCode: 'CT-OLD' }
  let templates
  let reads = 0
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/contract')) return Response.json({}, { status: 404 })
    if (url.endsWith('/template-reference')) {
      if (typeof link === 'number') return Response.json({}, { status: link })
      return Response.json(link)
    }
    reads++
    return Response.json(templates)
  })
  const { state, session } = await dialog(t, 'OrderContractDialog', { orderNo: 'DD1', labels: {} }, templateAccess)
  await setImmediate()
  for (templates of [[], [activeReference, activeReference], [{ ...activeReference, templateCode: 'CT-NEW' }],
    [{ ...activeReference, active: null }], ...[{ status: 'RETIRED' }, { status: 'DRAFT' }, { content: '' }, { versionNo: 0 }]
      .map(change => [{ ...activeReference, active: { ...activeReference.active, ...change } }])]) {
    await state.previewReference()
    assert.equal(state.reference, undefined)
    assert.match(state.referenceError, /无法唯一确定|暂无可预览/)
  }
  assert.equal(reads, 8)
  for (link of [403, 404, { orderNo: 'DD2', templateCode: 'CT-OLD' }, { orderNo: 'DD1', templateCode: '  ' }]) {
    await state.previewReference()
    assert.equal(state.reference, undefined)
    assert.match(state.referenceError, /无权|未查到/)
  }
  assert.equal(reads, 8)
  session.staff.value.permissions = { orders: 'ALL' }
  await nextTick()
  assert.match(state.referenceBlock, /无权/)
  assert.equal(state.referenceError, '')
})

test('模板参考须同时有全局订单和模板权限，撤权、关闭、换单或重查时取消两段查阅，旧响应不回显', async t => {
  const slow = Promise.withResolvers()
  let slowPath = ''
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    calls.push({ url, signal })
    if (url.endsWith('/contract')) return Response.json({}, { status: 404 })
    if (slowPath && url.endsWith(slowPath)) return slow.promise.then(value => Response.json(value))
    return Response.json(url.endsWith('/template-reference') ? { orderNo: 'A', templateCode: 'CT-OLD' } : [activeReference])
  })
  const { state, inputs, session } = await dialog(t, 'OrderContractDialog', { orderNo: 'A', embedded: true, labels: {} }, templateAccess)
  await setImmediate()
  for (const grants of [{ orders: 'ALL' }, { 'orders.contractTemplates': 'ALL' }, { ...templateAccess, orders: 'UNIT' },
    { ...templateAccess, 'orders.contractTemplates': 'UNIT' }]) {
    session.staff.value.permissions = grants
    await nextTick()
    await state.previewReference()
    assert.match(state.referenceBlock, /无权/)
    assert.equal(calls.length, 1)
  }
  session.staff.value.permissions = templateAccess
  await state.previewReference()
  assert(state.reference)
  session.staff.value.permissions = { orders: 'ALL' }
  await nextTick()
  assert.equal(state.reference, undefined)
  session.staff.value.permissions = templateAccess
  slowPath = '/template-reference'
  const closed = state.previewReference()
  state.close()
  assert(calls.at(-1).signal.aborted)
  slowPath = '/templates'
  const refreshed = state.previewReference()
  await setImmediate()
  const oldList = calls.at(-1)
  await state.load()
  assert(oldList.signal.aborted)
  const revoked = state.previewReference()
  await setImmediate()
  session.staff.value.permissions = {}
  await nextTick()
  assert(calls.at(-1).signal.aborted)
  session.staff.value.permissions = templateAccess
  const changed = state.previewReference()
  await setImmediate()
  const switched = calls.at(-1)
  inputs.orderNo = 'B'
  await setImmediate()
  assert(switched.signal.aborted)
  slow.resolve([activeReference])
  await Promise.all([closed, refreshed, revoked, changed])
  assert.equal(state.reference, undefined)
  assert.equal(state.referenceBusy, false)
  assert.equal(state.referenceError, '')
  assert(calls.at(-1).url.endsWith('/B/contract'))
})
