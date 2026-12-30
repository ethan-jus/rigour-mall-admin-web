import test from 'node:test'
import assert from 'node:assert/strict'
import { ref, shallowRef } from 'vue'
import { actionableLines, handledStages, lineProgress, matchesSaleStage, options, pendingStages, saleDetail, submitSale, uploadPhoto } from '../src/api/afterSale.ts'
import { orderSaleActions, permittedOperations } from '../src/views/orderAfterSales.ts'
import { useWarehouseList } from '../src/views/warehouseList.ts'

const target = { orderNo: 'O1', warehouseId: '13', afterSaleNo: 'A1', itemId: '9007199254740993', action: 'WAREHOUSE_CHECK' }
const goods = { productName: '同名商品', spec: '标准', type: 'EXCHANGE', status: 'INSPECTING' }

test('核收不能替代入库凭据，签收和补发记录仅匹配相应明细，旧单不推断结果', () => {
  const line = { itemId: '1', progress: 'DONE' }
  const detail = { type: 'EXCHANGE', history: [{ stage: 'EXCHANGE_RECEIPT', itemId: '2' }] }
  assert.deepEqual(lineProgress(line, detail), [])
  assert.deepEqual(lineProgress({ ...line, stockReceived: false }, detail), ['入库凭据待核实'])
  const received = { ...line, stockReceived: true }
  detail.history.push({ stage: 'EXCHANGE_SHIP', itemId: '1' })
  assert.deepEqual(lineProgress(received, detail), ['已入库', '已补发'])
  detail.history.push({ stage: 'EXCHANGE_RECEIPT', itemId: '1' })
  assert.deepEqual(lineProgress(received, detail), ['已入库', '已补发', '已签收'])
})

test('只在当前明细和服务端允许的阶段展示办理入口', () => {
  const items = ['9007199254740992', target.itemId].map(itemId => ({ itemId, allowedActions: ['WAREHOUSE_CHECK'] }))
  assert.deepEqual(actionableLines(target, { items }), [items[1]])
  assert.deepEqual(actionableLines(target, { items: [{ itemId: target.itemId }] }), [])
  assert.deepEqual(actionableLines({ ...target, action: 'EXCHANGE_SHIP' }, { items }), [])
})

test('仓库筛选按申请时间、原商品及进度，刷新回退到有效页，在库页不带售后条件', () => {
  const rows = Array.from({ length: 9 }, (_, i) => ({
    no: 'A' + i, status: 'AFTERSALE', orderNo: 'O1', occurredAt: '2026-12-17T17:00:00Z',
    afterSale: { ...goods, progress: 'DIFFERENCE' },
  }))
  const invoice = { status: 'INVOICE', no: 'F1', occurredAt: rows[0].occurredAt }
  const lot = { id: 'lot', skuId: 'other', remainingQty: 2, receivedAt: rows[0].occurredAt }
  const data = shallowRef({ lots: [lot], transfers: [], skus: [{ id: 'other', productName: '标准' }], activities: [...rows, invoice] })
  const { tab, page, size, count, total, clampPage, filters, switchView } = useWarehouseList(data, ref('W'))
  switchView('库存明细')
  filters.keyword = '标准'
  tab.value = '待售后'
  size.value = 8
  page.value = 2
  Object.assign(filters, { keyword: '标准', saleType: 'EXCHANGE', saleStatus: 'DIFFERENCE', from: '2026-12-18' })
  assert.equal(page.value, 1)
  assert.equal(count('待售后'), 9)
  assert.equal(count('在库'), 1)
  assert.equal(count('全部'), 10)
  assert.equal(filters.saleStatus, 'DIFFERENCE')
  page.value = 2
  tab.value = '在库'
  assert.equal(filters.saleType, '')
  assert.equal(count('待售后'), 9)
  tab.value = '待售后'
  assert.equal(size.value, 8)
  assert.equal(page.value, 2)
  assert.equal(filters.saleType, 'EXCHANGE')
  data.value = { ...data.value, activities: [...rows.slice(1), invoice] }
  clampPage()
  assert.equal(total.value, 8)
  assert.equal(page.value, 1)
  filters.saleStatus = 'RESEND'
  assert.equal(total.value, 0)
  filters.keyword = ''
  tab.value = '在库'
  assert.equal(total.value, 1)
  assert.equal(filters.saleStatus, '')
  assert.equal(count('待售后'), 0)
  tab.value = '待售后'
  assert.equal(filters.saleStatus, 'RESEND')
  assert.equal(total.value, 0)
  filters.saleStatus = 'DIFFERENCE'
  assert.equal(count('待售后'), 8)
  assert.equal(total.value, 8)
})

