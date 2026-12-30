import assert from 'node:assert/strict'
import test from 'node:test'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { createServer } from 'vite'
import { listArrivalBatches } from '../src/api/stockPlans.ts'
import { countedReceipt, receiptLines, receiptRows, receiptSummary } from '../src/views/stockPlan.ts'
import { canDispatch, canInspect, deskDetail, deskRow, initialShipment, linkedRow, listParams, quantities } from '../src/views/stockDesk.ts'

const actions = ['stockPlans.purchase', 'arrivals.ship', 'arrivals.receive', 'arrivals']
const plan = {
  id: '9007199254740993', planNo: 'BH10', status: 'APPROVED', actions,
  productName: '手套', itemCount: 2, receivingWarehouseName: '甲仓', progress: 'PARTIAL',
}
const batch = { planId: plan.id, planNo: 'BH10', deliveryId: '9007199254740995', deliveryNo: 'FH10', trackingNo: 'T10' }
function sample() {
  return {
    plan,
    items: [
      { id: '1', productName: '手套', receivingWarehouseId: 'A', receivingWarehouseName: '甲仓', actions,
        approvedQty: 24, qualifiedQty: 24, pendingQty: 0, remainingQty: 0, rejectedQty: 0 },
      { id: '2', productName: '巧粉', receivingWarehouseId: 'B', receivingWarehouseName: '乙仓', actions,
        approvedQty: 100, qualifiedQty: 38, pendingQty: 20, remainingQty: 42, rejectedQty: 2 },
    ],
    deliveries: [{ id: '999', trackingNo: 'T20', deliveryNo: 'FH20' }, { id: batch.deliveryId, trackingNo: 'T10', deliveryNo: 'FH10' }],
    deliveryItems: [
      { id: '3', planItemId: '1', deliveryId: '999', shippedQty: 24, pendingQty: 0, qualifiedQty: 24, rejectedQty: 0 },
      { id: '4', planItemId: '2', deliveryId: batch.deliveryId, shippedQty: 60, pendingQty: 20, qualifiedQty: 38, rejectedQty: 2 },
    ],
    receipts: [], receiptItems: [],
  }
}

test('按运单查询独立批次分页，计划筛选不向批次接口混入布尔值', async t => {
  const query = { keyword: 'T+1', filter: 'PENDING', warehouseId: '9007199254740994' }
  t.mock.method(globalThis, 'fetch', async url => {
    const { pathname, searchParams } = new URL(url, 'http://localhost')
    assert.equal(pathname, '/api/admin/v1/arrivals/batches')
    assert.deepEqual(Object.fromEntries(searchParams), {
      keyword: 'T+1', warehouseId: query.warehouseId, state: 'PENDING', page: '2', size: '10',
    })
    return Response.json({ items: [batch], page: 2, size: 10, total: 11 })
  })
  const result = await listArrivalBatches({ ...listParams('arrivals', query), page: 2, size: 10 })
  assert.equal(deskRow(result.items[0]).id, batch.deliveryId)
  assert.equal(listParams('stock-plans', { ...query, filter: 'SHIP' }).remainingOnly, 'true')
  assert.equal(listParams('stock-plans', { ...query, filter: 'RECEIVE' }).pendingOnly, 'true')
})

test('采购优先定位唯一命中的可发商品，歧义、多条未命中和不可发的命中行不代选其他商品', () => {
  const a = { productName: '球杆', productCode: 'SP1', skuCode: 'A01', categoryName: '球具' }
  const b = { productName: '球刷', productCode: 'SP2', skuCode: 'B02', categoryName: '球具' }
  const c = { productName: '球盒', productCode: 'SP3', skuCode: 'C03', categoryName: '球具' }
  const record = { items: [a, b, c], matchedLine: b, detail: { plan, deliveries: [] } }
  for (const keyword of ['球刷', 'sp2', 'B02']) {
    assert.equal(initialShipment(record, [a, b], keyword), b)
  }
  assert.equal(initialShipment(record, [a], 'B02'), undefined)
  assert.equal(initialShipment(record, [a, b], '球'), undefined)
  assert.equal(initialShipment(record, [a, b], 'BH123'), undefined)
  assert.equal(initialShipment(record, [b], ''), b)
  assert.equal(initialShipment(record, [], 'B02'), undefined)
})

