import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError, setAccessToken } from '../src/api/http.ts'
import {
  deleteDraft, exportPlan, exportPlans, getPlan, getPlanSummary, listPlans, receiveDelivery, reviewPlan, savePlan, shipPlan,
} from '../src/api/stockPlans.ts'
import { newRequestKey } from '../src/api/supply.ts'
import {
  arrivalLabel, batchDetails, boxSummary, checkShipment, completion, detailView, orderSource, pieces, purchaseRows, receiptLines, receiptRows,
  saveIfCurrent, shipmentOptions, shortageLabel, timestamp,
} from '../src/views/stockPlan.ts'

test('备货和到货按订单号查询，加急来源保留类型和长整型行号，普通月度计划没有订单来源', async t => {
  const reference = { sourceOrderNo: 'DD001', sourceItemKind: 'SALE', sourceLineId: '9007199254740993' }
  assert.equal(orderSource({ planMonth: '2026-12' }), '')
  assert.equal(orderSource(reference), 'DD001 · 实购行 9007199254740993')
  assert.equal(shortageLabel({ sourceShortageQty: null }), '')
  assert.equal(shortageLabel({ ...reference, approvedQty: 40, qualifiedQty: 10, sourceShortageQty: 9 }), '订单行还缺 9 件')
  assert.equal(shortageLabel({ ...reference, approvedQty: 40, qualifiedQty: 10, sourceShortageQty: 0 }), '订单行已补齐')
  t.mock.method(globalThis, 'fetch', async url => {
    assert.match(url, /^\/api\/admin\/v1\/(stock-plans|arrivals)\?keyword=DD001$/)
    return Response.json({ items: [{ ...reference, sourceItemKind: 'GIFT' }] })
  })
  for (const view of ['stock-plans', 'arrivals']) {
    const result = await listPlans(view, { keyword: 'DD001' })
    assert.equal(orderSource(result.items[0]), 'DD001 · 赠品行 9007199254740993')
  }
})

test('按申请箱规换算，按件不再乘箱规，拒绝小数和超出数据库范围的数量', () => {
  const box = { unitMode: 'BOX', inputQty: 2, packQty: 12 }
  assert.equal(pieces(box), 24)
  assert.equal(pieces({ ...box, unitMode: 'PIECE' }), 2)
  assert.equal(pieces({ ...box, packQty: 0 }), null)
  for (const inputQty of ['', 0, -1, 1.5, 178956971])
    assert.equal(pieces({ ...box, inputQty }), null)
  assert.equal(pieces({ ...box, inputQty: 178956970 }), 2147483640)
  assert.equal(timestamp('2026-12-01T16:01:02Z'), '2026-12-02 00:01:02')
})

test('分批验收仅提交本次办理的行，拒收需说明，完成率以合格件数为准', () => {
  const first = { deliveryItemId: 'd1', pendingQty: 60, qualifiedQty: 55, rejectedQty: 5 }
  const skipped = { deliveryItemId: 'd2', pendingQty: 40, qualifiedQty: 0, rejectedQty: 0 }
  assert.deepEqual(receiptLines([first, skipped], '破损'), [
    { deliveryItemId: 'd1', qualifiedQty: 55, rejectedQty: 5 },
  ])
  assert.throws(() => receiptLines([first], '  '), /拒收原因/)
  assert.throws(() => receiptLines([skipped], ''), /至少/)
  for (const qty of [56, 1.5, -1, ''])
    assert.throws(() => receiptLines([{ ...first, qualifiedQty: qty }], '破损'))
  assert.equal(completion(10, 10 + 90), 10)
  assert.equal(completion(55 + 40, 100), 95)
  assert.equal(completion(9999, 10000), 99.9)
  assert.equal(completion(100, 100), 100)
  assert.equal(completion(0, 0), undefined)
})

