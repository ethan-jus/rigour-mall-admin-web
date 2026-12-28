import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError, setAccessToken } from '../src/api/http.ts'
import { productImageUrl } from '../src/api/supply.ts'
import {
  coverageText, deleteWarehouse, listWarehouses, locationText, saveWarehouse, toggleCoverage, warehouseByUnit,
} from '../src/api/warehouses.ts'
import {
  activityLabel, adjustLot, applicable, downloadReceiptTemplate, duplicateReceiptRows, exportChecklist, exportPending, getInventory, getLotSource, inventoryRows,
  currentPrice, inventoryTotals, receiptSummary, listFulfillmentTasks, needsVerification, pendingLines, pendingTaskCount, pendingTotal,
  previewReceipt, printableChecklist, quantityLabel, receiptLines, receiptQty, receiveStock, sendTransfer, shipTask, signTransfer,
  sourceNames, taskTarget, visibleStock,
} from '../src/api/inventory.ts'

const base = '/api/admin/v1/supply/warehouses'
const warehouseId = '9007199254740993'
const unitId = '25'

test('有效签收明细显示实签件数，兼容旧接口并避免累加未完成的订单任务与售后', () => {
  const record = { status: 'UNVERIFIED', no: 'PS1', lineId: '11', orderNo: 'DD1', qty: 5, signedQty: 3, applicableQty: 2 }
  const activities = [record, { ...record, status: 'SHIPPED', lineId: '12', itemKind: 'GIFT' },
    { status: 'PENDING', signedQty: 8 }, { status: 'RETURNED', qty: 1 }]
  const data = { lots: [], balances: [{ availableQty: 1, reservedQty: 2 }], activities }
  assert.deepEqual(inventoryTotals(data), { stored: 3, sold: 6, returned: 1, total: 13 })
  assert.deepEqual(inventoryRows(data).map(r => r.status), ['已签收', '已签收', '待出库', '已售后'])
  assert.equal(visibleStock(inventoryRows(data), 'SHIPPED').length, 0)
  assert.equal(activityLabel(record), '已签收')
  assert.equal(needsVerification(record), false)
  assert.equal(applicable(record), true)
  assert.deepEqual(taskTarget(record), { shipmentNo: 'PS1' })
  for (const patch of [{ signedQty: null }, { signedQty: 0 }, { signedQty: 6 }, { no: '' },
    { lineId: null }, { orderNo: '' }, { applicableQty: 0 }, { applicableQty: 4 }]) {
    assert.equal(applicable({ ...record, ...patch }), false)
  }
  assert.equal(sourceNames.AFTERSALE_IN, '售后入库')
  assert.equal(sourceNames.EXCHANGE_RESERVE, '换货预占')
  assert.equal(sourceNames.EXCHANGE_DEDUCT, '换货出库')
})

test('换货预占按当前仓的规格和售后行合并批次，出库后不再占用，旧待补发行不推断预占', () => {
  const activities = ['1', '2', '3'].map(lineId => ({
    status: 'AFTERSALE', no: 'SH-1', lineId, skuId: '1', afterSale: { type: 'EXCHANGE', progress: 'RESEND' },
  }))
  const reservation = { bizType: 'EXCHANGE_RESERVE', bizNo: 'SH-1-1', skuId: '1', deltaReserved: 3 }
  const data = { lots: [], activities, ledger: [
    reservation, { ...reservation, deltaReserved: 2 }, { ...reservation, skuId: '2' },
    { ...reservation, bizNo: 'SH-1-2' }, { ...reservation, bizType: 'EXCHANGE_DEDUCT', bizNo: 'SH-1-2', deltaReserved: -3 },
  ] }
  const rows = inventoryRows(data)
  assert.equal(rows[0].exchangeReserved, 5)
  assert.deepEqual(visibleStock(rows, 'reserved').map(row => row.activity.lineId), ['1'])
  assert.deepEqual(visibleStock(rows, 'shortage'), [])
})