test('搜索后可见商品缩减为一项时仍核对关键词和列表商品，不默认发出另一规格', async t => {
  const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true } })
  t.after(() => vite.close())
  const { default: Focus } = await vite.ssrLoadModule('/src/views/StockFocus.vue')
  const source = sample()
  const item = source.items[1]
  item.skuCode = 'SKU-B'
  source.items = [item]
  source.plan = { ...plan, itemCount: 1, productName: item.productName, receivingWarehouseName: item.receivingWarehouseName }
  source.deliveries = source.deliveries.slice(1)
  source.deliveryItems = source.deliveryItems.slice(1)
  const stale = deskDetail('stock-plans', deskRow(plan), source, '')
  assert.equal(initialShipment(stale, [item], 'SKU-A'), undefined)
  const html = await renderToString(createSSRApp(Focus, { record: stale, linked: true, keyword: 'SKU-A' }))
  assert.match(html, /重新查询/)
  assert.doesNotMatch(html, /登记供应商发货/)
  const sameName = deskDetail('stock-plans', deskRow({ ...source.plan, itemCount: 2 }), source, '')
  assert.equal(initialShipment(sameName, [item], 'T10'), undefined)
  const otherWarehouse = deskRow({ ...source.plan, receivingWarehouseName: '甲仓' })
  const swapped = deskDetail('stock-plans', otherWarehouse, source, '')
  assert.equal(initialShipment(swapped, [item], item.productName), undefined)
  assert.equal(initialShipment(swapped, [item], 'T10'), undefined)
  const current = deskDetail('stock-plans', deskRow(source.plan), source, '')
  assert.equal(initialShipment(current, [item], 'SKU-A'), undefined)
  assert.equal(initialShipment(current, [item], 'SKU-B'), item)
  assert.equal(initialShipment(current, [item], plan.planNo), item)
  assert.equal(initialShipment(current, [item], 'T10'), item)
  assert.equal(initialShipment(current, [item], ''), item)
})

test('跨仓查询按清单命中行核对收货仓，不能拿详情首行替代', () => {
  const source = sample()
  const item = source.items[1]
  Object.assign(item, { categoryName: '球具', receivingAddress: '乙仓地址' })
  const summary = {
    ...plan, productName: item.productName, categoryName: item.categoryName,
    receivingWarehouseName: item.receivingWarehouseName, receivingAddress: item.receivingAddress,
  }
  const selected = fields => deskDetail('stock-plans', deskRow({ ...summary, ...fields }), source, 'B')
  assert.equal(initialShipment(selected({}), [item], item.productName), item)
  assert.equal(initialShipment(selected({ receivingAddress: '其他地址' }), [item], item.productName), undefined)
  assert.equal(initialShipment(selected({ categoryName: '其他品类' }), [item], item.productName), undefined)
})

test('计划按来源与可发条件共同筛选，保留加急原单，单仓不误用整单数量', () => {
  const query = { source: 'URGENT', keyword: 'DD1', warehouseId: 'A', filter: 'SHIP' }
  assert.deepEqual(listParams('stock-plans', query), {
    source: 'URGENT', keyword: 'DD1', warehouseId: 'A', remainingOnly: 'true',
  })
  assert.equal(listParams('arrivals', { ...query, filter: '' }).source, undefined)
  const urgent = { ...plan, sourceOrderNo: 'DD1', sourceShortageQty: 5, pendingQty: 3, remainingQty: 2 }
  assert.equal(deskRow(urgent).plan.sourceOrderNo, 'DD1')
  assert.equal(deskRow(urgent).amounts, '待验 3 件 · 可发 2 件')
  assert.equal(deskRow({ ...urgent, warehouseCount: 2 }, 'A').amounts, '')
  assert.equal(deskRow({ ...urgent, sourceCancelled: true }).plan.sourceCancelled, true)
})