test('按配送行匹配可申请商品，拒绝返回错单，重试沿用键且保留仓库范围', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init })
    if (url.includes('/options')) return Response.json({ orderNo: 'O1', items: [
      { shipmentItemId: 'x', available: 3 }, { shipmentItemId: 'y', available: 1 },
    ] })
    if (url.includes('/photos')) return Response.json({ fileId: '100' })
    if (init.method !== 'POST') return Response.json({ orderNo: 'O2', afterSaleNo: 'A1' })
    return Response.json({ afterSaleNo: 'A1' })
  })
  assert.equal((await options({ ...target, shipmentItemId: 'y' })).goods[0].available, 1)
  await assert.rejects(saleDetail(target), /单据关联/)
  await uploadPhoto(target, new File(['demo'], 'qa.jpg'), target.itemId)
  assert.match(calls[2].url, /photos[?]warehouseId=13&stage=WAREHOUSE_CHECK&no=A1&itemId=9007199254740993/)
  for (let i = 0; i < 2; i++) await submitSale(target, '{}', 'test-key')
  for (const call of calls.slice(-2)) {
    assert.equal(call.url, '/api/admin/v1/orders/O1/after-sales/A1/checks?warehouseId=13')
    assert.equal(call.init.headers.get('Idempotency-Key'), 'test-key')
  }
})

test('缺少关联或授权的售后摘要仍可筛选，发票不会误计入', () => {
  const data = shallowRef({
    lots: [], skus: [], activities: [
      { no: 'old', status: 'AFTERSALE' }, { no: 'invoice', status: 'INVOICE' },
      { no: 'current', status: 'AFTERSALE', afterSale: { ...goods, progress: 'WAITING' } },
    ],
  })
  const { tab, filters, stock } = useWarehouseList(data, ref('W'))
  tab.value = '待售后'
  filters.saleStatus = 'UNKNOWN'
  assert.deepEqual(stock.value.map(r => r.activity.no), ['old'])
})

test('按本仓明细区分缺货、待换货签收、已办理及整单结案，已结案不能被 DONE 遮盖', () => {
  const activities = ['WAIT_STOCK', 'RESEND', 'SENT', 'DONE', 'COMPLETED'].map((stage, index) => ({
    status: index < 2 ? 'AFTERSALE' : 'RETURNED', no: stage, lineId: String(index),
    afterSale: { ...goods, status: stage === 'COMPLETED' ? 'COMPLETED' : 'INSPECTING',
      progress: stage === 'COMPLETED' ? 'DONE' : stage },
  }))
  const data = shallowRef({ lots: [], skus: [], transfers: [], activities })
  const { tab, filters, stock, count } = useWarehouseList(data, ref('W'))
  assert.equal(count('待售后'), 2)
  assert.equal(count('已售后'), 3)
  for (const { no, status } of activities) {
    tab.value = status === 'AFTERSALE' ? '待售后' : '已售后'
    assert((status === 'AFTERSALE' ? pendingStages : handledStages).includes(no))
    filters.saleStatus = no
    assert.equal(count(tab.value), 1)
    assert.deepEqual(stock.value.map(r => r.activity.no), [no])
  }
  assert(!pendingStages.includes('SENT'))
  assert(!handledStages.includes('REJECTED'))
})

test('仓库可重新预占，销售登记签收、清算和结案要求全局授权与服务端逐单许可', () => {
  const all = ['orders', 'orders.afterSale', 'orders.afterSaleClose']
  const scope = ['warehouseDetail', 'warehouseDetail.afterSale', 'warehouseDetail.afterSaleShip']
  const can = key => all.includes(key)
  const inScope = key => scope.includes(key)
  assert.deepEqual(permittedOperations(() => false, inScope, true), ['DETAIL', 'RESERVE', 'EXCHANGE_SHIP'])
  assert.deepEqual(permittedOperations(can, () => false, true), [])
  const rows = [
    { afterSaleNo: 'A1', allowedActions: ['DETAIL', 'RESERVE', 'EXCHANGE_RECEIPT'] },
    { afterSaleNo: 'A2', allowedActions: ['SETTLE'] },
    { afterSaleNo: 'A3', allowedActions: ['CLOSE'] },
  ]
  assert.deepEqual(Object.fromEntries(orderSaleActions(rows, can, () => false)), {
    A1: ['DETAIL', 'EXCHANGE_RECEIPT'], A2: ['SETTLE'], A3: ['CLOSE'],
  })
  all.pop()
  assert.deepEqual(Object.fromEntries(orderSaleActions(rows, can, inScope)), {
    A1: ['DETAIL', 'RESERVE'], A2: [], A3: [],
  })
})

test('售后可单筛差异和本仓已办但整单未结，不以仓库进度推断清算结果', () => {
  assert.ok(pendingStages.includes('DIFFERENCE'))
  assert.ok(handledStages.includes('OPEN_CASE'))
  assert.equal(matchesSaleStage('DIFFERENCE', { progress: 'DIFFERENCE', status: 'INSPECTING' }), true)
  for (const progress of ['DONE', 'SENT']) {
    assert.equal(matchesSaleStage('OPEN_CASE', { progress, status: 'INSPECTING' }), true)
    for (const status of ['COMPLETED', 'CANCELLED', 'REJECTED', 'UNKNOWN']) {
      assert.equal(matchesSaleStage('OPEN_CASE', { progress, status }), false)
    }
  }
  assert.equal(matchesSaleStage('OPEN_CASE', null), false)
  assert.equal(matchesSaleStage('UNKNOWN', null), true)
})