test('库存明细保留同任务同规格的实购和赠品，需求和累计实发不叠加进库存', () => {
  const pending = { status: 'PENDING', no: 'CK1', orderNo: 'DD1', skuId: '1', qty: null }
  const data = {
    balances: [{ availableQty: 2, reservedQty: 3 }],
    lots: [{ id: 'L1', skuId: '1', remainingQty: 2 }],
    activities: [
      { ...pending, lineId: '9007199254740993', itemKind: 'SALE',
        taskLine: { quantity: 6, reservedQty: 2, shortageQty: 3, shippedQty: 1 } },
      { ...pending, lineId: '9007199254740994', itemKind: 'GIFT',
        taskLine: { quantity: 1, reservedQty: 1, shortageQty: 0, shippedQty: 0 } },
      { status: 'SHIPPED', no: 'PS1', skuId: '1', qty: 1 },
      { status: 'PENDING', no: 'CK2', skuId: null, qty: null },
      { status: 'INVOICE', no: 'FP1', skuId: null, qty: null },
    ],
  }
  const rows = inventoryRows(data)
  assert.deepEqual(rows.map(r => r.qty), [2, 6, 1, 1, null])
  assert.equal(pendingTaskCount(rows), 2)
  assert.deepEqual(rows.slice(1).map(r => quantityLabel(r.activity)), ['需求', '需求', '实发', '需求'])
  assert.deepEqual(rows.slice(1, 3).map(r => r.activity.itemKind), ['SALE', 'GIFT'])
  assert.deepEqual(inventoryTotals(data), { stored: 5, sold: 0, returned: 0, total: 6 })
})

test('当前标价带售卖单位，历史缺失值不按零或按件推断', () => {
  assert.equal(currentPrice({ salePrice: 60, saleUnitMode: 'CASE', saleUnitQty: 6, packQty: 12 }), '¥60/箱（6 件）')
  assert.equal(currentPrice({ salePrice: 0, saleUnitMode: 'SINGLE' }), '¥0/件')
  assert.equal(currentPrice({ salePrice: 60 }), '¥60')
  assert.equal(currentPrice({ salePrice: null }), '—')
  assert.equal(quantityLabel({ status: 'AFTERSALE' }), '申请数量')
  assert.equal(quantityLabel({ status: 'RETURNED' }), '已回仓')
  const data = { balances: [], activities: [{ status: 'SIGNED', qty: null }, { status: 'RETURNED', qty: null }] }
  assert.deepEqual(inventoryTotals(data), { stored: 0, sold: undefined, returned: undefined, total: undefined })
})

test('出库任务按业务仓查询，同号实购与赠品按行保留，预占和出库不重复计入商品总数', async t => {
  const lines = [
    { itemKind: 'SALE', lineId: '9007199254740995', quantity: 100, reservedQty: 60, shortageQty: 40, urgentPlanNo: 'JJ1' },
    { itemKind: 'GIFT', lineId: '9007199254740995', quantity: 1, reservedQty: 1, shortageQty: 0 },
  ]
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.headers.get('Authorization'), 'Bearer warehouse-test')
    assert.equal(url, base + '/' + warehouseId + '/fulfillment-tasks?page=2&size=20&keyword=DD%261')
    return Response.json({ items: [{ taskNo: 'T1', stage: 'WAITING_STOCK', lines }], total: 21, page: 2, size: 20 })
  })
  setAccessToken('warehouse-test')
  t.after(() => setAccessToken(null))
  const result = await listFulfillmentTasks(warehouseId, 2, 'DD&1')
  assert.deepEqual(result.items[0].lines, lines)
  const reserved = { balances: [{ availableQty: 0, reservedQty: 61 }], activities: [{ status: 'PENDING', qty: 61 }] }
  assert.deepEqual(inventoryTotals(reserved), { stored: 61, sold: 0, returned: 0, total: 61 })
  const shipped = { balances: [{ availableQty: 0, reservedQty: 0 }], activities: [{ status: 'SHIPPED', qty: 101 }] }
  assert.deepEqual(inventoryTotals(shipped), { stored: 0, sold: 0, returned: 0, total: 101 })
})

