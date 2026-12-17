import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { getOrder } from '../src/api/orders.ts'

test('订单物流区按明细类型、任务和基础件数展示仓库履约进度', async t => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { default: Panel } = await vite.ssrLoadModule('/src/views/OrderFulfillmentPanel.vue')
  const render = (status, progress, itemKinds = { SALE: '购买品', GIFT: '赠送品' }) =>
    renderToString(createSSRApp(Panel, { status, progress, itemKinds }))

  await t.test('沿用授权详情一次请求，同号实购与赠品分别显示，缺货任务返回加急单号', async t => {
    const sale = {
      lineId: '9223372036854775807', itemKind: 'SALE', productName: '球杆', skuCode: 'S1',
      taskNo: 'T1', warehouseName: '测试城市仓', warehouseCode: 'W1',
      quantity: 24, reservedQty: 8, shortageQty: 12, shippedQty: 4, urgentPlanNo: 'U1',
    }
    const gift = {
      ...sale, itemKind: 'GIFT', productName: '球包', skuCode: 'S2',
      taskNo: 'T2', warehouseName: null, warehouseCode: 'W2',
      quantity: 1, reservedQty: 0, shortageQty: 0, shippedQty: 1, urgentPlanNo: null,
    }
    const calls = []
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      calls.push([init.method ?? 'GET', url])
      return Response.json({
        order: { displayStatus: 'PARTIAL_OUTBOUND', paymentStatus: 'UNPAID', settlementMode: 'CREDIT' },
        fulfillment: { stage: 'PARTIAL_SHIPPED', stageLabel: '仓库返回的阶段', lines: [sale, gift] },
      })
    })
    const { order, fulfillment } = await getOrder('TEST/1')
    const html = await render(order.displayStatus, fulfillment)
    assert.deepEqual(calls, [['GET', '/api/admin/v1/trade/orders/TEST%2F1']])
    assert.match(html, /仓库返回的阶段.*按基础件计/)
    assert.match(html, /购买品.*球杆.*S1.*测试城市仓.*T1.*加急备货单号.*U1/)
    assert.match(html, /赠送品.*球包.*S2.*W2.*T2/)
    assert.equal(html.match(/加急备货单号/g).length, 1)
    assert.deepEqual(Array.from(html.matchAll(/<dd[^>]*>([^<]+)<\/dd>/g), m => m[1]),
      ['24', '8', '12', '4', '1', '0', '0', '1'])
  })

  await t.test('未放行不显示，旧订单无来源时仅待出库和部分出库提示进度不可用', async () => {
    const progress = { stage: 'NOT_STARTED', stageLabel: '暂未开始', lines: [] }
    assert.doesNotMatch(await render(null, progress), /仓库履约进度/)
    for (const status of ['PENDING_SIGN', 'COMPLETED']) {
      assert.doesNotMatch(await render(status, null), /仓库履约进度/)
    }
    for (const status of ['PENDING_OUTBOUND', 'PARTIAL_OUTBOUND']) {
      const missing = await render(status, undefined)
      assert.match(missing, /暂无法获取备货进度/)
      assert.doesNotMatch(missing, /暂未开始|已预占|已发/)
    }
    const waiting = await render('PENDING_OUTBOUND', progress)
    assert.match(waiting, /暂未开始/)
    assert.doesNotMatch(waiting, /暂无法获取|按基础件计|加急备货单号/)
    const cancelled = await render('PENDING_OUTBOUND', { stage: 'CANCELLED', stageLabel: '仓库已撤销', lines: [] })
    assert.match(cancelled, /仓库已撤销/)
    assert.doesNotMatch(cancelled, /暂未开始|已预占|已发/)
  })

  await t.test('缺失值不推算为零，未知编码不透出，接口文本按纯文本展示', async () => {
    const html = await render('PENDING_SIGN', {
      stage: 'NEW_STAGE', stageLabel: null,
      lines: [{ lineId: '1', itemKind: 'GIFT', productName: '<img src=x>', shippedQty: null }],
    }, {})
    assert.doesNotMatch(html, /NEW_STAGE|GIFT|<img|undefined|null|<dd[^>]*>0/)
    assert.match(html, /&lt;img src=x&gt;/)
    assert.match(html, /发货仓　-/)
    assert.equal(html.match(/<dd[^>]*>—<\/dd>/g).length, 4)
  })
})