test('箱规显示区分整箱、零件与单件商品，计划和到货跨页操作重新读取各自授权明细', () => {
  assert.equal(boxSummary(36, 12), '3 箱 · 1箱=12件')
  assert.equal(boxSummary(14, 12), '1 箱 + 2 件 · 1箱=12件')
  assert.equal(boxSummary(7, 12), '0 箱 + 7 件 · 1箱=12件')
  assert.equal(boxSummary(18, 1), '')
  assert.equal(boxSummary('', 12), '')
  assert.equal(detailView('purchase', 'arrivals'), 'stock-plans')
  assert.equal(detailView('arrival', 'stock-plans'), 'arrivals')
  assert.equal(detailView('items', 'arrivals'), 'arrivals')
  assert.equal(detailView('view', 'stock-plans'), 'stock-plans')
})

test('兼任审批和采购时，采购弹窗仅展示有采购授权的收货仓及对应批次和数量', () => {
  const first = { id: 'm1', actions: ['stockPlans.purchase'], approvedQty: 12, requestedQty: 12, qualifiedQty: 8 }
  const second = { ...first, id: 'm2', actions: ['arrivals.receive'] }
  const scope = purchaseRows({
    items: [first, second],
    deliveryItems: [{ deliveryId: 'd1', planItemId: 'm1' }, { deliveryId: 'd2', planItemId: 'm2' }],
    deliveries: [{ id: 'd1' }, { id: 'd2' }],
  })
  assert.deepEqual(scope, { items: [first], deliveries: [{ id: 'd1' }], approvedQty: 12, requestedQty: 12, qualifiedQty: 8 })
})

test('按批显示验收历史，默认只填有权限的待验数量，其他批次和已验完的明细不参与提交', () => {
  const items = [{ id: 's1', actions: ['arrivals.receive'] }, { id: 's2', actions: [] }]
  const detail = {
    items,
    deliveryItems: [
      { id: '1', deliveryId: 'a', planItemId: 's1', pendingQty: 8 },
      { id: '2', deliveryId: 'a', planItemId: 's2', pendingQty: 3 },
      { id: '3', deliveryId: 'a', planItemId: 's1', pendingQty: 0 },
      { id: '4', deliveryId: 'b', planItemId: 's1', pendingQty: 2 },
    ],
    receipts: [{ id: 'x', deliveryId: 'a' }, { id: 'y', deliveryId: 'b' }],
    receiptItems: [{ receiptId: 'x', deliveryItemId: '1' }, { receiptId: 'y', deliveryItemId: '4' }],
  }
  const { lines, history } = batchDetails(detail, { id: 'a' })
  assert.equal(lines.length, 3)
  assert.equal(history.length, 1)
  assert.equal(history[0].items.length, 1)
  assert.equal(history[0].items[0].item.id, 's1')
  assert.deepEqual(receiptLines(receiptRows(lines), ''), [{ deliveryItemId: '1', qualifiedQty: 8, rejectedQty: 0 }])
})

test('普通 HTTP 环境缺少 randomUUID 时仍生成独立的合法请求键', t => {
  t.mock.method(globalThis.crypto, 'randomUUID', () => undefined)
  const first = newRequestKey()
  assert.match(first, /^[a-f0-9]{32}$/)
  assert.notEqual(first, newRequestKey())
})

const plan = { id: '9007199254740999', version: 7 }
const key = 'a661b69a-41c0-4a99-a64c-9b15379067a2'

test('列表保留数据范围对应入口，空筛选条件省略，越权访问详情返回错误', async t => {
  const urls = []
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url)
    return url.includes('?') ? Response.json({ items: [] }) : new Response(null, { status: 404 })
  })
  await listPlans('stock-plans', { planMonth: '2026-12', status: '', keyword: 'A & B', page: 2 })
  await getPlanSummary('arrivals', { warehouseId: '137', progress: 'PARTIAL' })
  await assert.rejects(getPlan('arrivals', plan.id), e => e instanceof ApiError && e.status === 404)
  assert.deepEqual(urls, [
    '/api/admin/v1/stock-plans?planMonth=2026-12&keyword=A+%26+B&page=2',
    '/api/admin/v1/arrivals/summary?warehouseId=137&progress=PARTIAL',
    '/api/admin/v1/arrivals/9007199254740999',
  ])
})