test('同一订单分仓办理，甲仓缺赠品时乙仓已备齐可先发', async t => {
  const orderNo = 'DD100'
  const pending = { taskNo: 'T1', orderNo, version: 3, stage: 'WAITING_STOCK', canShip: false,
    lines: [{ itemKind: 'GIFT', lineId: '11', quantity: 1, reservedQty: 0, shortageQty: 1 }] }
  const ready = { taskNo: 'T2', orderNo, version: 7, stage: 'READY_TO_SHIP', canShip: true,
    lines: [{ itemKind: 'SALE', lineId: '11', quantity: 2, reservedQty: 2, shortageQty: 0 }] }
  const writes = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (init.method === 'POST') {
      writes.push([url, JSON.parse(init.body)])
      return Response.json({ shipmentNo: 'PS02' }, { status: 201 })
    }
    return Response.json({ items: [url.includes('/101/') ? pending : ready], total: 1, page: 1, size: 20 })
  })
  const a = await listFulfillmentTasks('101', 1, orderNo)
  const b = await listFulfillmentTasks('102', 1, orderNo)
  await assert.rejects(shipTask('101', a.items[0], 'k1', '快递', 'A'), /不可出库/)
  await shipTask('102', b.items[0], 'k2', '快递', 'B')
  assert.deepEqual(writes, [[base + '/102/fulfillment-tasks/T2/shipments',
    { requestKey: 'k2', version: 7, carrierName: '快递', trackingNo: 'B' }]])
})

test('客户出库仅提交当前任务的版本和物流，网络失败可原样重试，冲突不自动重发', async t => {
  const task = { taskNo: 'T/1', orderNo: 'DD1', stage: 'READY_TO_SHIP', canShip: true, version: 8, lines: [] }
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, base + '/' + warehouseId + '/fulfillment-tasks/T%2F1/shipments')
    assert.equal(init.method, 'POST')
    calls.push(JSON.parse(init.body))
    if (calls.length === 1) throw new TypeError('网络中断')
    if (calls.length === 2) return Response.json({ shipmentNo: 'PS1' }, { status: 201 })
    return Response.json({ code: 'VERSION_CONFLICT' }, { status: 409 })
  })
  const send = row => shipTask(warehouseId, row, 'k', ' 快递 ', ' 123 ')
  await assert.rejects(send({ ...task, canShip: false }), /不可出库/)
  await assert.rejects(send({ ...task, stage: 'SHIPPED' }), /不可出库/)
  await assert.rejects(send({ ...task, stage: 'WAITING_STOCK' }), /不可出库/)
  await assert.rejects(shipTask(warehouseId, task, 'k', ' ', '123'), /承运商/)
  await assert.rejects(shipTask(warehouseId, task, 'k', '快递', ' '), /运单号/)
  assert.equal(calls.length, 0)
  await assert.rejects(send(task), /网络中断/)
  assert.deepEqual(await send(task), { shipmentNo: 'PS1' })
  assert.deepEqual(calls[0], { version: 8, requestKey: 'k', carrierName: '快递', trackingNo: '123' })
  assert.deepEqual(calls[1], calls[0])
  await assert.rejects(send(task), e => e instanceof ApiError && e.status === 409 && e.code === 'VERSION_CONFLICT')
  assert.equal(calls.length, 3)
})

test('商品图只向商城申请预览地址，不用员工令牌请求 COS', async (t) => {
  const controller = new AbortController()
  const calls = []
  const url = 'https://media.example.test/catalog/listings/%E7%90%83.webp'
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    calls.push(path)
    assert.equal(init.headers.get('Authorization'), 'Bearer warehouse-test')
    assert.equal(init.signal, controller.signal)
    assert.equal(init.redirect, 'error')
    return Response.json({ url })
  })
  setAccessToken('warehouse-test')
  t.after(() => setAccessToken(null))
  assert.equal(await productImageUrl('catalog/listings/球.webp', controller.signal), url)
  assert.deepEqual(calls, ['/api/admin/v1/supply/product-image?key=catalog%2Flistings%2F%E7%90%83.webp'])
})

test('不可用的商品图和无效的预览地址不回退到对象键或本地路径', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}, { status: 404 }))
  const load = () => productImageUrl('catalog/listings/a.jpg', new AbortController().signal)
  await assert.rejects(load, e => e instanceof ApiError && e.status === 404)
  for (const url of [null, '/images/a.jpg', 'http://media.example.test/a.jpg', 'data:image/png;base64,AA==']) {
    fetch.mock.mockImplementationOnce(async () => Response.json({ url }))
    await assert.rejects(load, /商品图片不可用/)
  }
})