test('计划清单与详情展示北京时间的提报时间，区分草稿和缺失时间的历史记录', async t => {
  const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true } })
  t.after(() => vite.close())
  const { default: Focus } = await vite.ssrLoadModule('/src/views/StockFocus.vue')
  const submittedAt = '2026-12-29T16:08:35Z'
  for (const [fields, expected] of [
    [{ submittedAt, applicantId: '7', revision: 2 }, '提报时间 2026-12-30 00:08:35'],
    [{ submittedAt, sourceOrderNo: 'DD10', applicantId: null }, '提报时间 2026-12-30 00:08:35'],
    [{ submittedAt: null, status: 'DRAFT' }, '尚未提报'],
    [{ submittedAt: null }, '提报时间未记录'],
  ]) {
    const source = sample()
    source.plan = { ...plan, ...fields }
    const row = deskRow(source.plan)
    assert.equal(row.submitted, expected)
    const record = deskDetail('stock-plans', row, source, '')
    const html = await renderToString(createSSRApp(Focus, { record, linked: false }))
    assert.ok(html.includes(expected))
  }
})

test('同运单的不同批次展示各自的批次号、发货日期和商品项数', () => {
  const data = { ...batch, productName: '手套', receivingWarehouseName: '乙仓', shippedOn: '2026-12-20', itemCount: 2 }
  const row = deskRow(data)
  assert.equal(row.title, 'T10')
  assert.equal(row.subtitle, '手套 等 2 项 · 乙仓')
  assert.equal(row.batchInfo, '批次 FH10 · 2026-12-20 发出')
  assert.notEqual(row.batchInfo, deskRow({ ...data, deliveryNo: 'FH11' }).batchInfo)
  assert.equal(deskRow({ ...data, trackingNo: null, shippedOn: null }).title, 'FH10')
})

test('已验完不等于全部合格，有拒收时不得用成功状态，未验完仍列待验量', () => {
  const result = (qualifiedQty, rejectedQty, pendingQty = 0) => deskRow({ ...batch, qualifiedQty, rejectedQty, pendingQty })
  assert.equal(result(5, 0).status, '全部合格')
  assert.equal(result(4, 1).status, '验完 · 有拒收')
  assert.equal(result(4, 1).tone, 'warn')
  assert.equal(result(0, 5).status, '全部拒收')
  assert.equal(result(0, 5).tone, 'danger')
  assert.equal(result(0, 2, 3).status, '待验 3 件')
})

test('搜索词同时命中其他商品运单和规格，或列表命中行与可发商品不一致，须主动选品', () => {
  const source = sample()
  const [a, b] = source.items
  Object.assign(a, { remainingQty: 1, skuCode: 'A88' })
  source.deliveries[1].trackingNo = 'EXP88'
  const selected = name => deskDetail('stock-plans', deskRow({ ...plan, productName: name }), source, '')
  const first = selected(a.productName)
  assert.equal(initialShipment(first, [a, b], '88'), undefined)
  source.deliveries[1].trackingNo = 'EXP90'
  const other = selected(b.productName)
  assert.equal(initialShipment(other, [a, b], '88'), undefined)
  assert.equal(initialShipment(first, [a, b], '88'), a)
})

test('跨菜单按目标 ID 和单号定位，运单或商品模糊匹配不得顶替目标', () => {
  const other = deskRow({ ...batch, deliveryId: '12', deliveryNo: 'FH109', trackingNo: 'FH10' })
  const row = deskRow(batch)
  const target = { id: batch.deliveryId, keyword: batch.deliveryNo }
  assert.equal(linkedRow([other, row], target), row)
  assert.equal(linkedRow([other], target), undefined)
  assert.equal(linkedRow([{ ...row, number: 'FH9' }], target), undefined)
  assert.equal(linkedRow([deskRow({ ...plan, id: '8' })], { id: plan.id, keyword: plan.planNo }), undefined)
  assert.equal(linkedRow([deskRow(plan)], { id: plan.id, keyword: plan.planNo }).id, plan.id)
})

