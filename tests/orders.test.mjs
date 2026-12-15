import assert from 'node:assert/strict'
import test from 'node:test'
import { formatOrderAmount, formatOrderDiscount, orderStatusLabels, statusText } from '../src/api/orderDisplay.ts'
import { getOrder, getOrders } from '../src/api/orders.ts'

test('order reads send the selected payment stage, fulfillment status, filters and size', async (t) => {
  const summary = { orderNo: 'ORD-test-01', settlementMode: 'CREDIT', paymentStatus: 'UNPAID', displayStatus: 'PENDING_OUTBOUND' }
  const page = { items: [summary], total: 51, page: 2, size: 20 }
  const orderDetails = { order: summary }
  const seen = []
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(init.method, undefined)
    const url = new URL(path, 'http://localhost')
    seen.push(url)
    return Response.json(url.search ? page : orderDetails)
  })

  const filters = {
    keyword: ' 订单 / 测试 ',
    settlementMode: 'CREDIT',
    paymentStage: 'RELEASED',
    displayStatus: 'PENDING_OUTBOUND',
    orderDate: '2026-12-15',
  }
  assert.deepEqual(await getOrders(filters, 2, 20), page)
  assert.deepEqual(await getOrders({ keyword: ' ', orderDate: '' }, 1, 20), page)
  assert.deepEqual(await getOrder('ORD /中文'), orderDetails)
  assert.equal(seen[0].pathname, '/api/admin/v1/trade/orders')
  assert.deepEqual(Object.fromEntries(seen[0].searchParams), { ...filters, keyword: '订单 / 测试', page: '2', size: '20' })
  assert.deepEqual(Object.fromEntries(seen[1].searchParams), { page: '1', size: '20' })
  assert.equal(seen[2].pathname, '/api/admin/v1/trade/orders/ORD%20%2F%E4%B8%AD%E6%96%87')
})

test('order display preserves zero, unknown amounts and the distinction between signing states', () => {
  assert.equal(formatOrderAmount(null), '—')
  assert.match(formatOrderAmount(0), /0\.00$/)
  assert.equal(formatOrderDiscount(8000), '8 折')
  assert.equal(formatOrderDiscount(10000), '无折扣')
  assert.equal(formatOrderDiscount(null), '—')
  assert.equal(statusText(orderStatusLabels, 'PENDING_AUTHORIZATION'), '待签约')
  assert.equal(statusText(orderStatusLabels, 'PENDING_SIGN'), '待签收')
})