test('配送范围切换整省和多市时，其他省的覆盖保持独立', () => {
  const cities = [{ code: 'A1' }, { code: 'A2' }, { code: 'A3' }]
  const partial = toggleCoverage(['A', 'B1'], 'A', cities, 'A2')
  assert.deepEqual(partial, ['B1', 'A1', 'A3'])
  assert.deepEqual(toggleCoverage(partial, 'A', cities), ['B1', 'A'])
  assert.deepEqual(toggleCoverage(['A', 'B1'], 'A', cities), ['B1'])
  assert.deepEqual(toggleCoverage([], 'A', cities, 'A1'), ['A1'])
  const areas = new Map([['A', { level: 1, name: '甲省' }], ['A1', { level: 2, name: '甲市', parentCode: 'A' }]])
  assert.equal(coverageText({ coverageMode: 'ALL', coverageCodes: ['A1'] }, areas), '全国')
  assert.equal(coverageText({ coverageMode: 'CUSTOM', coverageCodes: ['A1'] }, areas), '甲省 / 甲市')
})

test('直辖市与省直辖县级行政区划保留三级编码，地址省略重复市名和中间分组', () => {
  const regions = new Map([
    ['110000', { level: 1, name: '北京市' }],
    ['110100', { level: 2, name: '北京市', parentCode: '110000' }],
    ['110105', { level: 3, name: '朝阳区', parentCode: '110100' }],
    ['410000', { level: 1, name: '河南省' }],
    ['410100', { level: 2, name: '郑州市', parentCode: '410000' }],
    ['410300', { level: 2, name: '洛阳市', parentCode: '410000' }],
    ['419000', { level: 2, name: '省直辖县级行政区划', parentCode: '410000' }],
    ['419001', { level: 3, name: '济源市', parentCode: '419000' }],
    ['440000', { level: 1, name: '广东省' }],
    ['441900', { level: 2, name: '东莞市', parentCode: '440000' }],
    ['441900121', { level: 3, name: '虎门镇', parentCode: '441900' }],
  ])
  const display = (provinceCode, cityCode, districtCode) => locationText({ provinceCode, cityCode, districtCode }, regions)
  assert.equal(coverageText({ coverageMode: 'CUSTOM', coverageCodes: ['410100', '110100', '410300'] }, regions),
    '河南省 / 郑州市、洛阳市；北京市')
  assert.equal(display('110000', '110100', '110105'), '北京市 / 朝阳区')
  assert.equal(display('410000', '419000', '419001'), '河南省 / 济源市')
  assert.equal(display('440000', '441900', '441900121'), '广东省 / 东莞市 / 虎门镇')
  assert.equal(coverageText({ coverageMode: 'CUSTOM', coverageCodes: ['110100'] }, regions), '北京市')
})

test('建仓可绑定单元，编辑改全国清空旧覆盖，旧版本冲突不重试', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method, JSON.parse(init.body)])
    return init.method === 'POST'
      ? Response.json({ id: warehouseId }, { status: 201 })
      : Response.json({ detail: '旧版本' }, { status: 409 })
  })
  const form = { coverageMode: 'CUSTOM', coverageCodes: ['A', 'B2'], areaM2: 0 }
  await saveWarehouse(form, undefined, unitId)
  await assert.rejects(
    saveWarehouse({ ...form, coverageMode: 'ALL' }, { id: warehouseId, version: 3 }),
    (e) => e instanceof ApiError && e.status === 409,
  )
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0], [base, 'POST', { ...form, leaseStart: null, leaseEnd: null, iamUnitId: unitId }])
  assert.deepEqual(calls[1], [base + '/' + warehouseId, 'PUT', {
    coverageMode: 'ALL', coverageCodes: [], areaM2: 0, leaseStart: null, leaseEnd: null, version: 3,
  }])
})