test('选仓只汇总本仓明细，采购操作同时要求表头与商品权限', () => {
  const header = { ...plan, warehouseCount: 2 }
  assert.equal(deskRow(header).title, '手套 等 2 项')
  const selected = deskRow(header, 'A')
  assert.equal(selected.status, '整单部分到货')
  assert.equal(selected.title, '手套')
  const a = deskDetail('stock-plans', selected, sample(), 'A')
  assert.deepEqual(quantities(a), { total: 24, qualified: 24, pending: 0, remaining: 0, rejected: 0 })
  assert.equal(a.items.length, 1)
  assert.equal(canDispatch(a.detail.plan, a.items[0]), false)
  assert.equal(canDispatch(a.detail.plan, a.detail.items[1]), false)
  const b = deskDetail('stock-plans', deskRow(plan), sample(), 'B')
  assert.equal(canDispatch(b.detail.plan, b.items[0]), true)
  assert.equal(canDispatch({ ...plan, actions: [] }, b.items[0]), false)
  assert.equal(canDispatch(plan, { ...b.items[0], actions: ['stockPlans.purchase'] }), false)
  assert.equal(canDispatch({ ...plan, status: 'DRAFT' }, b.items[0]), false)
})

test('按批次 ID 定位历史运单，混仓、失效单据及不可验行不允许误收', () => {
  const row = deskRow(batch)
  const result = deskDetail('arrivals', row, sample(), 'B')
  assert.equal(result.batch.batch.trackingNo, 'T10')
  assert.equal(quantities(result).total, 60)
  assert.equal(canInspect(result), true)
  result.batch.lines[0].pendingQty = 0
  assert.equal(canInspect(result), false)
  const noScope = sample()
  noScope.items[1].actions = []
  assert.equal(canInspect(deskDetail('arrivals', row, noScope, 'B')), false)
  assert.throws(() => deskDetail('arrivals', row, sample(), 'A'), /收货仓/)
  assert.throws(() => deskDetail('arrivals', { ...row, planId: '1' }, sample(), ''), /计划已变更/)
  assert.throws(() => deskDetail('arrivals', { ...row, id: '1' }, sample(), ''), /批次已变更/)
  const mixed = sample()
  mixed.deliveryItems[0].deliveryId = row.id
  assert.throws(() => deskDetail('arrivals', row, mixed, ''), /收货仓/)
})

test('新版按实到数减拒收，未到不入库。原版仍预填全部待验', () => {
  const [row] = receiptRows([{ id: '42', pendingQty: 60, item: { actions } }])
  assert.equal(row.qualifiedQty, 60)
  const receive = (actual, rejectedQty = 0) => countedReceipt({ ...row, rejectedQty }, actual)
  assert.throws(() => receiptLines([receive('')], ''), /至少验收/)
  const part = [receive(40, 2)]
  assert.equal(receiptSummary(part), '本次合格 38 件，拒收 2 件，余下待验 20 件')
  assert.throws(() => receiptLines(part, ''), /拒收原因/)
  assert.deepEqual(receiptLines(part, '破损'), [{ deliveryItemId: '42', qualifiedQty: 38, rejectedQty: 2 }])
  assert.equal(receiptLines([receive(60, 60)], '错发')[0].qualifiedQty, 0)
  assert.throws(() => receiptLines([receive(1, 2)], '破损'), /拒收件数不能超过/)
  for (const n of [-1, 1.5, 61]) assert.throws(() => receiptLines([receive(n)], ''), /实际到货/)
})