test('导出列表使用当前筛选，待审批与采购下载分开请求，导出拒绝时不触发文件保存', async t => {
  const urls = []
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url)
    return new Response(null, { status: 403 })
  })
  const denied = e => e instanceof ApiError && e.status === 403
  const reviewing = { ...plan, status: 'PENDING_REVIEW' }
  const purchasing = { ...plan, status: 'APPROVED' }
  await assert.rejects(exportPlans('stock-plans', { planMonth: '2026-12', keyword: 'A & B', status: '' }), denied)
  await assert.rejects(exportPlans('arrivals', { warehouseId: '137', progress: 'PARTIAL' }), denied)
  await assert.rejects(exportPlan(reviewing), denied)
  await assert.rejects(exportPlan(reviewing, { categoryName: 'A & B' }), denied)
  await assert.rejects(exportPlan(purchasing), denied)
  await assert.rejects(exportPlan(purchasing, { itemId: '58' }), denied)
  assert.deepEqual(urls, [
    '/api/admin/v1/stock-plans/export?planMonth=2026-12&keyword=A+%26+B',
    '/api/admin/v1/arrivals/export?warehouseId=137&progress=PARTIAL',
    '/api/admin/v1/stock-plans/9007199254740999/review-export',
    '/api/admin/v1/stock-plans/9007199254740999/review-export?categoryName=A+%26+B',
    '/api/admin/v1/stock-plans/9007199254740999/export?format=xlsx',
    '/api/admin/v1/stock-plans/9007199254740999/export?itemId=58&format=xlsx',
  ])
})

test('备货写入携带授权令牌，编辑、删除及审批使用最新版本；重复审批冲突被传回页面', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init })
    return url.endsWith('/reviews') ? Response.json({ detail: '本版已审批' }, { status: 409 }) : new Response(null, { status: 204 })
  })
  setAccessToken('test-access')
  t.after(() => setAccessToken(null))
  const draft = {
    planMonth: '2026-12', warehouseId: '137', deliveryAddress: '本单指定收货地', remark: '', submit: false,
    items: [{ skuId: '202', unitMode: 'BOX', inputQty: 2, packQty: 12, expectedOn: '2026-12-31', receivingWarehouseId: '138' }],
  }
  await savePlan(draft, key)
  await savePlan({ ...draft, submit: true }, key, plan)
  await deleteDraft(plan)
  await assert.rejects(reviewPlan(plan, key, 'REJECTED', '请核对'), e => e.status === 409 && e.message === '本版已审批')
  assert.ok(calls.every(c => c.init.headers.get('Authorization') === 'Bearer test-access'))
  assert.deepEqual(calls.map(c => c.init.method), ['POST', 'PUT', 'DELETE', 'POST'])
  assert.deepEqual(JSON.parse(calls[0].init.body), { ...draft, requestKey: key })
  assert.deepEqual(JSON.parse(calls[1].init.body), { ...draft, submit: true, version: 7 })
  assert.equal(calls[2].url, '/api/admin/v1/stock-plans/9007199254740999?version=7')
  assert.deepEqual(JSON.parse(calls[3].init.body), { requestKey: key, decision: 'REJECTED', comment: '请核对', version: 7 })
})

test('写入时遇到版本冲突或授权变化会退出旧记录，校验和网络错误保留表单重试', async () => {
  const messages = []
  const invalid = message => messages.push(message)
  for (const status of [403, 404, 409])
    assert.equal(await saveIfCurrent(Promise.reject(new ApiError(status, '重新加载')), invalid), false)
  for (const error of [new ApiError(400), new Error('网络中断')])
    await assert.rejects(saveIfCurrent(Promise.reject(error), invalid), e => e === error)
  assert.equal(await saveIfCurrent(Promise.resolve(new Response()), invalid), true)
  assert.deepEqual(messages, ['重新加载', '重新加载', '重新加载'])
})

