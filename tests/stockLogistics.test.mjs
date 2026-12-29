import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'

test('物流登记展示采购发货日期、调拨转出时刻，缺失时只保留收货登记', async (t) => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { default: StockLogistics } = await vite.ssrLoadModule('/src/views/StockLogistics.vue')
  const render = (props) => renderToString(createSSRApp(StockLogistics, {
    no: 'TEST-01', receipts: [{ receiptNo: 'R1', receivedAt: '2026-12-16T01:00:00Z' }], ...props,
  }))
  const sale = await render({ customer: true, no: 'SH1', trackingNo: 'SF000001' })
  assert.doesNotMatch(sale, /查看轨迹|物流轨迹/)
  assert.match(sale, /SF000001/)
  assert.match(sale, /关联单据/)
  assert.doesNotMatch(sale, /配送批次/)
  const shipment = await render({ customer: true, no: 'PS1', shipmentNo: 'PS1', trackingNo: 'SF000002' })
  assert.match(shipment, /物流轨迹/)
  assert.doesNotMatch(shipment, /查看轨迹|收起轨迹/)
  assert.equal(shipment.split('>SF000002<').length, 2)
  const confirmed = await render({ customer: true, no: 'PS2', shipmentNo: 'PS2', signedQty: 1, receipts: [] })
  assert.match(confirmed, /本商品实签 1 件/)
  assert.doesNotMatch(confirmed, /系统登记记录/)
  const batch = await render({ purchase: true, trackingNo: 'TK123' })
  assert.match(batch, /物流轨迹/)
  const purchase = await render({ shippedOn: '2026-12-15', dispatchedAt: null })
  assert.match(purchase, /已发出.*2026-12-15<\/small>.*收货登记 · R1/)
  const transfer = await render({ shippedOn: null, dispatchedAt: '2026-12-15T04:30:00Z' })
  assert.match(transfer, /已发出.*2026-12-15 12:30<\/small>.*收货登记 · R1/)
  const missing = await render({})
  assert.doesNotMatch(missing, /已发出/)
  assert.match(missing, /收货登记 · R1/)
})
