import assert from 'node:assert/strict'
import test from 'node:test'
import { checkRows } from '../src/api/rowError.ts'
import { createServer } from 'vite'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import {
  loadSourcePlan, purchaseAction, receiptLines, receiptRows, receiptSummary, shipmentOptions, sourcePlanViews,
  uncountedReceipts,
} from '../src/views/stockPlan.ts'

test('批量填入只处理所有页中从未清点的可验行，保留实到零、拒收和部分到货', () => {
  const rows = Array.from({ length: 12 }, () => ({ enabled: true, actual: '', rejectedQty: 0 }))
  Object.assign(rows[0], { actual: 3, rejectedQty: 1 })
  rows[1].actual = 0
  rows[2].enabled = false
  rows[10].actual = 2
  rows[11].rejectedQty = 1
  assert.deepEqual(uncountedReceipts(rows), rows.slice(3, 10))
  for (const row of uncountedReceipts(rows)) row.actual = 5
  assert.equal(uncountedReceipts(rows).length, 0)
  assert.deepEqual(rows[0], { enabled: true, actual: 3, rejectedQty: 1 })
  assert.equal(rows[11].actual, '')
})

test('本次验收合计只计可办理行，分次收货后仍显示待验余量，超额时不显示负数', () => {
  const rows = receiptRows([
    { id: '1', pendingQty: 5, item: { actions: ['arrivals.receive'] } },
    { id: '2', pendingQty: 3, item: { actions: [] } },
  ])
  assert.equal(receiptSummary(rows), '本次合格 5 件，拒收 0 件，余下待验 0 件')
  Object.assign(rows[0], { qualifiedQty: 2, rejectedQty: 1 })
  assert.equal(receiptSummary(rows), '本次合格 2 件，拒收 1 件，余下待验 2 件')
  rows[0].rejectedQty = 4
  assert.match(receiptSummary(rows), /不能超过/)
})

test('采购入口区分无权限、已发完、仅采购查看和可登记发货', () => {
  const actions = ['stockPlans.purchase']
  assert.equal(purchaseAction({ actions: [], remainingQty: 5 }), '')
  assert.equal(purchaseAction({ actions, remainingQty: 0 }), '查看采购记录')
  assert.equal(purchaseAction({ actions, remainingQty: 5 }), '查看采购明细')
  assert.equal(purchaseAction({ actions: [...actions, 'arrivals.ship'], remainingQty: 5 }), '采购发货')
})

test('入库批次只查获准页面，忽略相似编号，按实际收货仓和完整计划号复核来源', async t => {
  const signal = new AbortController().signal
  const requests = []
  const plan = { planNo: 'BH10', id: '9007199254740993', status: 'APPROVED' }
  const detail = { plan, items: [{ receivingWarehouseId: '7' }] }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.signal, signal)
    const { pathname, searchParams } = new URL(url, 'http://localhost')
    requests.push(pathname)
    if (pathname.endsWith('/' + plan.id)) return Response.json(detail)
    assert.equal(searchParams.get('keyword'), plan.planNo)
    assert.equal(searchParams.get('warehouseId'), '7')
    assert.equal(searchParams.get('status'), 'APPROVED')
    const page = Number(searchParams.get('page'))
    const items = [page === 1 ? { planNo: 'BH100', id: '1' } : plan]
    return Response.json({ page, size: 1, items, total: pathname.endsWith('/arrivals') ? 2 : 1 })
  })
  const permissions = new Set(['stockPlans'])
  const load = () => loadSourcePlan('7', plan.planNo, sourcePlanViews(code => permissions.has(code)), signal)
  await assert.rejects(load(), /未查到/)
  assert.equal(requests.length, 0)
  permissions.add('arrivals')
  assert.deepEqual(await load(), { detail, arrivals: true })
  assert.deepEqual(requests, ['/api/admin/v1/arrivals', '/api/admin/v1/arrivals', '/api/admin/v1/arrivals/' + plan.id])
  permissions.add('stockPlans.purchase')
  assert.deepEqual(await load(), { detail, arrivals: true })
  assert.equal(requests[3], '/api/admin/v1/stock-plans')
  detail.items[0].receivingWarehouseId = '8'
  await assert.rejects(load(), /不匹配/)
})