test('同批只可加选获授权的同仓同品类可发明细，每行按自己的余量校验', async t => {
  const primary = { id: '10', skuCode: 'A', categoryName: '甲类', receivingWarehouseId: '7',
    remainingQty: 20, actions: ['arrivals.ship'] }
  const other = { ...primary, id: '11', skuCode: 'B', remainingQty: 3 }
  const choices = shipmentOptions(primary, [
    primary, other, { ...other, id: '12', receivingWarehouseId: '8' },
    { ...other, id: '13', categoryName: '乙类' }, { ...other, id: '14', remainingQty: 0 },
    { ...other, id: '15', actions: ['stockPlans.export'] },
  ])
  assert.deepEqual(choices, [{ item: other, selected: false, shippedQty: 3 }])
  assert.doesNotThrow(() => checkShipment(primary, 4))
  assert.doesNotThrow(() => checkShipment(other, 3))
  for (const qty of [0, -1, 1.5, 4, '']) assert.throws(() => checkShipment(other, qty), /B/)
  let request
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    request = JSON.parse(init.body)
    return Response.json({ id: '42' }, { status: 201 })
  })
  const extra = [{ planItemId: other.id, shippedQty: 2 }]
  await shipPlan(plan, key, { trackingNo: 'T02' }, primary.id, 4, extra)
  assert.deepEqual(request.items, [{ planItemId: '10', shippedQty: 4 }, { planItemId: '11', shippedQty: 2 }])
})

test('登记发货无需采购渠道和价格，验收按批次使用稳定的重试标识', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) })
    if (calls.length === 2) throw new Error('网络中断')
    return Response.json({ id: '1' }, { status: 201 })
  })
  const shipment = { carrierName: '测试物流', trackingNo: 'T1', shippedOn: '2026-12-11', photoKeys: [], remark: '' }
  await shipPlan(plan, 'shipment-key', shipment, '23', 60)
  assert.deepEqual(calls[0], {
    url: '/api/admin/v1/stock-plans/9007199254740999/deliveries',
    body: { ...shipment, requestKey: 'shipment-key', version: 7, items: [{ planItemId: '23', shippedQty: 60 }] },
  })
  const items = [{ deliveryItemId: '307', qualifiedQty: 55, rejectedQty: 5 }]
  const receive = () => receiveDelivery(plan, key, '12', items, '破损')
  await assert.rejects(receive(), /网络中断/)
  await receive()
  assert.deepEqual(calls[1], calls[2])
  assert.deepEqual(calls[2], {
    url: '/api/admin/v1/arrivals/9007199254740999/deliveries/12/receipts',
    body: { items, remark: '破损', requestKey: key, version: 7 },
  })
})

test('加急原单已补齐且无在途及可发时提示无需再发，保留采购进度与其他状态', () => {
  const plan = { status: 'APPROVED', progress: 'WAITING', sourceOrderNo: 'DD1', sourceCancelled: false,
    sourceShortageQty: 0, pendingQty: 0, remainingQty: 0, qualifiedQty: 0 }
  assert.equal(arrivalLabel(plan), '原单已补齐，无需再发')
  assert.equal(plan.progress, 'WAITING')
  for (const changes of [{ sourceOrderNo: null }, { sourceCancelled: true }, { sourceShortageQty: null },
    { sourceShortageQty: 1 }, { pendingQty: 1 }, { remainingQty: 2 }, { pendingQty: undefined }]) {
    assert.equal(arrivalLabel({ ...plan, ...changes }), '待发货')
  }
  assert.equal(arrivalLabel({ ...plan, progress: 'PARTIAL' }), '部分到货')
  assert.equal(arrivalLabel({ ...plan, progress: 'COMPLETED' }), '已到齐')
})