test('计划可同时发货和验收，单批按权限直达，多批必须选择，混仓不得办理', async t => {
  const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true } })
  t.after(() => vite.close())
  const { default: Focus } = await vite.ssrLoadModule('/src/views/StockFocus.vue')
  const source = sample()
  const render = (linked = true, warehouse = 'B') => {
    const record = deskDetail('stock-plans', deskRow(plan), source, warehouse)
    return renderToString(createSSRApp(Focus, { record, linked }))
  }
  const both = await render()
  assert.match(both, /登记供应商发货/)
  assert.match(both, /等待仓库验收 · 20 件/)
  assert.match(both, /前往验收/)
  assert.doesNotMatch(await render(false), /前往验收|查看到货情况/)
  assert.doesNotMatch(await render(true, 'A'), /前往验收|等待仓库验收/)
  source.items[1].actions = ['arrivals']
  assert.match(await render(), /查看到货情况/)
  assert.doesNotMatch(await render(), /前往验收/)
  source.items[1].actions = actions
  source.deliveries.push({ ...source.deliveries[1], id: '8', deliveryNo: 'FH11' })
  source.deliveryItems.push({ ...source.deliveryItems[1], id: '9', deliveryId: '8' })
  source.items[1].pendingQty = 40
  const multi = await render()
  assert.match(multi, /选择待验批次/)
  assert.match(multi, /FH11/)
  assert.doesNotMatch(multi, /前往验收/)
  source.deliveryItems[0].deliveryId = '8'
  assert.doesNotMatch(await render(), /选择待验批次/)
})

test('只有采购查看权时可在计划内按批核对商品、轨迹和拒收原因，不开放到货和跨仓记录', async t => {
  const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true } })
  t.after(() => vite.close())
  const { default: Focus } = await vite.ssrLoadModule('/src/views/StockFocus.vue')
  const source = sample()
  const purchase = ['stockPlans.purchase']
  source.plan = { ...plan, actions: purchase }
  source.items[1].actions = purchase
  source.receipts = [
    { id: '20', deliveryId: batch.deliveryId, receiptNo: 'YS20', remark: '包装破损', inspectedAt: '2026-12-01T06:00:00Z' },
    { id: '21', deliveryId: '999', receiptNo: 'YS21', remark: '其他仓备注', inspectedAt: '2026-12-01T06:00:00Z' },
  ]
  source.receiptItems = [{ receiptId: '20', deliveryItemId: '4', qualifiedQty: 38, rejectedQty: 2 }]
  const record = deskDetail('stock-plans', deskRow(source.plan), source, 'B')
  const html = await renderToString(createSSRApp(Focus, { record, linked: true }))
  assert.match(html, /查看轨迹/)
  assert.match(html, /包装破损/)
  assert.match(html, /发货 60 · 合格 38 · 拒收 2 · 待验 20 件/)
  assert.doesNotMatch(html, /其他仓备注|T20|查看批次|前往验收|登记供应商发货/)
})

test('新版提供批次直接验收入口，仅查看时保留记录，实到表单初始为零入库', async t => {
  const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true } })
  t.after(() => vite.close())
  const { default: Focus } = await vite.ssrLoadModule('/src/views/StockFocus.vue')
  const { default: Form } = await vite.ssrLoadModule('/src/views/StockBatchForm.vue')
  const record = deskDetail('arrivals', deskRow(batch), sample(), 'B')
  const render = () => renderToString(createSSRApp(Focus, { record, linked: true }))
  assert.match(await render(), />到货验收</)
  const form = await renderToString(createSSRApp(Form, {
    guided: true, detail: record.detail, operation: { receive: record.batch },
  }))
  assert.match(form, /本次合格 0 件，拒收 0 件，余下待验 20 件/)
  record.detail.plan.actions = []
  assert.doesNotMatch(await render(), />到货验收</)
  const source = sample()
  source.plan = { ...plan, sourceOrderNo: 'DD123', sourceItemKind: 'GIFT', sourceLineId: '82' }
  for (const mode of ['arrivals', 'stock-plans']) {
    const selected = deskDetail(mode, deskRow(mode === 'arrivals' ? batch : plan), source, 'B')
    const renderOrder = canViewOrder => renderToString(createSSRApp(Focus, { record: selected, linked: true, canViewOrder }))
    assert.match(await renderOrder(true), /DD123 ↗/)
    assert.doesNotMatch(await renderOrder(false), /DD123 ↗/)
    assert.match(await renderOrder(false), /订单加急 · 赠品/)
  }
})