test('删除误建仓携带业务仓版本，有业务引用时保留后端提示且不自动重试', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method, init.body])
    return Response.json({ detail: '已有库存记录，请停用仓库' }, { status: 409 })
  })
  await assert.rejects(
    deleteWarehouse({ id: warehouseId, version: 2 }),
    (e) => e instanceof ApiError && e.status === 409 && e.message === '已有库存记录，请停用仓库',
  )
  assert.deepEqual(calls, [[base + '/' + warehouseId + '?version=2', 'DELETE', undefined]])
})

test('动态仓入口使用授权单元，库存使用真实业务仓 ID，受限访问返回 404', async (t) => {
  const paths = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    paths.push(url)
    assert.equal(init.headers.get('Authorization'), 'Bearer warehouse-test')
    if (url.endsWith('/inventory')) return Response.json({}, { status: 404 })
    return Response.json({ id: warehouseId, iamUnitId: unitId })
  })
  setAccessToken('warehouse-test')
  t.after(() => setAccessToken(null))
  const warehouse = await warehouseByUnit(unitId)
  await assert.rejects(getInventory(warehouse.id), (e) => e instanceof ApiError && e.status === 404)
  await listWarehouses({ keyword: 'A&B', cityCode: '', status: 'ENABLED', full: 'false' }, 2, 10)
  assert.deepEqual(paths, [
    base + '/by-unit/' + unitId,
    base + '/' + warehouseId + '/inventory',
    base + '?keyword=A%26B&status=ENABLED&full=false&page=2&size=10',
  ])
})

test('整仓与单据核货清单仅按业务仓发起 GET，导出权限不足时不触发签收', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method || 'GET'])
    return Response.json({ detail: '没有导出权限' }, { status: 403 })
  })
  const forbidden = (e) => e instanceof ApiError && e.status === 403
  await assert.rejects(exportPending(warehouseId), forbidden)
  await assert.rejects(exportChecklist(warehouseId, { id: '87', transferNo: 'DB-1' }), forbidden)
  assert.deepEqual(calls, [
    [base + '/' + warehouseId + '/checklist/export', 'GET'],
    [base + '/transfers/87/export?warehouseId=' + warehouseId, 'GET'],
  ])
})

test('入库模板与预览使用当前仓授权，拒绝无效文件，预览不提交入库', async (t) => {
  const calls = []
  const lines = [{ sku: { id: '1', skuCode: '00001', packQty: 8 }, inputUnit: 'BOX', inputQty: 4 }]
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method || 'GET', init.body?.get('file').name])
    return init.method ? Response.json(lines) : Response.json({}, { status: 403 })
  })
  await assert.rejects(downloadReceiptTemplate(warehouseId), (e) => e.status === 403)
  for (const file of [new File([], 'empty.csv'), new File(['123'], 'a.tsv'), new File([new Uint8Array(1048577)], 'b.xls')]) {
    await assert.rejects(previewReceipt(warehouseId, file), /文件/)
  }
  const names = ['a.xlsx', 'b.XLS', 'c.csv']
  for (const name of names) {
    const preview = await previewReceipt(warehouseId, new File(['00001'], name))
    assert.deepEqual(preview, lines)
    assert.equal(receiptQty(preview[0]), 32)
    assert.deepEqual(receiptLines(preview), [{ skuId: '1', packQty: 8, inputUnit: 'BOX', inputQty: 4 }])
  }
  const path = base + '/' + warehouseId + '/receipts/'
  assert.deepEqual(calls, [[path + 'template', 'GET', undefined], ...names.map((n) => [path + 'preview', 'POST', n])])
})

test('入库预览仅标记同一文件中相同 SKU、单位和数量的后续行，不改动原明细', () => {
  const first = { sku: { id: '1' }, inputUnit: 'PIECE', inputQty: 3 }
  const lines = [first, { ...first, inputQty: 4 }, { ...first, inputUnit: 'BOX' },
    { ...first, sku: { id: '2' } }, { ...first }, first]
  assert.deepEqual([...duplicateReceiptRows(lines)], [4, 5])
  lines[4].inputQty = 5
  assert.deepEqual([...duplicateReceiptRows(lines)], [5])
  assert.equal(lines.length, 6)
})