test('旧申请缺少品类快照，不能将同仓的未分类商品合并发货', () => {
  for (const categoryName of [null, '', '   ']) {
    const item = { id: '1', categoryName, receivingWarehouseId: '2', remainingQty: 1, actions: ['arrivals.ship'] }
    assert.deepEqual(shipmentOptions(item, [item, { ...item, id: '2' }]), [])
  }
})

test('申请人按来源区分自动与手动提报，草稿和缺少依据的历史记录不误标', async t => {
  const vite = await createServer({
    server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { default: Dialog } = await vite.ssrLoadModule('/src/views/StockPlanDetail.vue')
  async function applicant(fields) {
    const plan = { status: 'PENDING_REVIEW', actions: [], ...fields }
    const detail = { plan, items: [], reviews: [], deliveries: [], deliveryItems: [], receipts: [], receiptItems: [] }
    const html = await renderToString(createSSRApp(Dialog, { detail, mode: 'view', arrivals: false }))
    return html.match(/<dt[^>]*>申请人<\/dt><dd[^>]*>(.*?)<\/dd>/s)[1]
  }
  const auto = await applicant({ sourceOrderNo: 'DD1', applicantId: null, applicantName: '系统自动提报' })
  assert.match(auto, /chip-info[^>]*>系统自动提报</)
  assert.equal(auto.match(/系统自动提报/g).length, 1)
  const manual = await applicant({ applicantId: '8', applicantName: '系统自动提报', status: 'REJECTED' })
  assert.match(manual, /chip-cyan[^>]*>手动提报<.*系统自动提报/s)
  assert.doesNotMatch(manual, /chip-info/)
  const draft = await applicant({ applicantId: '8', applicantName: '测试员', status: 'DRAFT' })
  assert.match(draft, /chip-muted[^>]*>草稿<.*测试员/s)
  assert.doesNotMatch(draft, /手动提报/)
  const history = await applicant({ applicantName: '历史申请人' })
  assert.match(history, /历史申请人/)
  assert.doesNotMatch(history, /系统自动提报|手动提报/)
})

test('到货查看与批次验收分开，已到齐的计划只能查阅采购记录', async t => {
  const vite = await createServer({
    server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { default: Dialog } = await vite.ssrLoadModule('/src/views/StockPlanDetail.vue')
  const actions = ['stockPlans.purchase', 'arrivals', 'arrivals.receive']
  const plan = { planNo: 'BH1', status: 'APPROVED', progress: 'PARTIAL', requestedQty: 5, approvedQty: 5, qualifiedQty: 2,
    shippedQty: 5, rejectedQty: 0, pendingQty: 3, remainingQty: 0, actions }
  const detail = {
    plan,
    items: [{ ...plan, id: '1', productName: '巧粉盒', categoryName: '配件' }],
    deliveries: [{ id: '2', deliveryNo: 'FH2', status: 'PARTIAL_RECEIVED', trackingNo: 'T2', shippedOn: '2026-12-15' }],
    deliveryItems: [{ deliveryId: '2', id: '3', planItemId: '1', shippedQty: 5, qualifiedQty: 2, rejectedQty: 0, pendingQty: 3 }],
    reviews: [], receipts: [], receiptItems: [],
  }
  const render = mode => renderToString(createSSRApp(Dialog, { detail, mode, arrivals: true }))
  const view = await render('view')
  assert.doesNotMatch(view, />到货验收</)
  assert.match(await render('arrival'), />到货验收</)
  Object.assign(plan, { progress: 'COMPLETED', pendingQty: 0, qualifiedQty: 5, actions: ['stockPlans.purchase', 'arrivals'] })
  Object.assign(detail.items[0], plan)
  Object.assign(detail.deliveryItems[0], { pendingQty: 0, qualifiedQty: 5 })
  detail.deliveries[0].status = 'RECEIVED'
  const complete = await render('view')
  assert.match(complete, /查看采购记录/)
  assert.doesNotMatch(complete, /采购分批发货|去采购|>分批验收<|>到货验收</)
  const source = await render('source')
  const linked = await render('linked')
  assert.match(linked, /1\. 批次 .*FH2.*未记录承运商.*T2/s)
  assert.doesNotMatch(linked, /aria-expanded="false"/)
  assert.match(source, /aria-haspopup="dialog"[^>]*>查看轨迹/)
  assert.doesNotMatch(source, /aria-expanded="false"/)
  assert.match(source, /来源备货计划.*发货批次.*FH2.*承运商.*物流单号.*T2.*返回库存详情/s)
  assert.doesNotMatch(source, /加急备货详情|查看采购记录|分批验收|到货验收|下载.*Excel|登记采购发货|整单批准|修改重提/)
})

test('选中已到齐的 A 仓，B 仓记录可查但不能由此登记采购发货或验收', async t => {
  const vite = await createServer({
    server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { default: Dialog } = await vite.ssrLoadModule('/src/views/StockPlanDetail.vue')
  const actions = ['stockPlans.purchase', 'arrivals', 'arrivals.ship', 'arrivals.receive']
  const plan = { planNo: 'BH2', status: 'APPROVED', progress: 'PARTIAL', requestedQty: 9, approvedQty: 9, qualifiedQty: 2,
    shippedQty: 5, rejectedQty: 0, pendingQty: 3, remainingQty: 4, actions }
  const detail = {
    plan, items: [
      { ...plan, id: '1', receivingWarehouseId: 'A', receivingWarehouseName: '甲仓', remainingQty: 0, pendingQty: 0 },
      { ...plan, id: '2', receivingWarehouseId: 'B', receivingWarehouseName: '乙仓' },
    ],
    deliveries: [{ id: '3', deliveryNo: 'FH3', status: 'SHIPPED', shippedOn: '2026-12-01' }],
    deliveryItems: [{ deliveryId: '3', id: '4', planItemId: '2', shippedQty: 3, qualifiedQty: 0, rejectedQty: 0, pendingQty: 3 }],
    reviews: [], receipts: [], receiptItems: [],
  }
  const render = (mode, warehouseId) => renderToString(createSSRApp(Dialog, { detail, mode, warehouseId, arrivals: mode === 'arrival' }))
  const inquiry = await render('arrival', 'A')
  assert.match(inquiry, /FH3.*乙仓/)
  assert.doesNotMatch(inquiry, />到货验收<|>采购发货</)
  assert.doesNotMatch(await render('purchase', 'A'), /登记采购发货|>分批验收</)
  assert.match(await render('arrival', 'B'), />到货验收</)
  assert.match(await render('purchase', 'B'), /登记采购发货/)
  assert.match(await render('arrival', ''), />到货验收</)
})

test('跨页验收按发货行 ID 提交，跳过零件数的行，隐藏行错误回到原始行号', () => {
  const rows = receiptRows(Array.from({ length: 21 }, (_, i) => ({
    id: 'D' + i, pendingQty: 3, item: { actions: ['arrivals.receive'] },
  })))
  rows[0].qualifiedQty = 0
  rows[20].rejectedQty = 1
  const locations = []
  const locator = { reveal: index => locations.push(index) }
  const submit = () => checkRows(locator, () => receiptLines(rows, '破损'))
  assert.throws(submit, /第 21 行.*不能超过/)
  assert.deepEqual(locations, [20])
  rows[20].qualifiedQty = 2
  const lines = submit()
  assert.equal(lines.length, 20)
  assert.deepEqual(lines.at(-1), { deliveryItemId: 'D20', qualifiedQty: 2, rejectedQty: 1 })
})
