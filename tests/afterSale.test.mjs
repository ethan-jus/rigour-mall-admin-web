import test from 'node:test'
import assert from 'node:assert/strict'
import { ref, shallowRef } from 'vue'
import { actionableLines, options, saleDetail, submitSale, uploadPhoto } from '../src/api/afterSale.ts'
import { useWarehouseList } from '../src/views/warehouseList.ts'

const target = { orderNo: 'O1', warehouseId: '13', afterSaleNo: 'A1', itemId: '9007199254740993', action: 'WAREHOUSE_CHECK' }
const goods = { productName: '同名商品', spec: '标准', type: 'EXCHANGE', status: 'INSPECTING' }

test('只在当前明细和服务端允许的阶段展示办理入口', () => {
  const items = ['9007199254740992', target.itemId].map(itemId => ({ itemId, allowedActions: ['WAREHOUSE_CHECK'] }))
  assert.deepEqual(actionableLines(target, { items }), [items[1]])
  assert.deepEqual(actionableLines(target, { items: [{ itemId: target.itemId }] }), [])
  assert.deepEqual(actionableLines({ ...target, action: 'EXCHANGE_SHIP' }, { items }), [])
})

test('仓库筛选按申请时间、原商品及进度，刷新回退到有效页，发票页不带售后条件', () => {
  const rows = Array.from({ length: 9 }, (_, i) => ({
    no: 'A' + i, status: 'AFTERSALE', orderNo: 'O1', occurredAt: '2026-12-17T17:00:00Z',
    afterSale: { ...goods, progress: 'DIFFERENCE' },
  }))
  const invoice = { status: 'INVOICE', no: 'F1', occurredAt: rows[0].occurredAt }
  const lot = { id: 'lot', skuId: 'other', remainingQty: 2, receivedAt: rows[0].occurredAt }
  const data = shallowRef({ lots: [lot], transfers: [], skus: [{ id: 'other', productName: '标准' }], activities: [...rows, invoice] })
  const { tab, page, size, count, total, clampPage, filters } = useWarehouseList(data, ref('W'))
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
  tab.value = '申请发票'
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
  tab.value = '申请发票'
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