test('入库校验 500 行边界、件箱换算、异常数量与整单失败行号', () => {
  const row = { sku: { id: '1', packQty: 12 }, inputUnit: 'BOX', inputQty: 2 }
  assert.equal(receiptQty(row), 24)
  assert.equal(receiptQty({ ...row, inputUnit: 'PIECE' }), 2)
  for (const count of [0, 501]) assert.throws(() => receiptLines(Array(count).fill(row)), /500 行/)
  assert.equal(receiptLines(Array(500).fill(row)).length, 500)
  for (const inputQty of [0, -1, 0.5, 178956971, '', null, NaN]) {
    assert.throws(() => receiptLines([row, { ...row, inputQty }]), /第 2 行/)
  }
})

test('核货打印按仓或单据重新读取受控 CSV，保留逗号、换行和引号，转义商品与地址', async (t) => {
  const header = '"调拨单","转出仓","收货仓","地址","承运商","运单号","来源批次","规格编码","商品","规格","箱规","发出件数","待核"'
  const row = '"T-1","甲仓","乙仓","<地址>&","承运商","001234","002","009","<script>","甲,""号""\n乙","4","8","3"'
  let csv = '\uFEFF' + header + '\r\n' + row + '\r\n'
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method || 'GET'])
    return new Response(csv)
  })
  const html = await printableChecklist(warehouseId)
  assert.ok(html.includes('&lt;地址&gt;&amp;') && html.includes('&lt;script&gt;') && !html.includes('<script>'))
  assert.ok(html.includes('甲,"号"\n乙') && html.includes('001234') && html.includes('<b>3</b>'))
  assert.match(html, /本仓全部待入库/)
  assert.match(await printableChecklist(warehouseId, { id: '42' }), /当前单据/)
  assert.deepEqual(calls, [
    [base + '/' + warehouseId + '/checklist/export', 'GET'],
    [base + '/transfers/42/export?warehouseId=' + warehouseId, 'GET'],
  ])
  csv = header
  await assert.rejects(printableChecklist(warehouseId), /已无待收/)
  csv = header + '\n"缺字段"'
  await assert.rejects(printableChecklist(warehouseId), /格式有误/)
})

test('待入库逐行展示本仓未结清调拨，来源单据只读取指定仓与批次', async (t) => {
  const item = { id: 'A', shippedQty: 5, qualifiedQty: 2, rejectedQty: 1, shortQty: 1, damagedQty: 1 }
  const transfer = { toWarehouseId: warehouseId, items: [item, { ...item, id: 'B', shippedQty: 6 }, { ...item, id: 'C', shippedQty: 9 }] }
  const pending = pendingLines([transfer, { ...transfer, toWarehouseId: '2' }], warehouseId)
  assert.deepEqual(pending.map(({ item }) => item.id), ['B', 'C'])
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, base + '/' + warehouseId + '/lots/90%2F01/source')
    assert.equal(init.method ?? 'GET', 'GET')
    return Response.json({}, { status: 404 })
  })
  await assert.rejects(getLotSource(warehouseId, '90/01'), (e) => e.status === 404)
})

test('库存和业务状态分开显示，发票、售后及单据级记录不重复计入总件数', () => {
  const data = {
    balances: [{ availableQty: 12, reservedQty: 4, inTransitQty: 20 }],
    lots: [{ skuId: 's', remainingQty: 16 }, { skuId: 's', remainingQty: 0 }],
    activities: [
      { status: 'PENDING', qty: null }, { status: 'SHIPPED', qty: 2 }, { status: 'SIGNED', qty: 5 },
      { status: 'INVOICE', qty: null }, { status: 'AFTERSALE', qty: 3 }, { status: 'RETURNED', qty: 1 },
    ],
  }
  assert.deepEqual(inventoryTotals(data), { stored: 16, sold: undefined, returned: 1, total: 23 })
  assert.deepEqual(inventoryRows(data).map((r) => r.status),
    ['在库', '已出清', '待出库', '待签收', '待签收', '待售后', '已售后'])
})

