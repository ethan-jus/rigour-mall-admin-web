import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'

test('调拨按行签收只办理指定待收行，按单签收排除已核清行，签收和短少分别授权', async t => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { default: StockTransfer } = await vite.ssrLoadModule('/src/views/StockTransfer.vue')
  const line = { skuId: 'S', shippedQty: 5, qualifiedQty: 0, rejectedQty: 0, damagedQty: 0, shortQty: 0 }
  const transfer = {
    transferNo: 'DB1', fromWarehouseId: 'A', toWarehouseId: 'B', status: 'PARTIAL_RECEIVED', receipts: [],
    items: [
      { ...line, id: '1', lotId: 'LOT-1', qualifiedQty: 3 },
      { ...line, id: '2', lotId: 'LOT-2' },
      { ...line, id: '3', lotId: 'LOT-3', qualifiedQty: 5 },
    ],
  }
  const warehouse = { id: 'B', actions: ['warehouseDetail.sign'] }
  const render = overrides => renderToString(createSSRApp(StockTransfer, {
    transfer, transfers: [transfer], skus: new Map(), warehouse, sign: true, ...overrides,
  }))
  const single = await render({ itemId: '1' })
  assert.match(single, /LOT-1/)
  assert.doesNotMatch(single, /LOT-2|LOT-3/)
  assert.match(single, /本行待收 2 件/)
  const all = await render({})
  assert.match(all, /LOT-1.*LOT-2/s)
  assert.doesNotMatch(all, /LOT-3/)
  assert.match(all, /本单待收 7 件/)
  assert.match(all, /全部收货（共 2 行）/)
  assert.match(all, /异常登记/)
  assert.doesNotMatch(all, /破损件数|拒收件数|差异原因|确认调拨短少/)
  assert.match(single, /本行全部收货/)
  for (const itemId of ['3', '不存在']) {
    assert.doesNotMatch(await render({ itemId }), /确认收货|全部收货/)
  }
  const shortage = { id: 'B', actions: ['warehouseDetail.shortage'] }
  const details = await render({ sign: false, warehouse: shortage })
  assert.match(details, /<details[^>]*><summary[^>]*>异常处理<\/summary>.*>确认调拨短少<\/button>/)
  assert.doesNotMatch(details, />调拨收货<\/button>/)
  const outgoing = await render({ sign: false, warehouse: { ...warehouse, id: 'A' } })
  assert.doesNotMatch(outgoing, />调拨收货<\/button>/)
})
