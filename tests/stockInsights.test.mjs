import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { inventoryRows } from '../src/api/inventory.ts'
import { filterLedger, reservations, transitRows } from '../src/views/stockInsights.ts'

test('占用只展示当前规格的有效预占，换货按多次预占与扣减的净额计算', () => {
  const data = {
    lots: [],
    activities: [
      { status: 'PENDING', no: 'CK', skuId: '1', taskLine: { reservedQty: 2, quantity: 10 } },
      { status: 'SHIPPED', no: 'PS', skuId: '1', taskLine: { reservedQty: 2 } },
      { status: 'PENDING', no: 'CK2', skuId: '11', taskLine: { reservedQty: 5 } },
      ...['2', '3'].map(lineId => ({ status: 'AFTERSALE', no: 'SH', skuId: '1', lineId })),
    ],
    ledger: [
      { skuId: '1', bizType: 'EXCHANGE_RESERVE', bizNo: 'SH-2', deltaReserved: 3 },
      { skuId: '1', bizType: 'EXCHANGE_RESERVE', bizNo: 'SH-2', deltaReserved: 2 },
      { skuId: '1', bizType: 'EXCHANGE_DEDUCT', bizNo: 'SH-2', deltaReserved: -1 },
      { skuId: '1', bizType: 'EXCHANGE_RESERVE', bizNo: 'SH-3', deltaReserved: 1 },
      { skuId: '1', bizType: 'EXCHANGE_DEDUCT', bizNo: 'SH-3', deltaReserved: -1 },
    ],
  }
  assert.deepEqual(reservations(inventoryRows(data), '1').map(r => [r.activity.no, r.qty]), [['CK', 2], ['SH', 4]])
})

test('当前在途只算本仓未完成调入与采购，排除调出、已验和其他规格', () => {
  const item = { skuId: '1', shippedQty: 10, qualifiedQty: 4, rejectedQty: 1, damagedQty: 1, shortQty: 2 }
  const transfer = { toWarehouseId: 'A', transferNo: 'DB', items: [item, { ...item, skuId: '11' }, { ...item, qualifiedQty: 6 }] }
  const purchase = { skuId: '1', deliveryNo: 'FH', shippedQty: 10, inspectedQty: 7 }
  const data = {
    transfers: [transfer, { ...transfer, toWarehouseId: 'B' }],
    purchaseTransit: [purchase, { ...purchase, skuId: '11' }, { ...purchase, inspectedQty: 10 }],
  }
  assert.deepEqual(transitRows(data, 'A', '1').map(r => [r.no, r.pending]), [['FH', 3], ['DB', 2]])
})

test('同单不同规格和不同批次调拨按点选的待收行定位', () => {
  const items = ['A', 'B', 'A'].map((skuId, i) => ({
    id: String(i), skuId, lotId: 'L' + i, shippedQty: 1, qualifiedQty: 0, rejectedQty: 0, damagedQty: 0, shortQty: 0,
  }))
  const transfer = { toWarehouseId: 'W', transferNo: 'DB', items }
  const rows = transitRows({ transfers: [transfer] }, 'W', 'A')
  assert.deepEqual(rows.map(row => ({ ...row.target, lotId: row.lotId })), [
    { transfer, itemId: '0', lotId: 'L0' },
    { transfer, itemId: '2', lotId: 'L2' },
  ])
})

test('弹窗流水按业务类型及北京时间自然日过滤，含首尾秒', () => {
  const rows = ['2026-12-01T15:59:59Z', '2026-12-01T16:00:00Z', '2026-12-02T15:59:59Z', '2026-12-02T16:00:00Z']
    .map((occurredAt, i) => ({ occurredAt, bizType: i === 1 ? 'ADJUST' : 'MANUAL_IN' }))
  assert.deepEqual(filterLedger(rows, '', '2026-12-02', '2026-12-02'), rows.slice(1, 3))
  assert.deepEqual(filterLedger(rows, 'ADJUST', '', ''), [rows[1]])
  assert.deepEqual(filterLedger(rows, '', '2026-12-03', '2026-12-02'), [])
})

test('批次流水严格限定规格和批次，商品详情保留四个标签，关联详情打开时没有底层弹框', async t => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { default: Dialog } = await vite.ssrLoadModule('/src/views/StockInsights.vue')
  const data = {
    balances: [], lots: [], transfers: [],
    ledger: [
      { skuId: '1', lotId: 'L1', bizNo: 'RK-A' },
      { skuId: '1', lotId: 'L11', bizNo: 'RK-B' },
      { skuId: '11', lotId: 'L1', bizNo: 'RK-C' },
    ],
  }
  const render = (lotId, hidden = false) => renderToString(createSSRApp(Dialog, {
    target: { skuId: '1', tab: '库存流水', lotId }, data, rows: [], warehouse: { id: 'A', name: '测试仓' },
    canViewSale: () => false, canViewOrder: false, canViewPlan: false, hidden,
  }))
  const batch = await render('L1')
  assert.match(batch, /批次流水.*RK-A/s)
  assert.doesNotMatch(batch, /RK-B|RK-C|占用明细/)
  const sku = await render()
  assert.match(sku, /占用明细.*在途记录.*入库批次.*库存流水.*RK-A.*RK-B/s)
  assert.doesNotMatch(sku, /RK-C/)
  assert.doesNotMatch(await render(undefined, true), /<dialog/)
})