test('缺少实签依据时只计一次发货量，兼容旧接口根据物流推断的签收', async (t) => {
  for (const status of ['UNVERIFIED', 'SIGNED']) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
      balances: [{ availableQty: 12, reservedQty: 4 }],
      lots: [],
      activities: [{ status, qty: 10 }, { status: 'SHIPPED', qty: 2 }, { status: 'RETURNED', qty: 1 }],
    }))
    const data = await getInventory(warehouseId)
    fetch.mock.restore()
    assert.deepEqual(inventoryTotals(data), { stored: 16, sold: undefined, returned: 1, total: 28 })
    const [row] = inventoryRows(data)
    assert.equal(row.status, '待签收')
    assert.equal(activityLabel(row.activity), '待核实')
    assert.equal(row.qty, 10)
    assert.equal(needsVerification(row.activity), true)
  }
  assert.deepEqual(inventoryTotals({ balances: [], activities: [{ status: 'SHIPPED', qty: 2 }] }),
    { stored: 0, sold: 0, returned: 0, total: 2 })
})

test('手工入库保留箱规，库存更正和调拨携带批次版本，重复请求保持同一请求号', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method, JSON.parse(init.body)])
    return new Response(null, { status: 204 })
  })
  const lot = { id: '9007199254740997', version: 8 }
  const inputs = [{ skuId: '200', inputUnit: 'BOX', inputQty: 2, packQty: 12 }]
  await receiveStock(warehouseId, 'receipt-id', inputs, '期初')
  await adjustLot(warehouseId, 'audit-id', lot, -1, '盘点')
  const order = {
    targetWarehouseId: '88', carrierName: '承运商', trackingNo: 'A-1', photoKeys: [],
    items: [{ lotId: lot.id, version: lot.version, qty: 5 }],
  }
  await sendTransfer(warehouseId, 'dispatch-id', order)
  await sendTransfer(warehouseId, 'dispatch-id', order)
  const path = base + '/' + warehouseId
  assert.deepEqual(calls[0], [path + '/receipts', 'POST', { requestKey: 'receipt-id', items: inputs, reason: '期初' }])
  assert.deepEqual(calls[1], [path + '/adjustments', 'POST', {
    requestKey: 'audit-id', lotId: lot.id, version: 8, deltaQty: -1, reason: '盘点',
  }])
  assert.deepEqual(calls[2], [path + '/transfers', 'POST', { requestKey: 'dispatch-id', ...order }])
  assert.deepEqual(calls[3], calls[2])
})

test('调拨验收只传本次办理行，未到部分继续待收，破损、拒收和短少分别校验', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, JSON.parse(init.body)])
    return new Response(null, { status: 204 })
  })
  const line = { id: '1', shippedQty: 10, qualifiedQty: 7, damagedQty: 1, rejectedQty: 0, shortQty: 0 }
  const order = { id: '55', version: 4, items: [line] }
  assert.equal(pendingTotal(order), 2)
  const empty = { itemId: '1', qualifiedQty: 0, damagedQty: 0, rejectedQty: 0, shortQty: 0, reason: '' }
  const sign = (changes) => signTransfer(order, 'sign-id', [{ ...empty, ...changes }], [])
  assert.throws(() => sign({}), /至少/)
  assert.throws(() => sign({ qualifiedQty: -1 }), /非负整数/)
  assert.throws(() => sign({ qualifiedQty: 2, rejectedQty: 1, reason: '损坏' }), /超过/)
  for (const field of ['damagedQty', 'rejectedQty', 'shortQty']) assert.throws(() => sign({ [field]: 1 }), /原因/)
  assert.equal(calls.length, 0)
  const short = { ...empty, shortQty: 2, reason: '已核实短少' }
  await signTransfer(order, 'short-id', [{ ...empty, itemId: '2' }, short], ['proof-id'])
  assert.deepEqual(calls[0], [base + '/transfers/55/receipts', {
    requestKey: 'short-id', version: 4, items: [short], photoKeys: ['proof-id'],
  }])
})

test('实签数量仅汇总有依据的件数，旧配送行单独按记录计数', () => {
  const activities = [
    { status: 'SIGNED', qty: 8, signedQty: 6 },
    { status: 'SIGNED', qty: 3 },
    { status: 'UNVERIFIED', qty: 2, signedQty: 3 },
    { status: 'SHIPPED', qty: 5 },
  ]
  assert.deepEqual(receiptSummary(activities), { verified: 6, unverified: 2 })
  assert.equal(inventoryTotals({ balances: [], activities }).sold, undefined)
})
