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

test('订单详情按配送事实排列路线、签收、分批物流、售后和履约摘要', async t => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { default: Logistics } = await vite.ssrLoadModule('/src/views/OrderLogisticsPanel.vue')
  const { default: Progress } = await vite.ssrLoadModule('/src/views/OrderFulfillmentPanel.vue')
  const labels = {
    signStatus: { SIGNED: '已签收', PART_SIGNED: '部分签收' },
    shipmentStatus: { SIGNED: '已签收', DELIVERED: '已到仓', SHIPPED: '待签收' },
    afterSaleType: { RETURN_REFUND: '退货' }, afterSaleStatus: { PENDING_REVIEW: '待审核' },
    deliveryMethod: { SELF_DELIVERY: '自送' },
  }
  const leg = { shipmentNo: 'PS-01', fromName: '地区仓', toName: '测试收货人', legType: 'CUSTOMER_DELIVERY',
    status: 'SIGNED', deliveryMethod: 'SELF_DELIVERY', acceptanceNo: 'QS-01', signedAt: '2026-12-20T19:15:31Z' }
  const logistics = { legs: [leg], routeName: '地区仓 → 测试收货人', warehouseNames: ['地区仓'], taskNo: 'CK1',
    signatureNo: 'QS-01', signStatus: 'SIGNED', signedAt: leg.signedAt }
  const lines = ['SALE', 'GIFT'].map(itemKind => ({ itemKind, lineId: '1', taskNo: 'CK1', skuCode: 'SKU-A' }))
  const render = (logistics, afterSales = []) => renderToString(createSSRApp(Logistics,
    { logistics, labels, afterSales, fulfillment: { lines } }))

  await t.test('同一仓同一配送批次含实购及赠品，只展示一段客户配送和一份签收回执', async () => {
    const html = await render(logistics)
    assert.match(html, /shipping-head.*(?:sign-result signed|signed sign-result).*shipping-legs.*shipping-foot/s)
    assert.equal(html.match(/class="shipping-leg"/g)?.length, 1)
    assert.equal(html.match(/QS-01/g)?.length, 1)
    assert.match(html, /收货人.*自送（无快递单号）.*PS-01.*2026-12-21 03:15:31/s)
    assert.doesNotMatch(html, /总部仓|售后商品快递|24 小时/)
  })
  await t.test('多个出库批次保留各自状态和回执，不能按首批签收推断整单完成', async () => {
    const html = await render({ ...logistics, signatureNo: null, signedAt: null, signStatus: 'PART_SIGNED',
      legs: [leg, { ...leg, shipmentNo: 'PS-02', acceptanceNo: null, signedAt: null, status: 'SHIPPED' }] })
    assert.equal(html.match(/class="shipping-leg"/g)?.length, 2)
    assert.match(html, /部分签收.*PS-01.*QS-01.*待签收.*PS-02/s)
    assert.doesNotMatch(html, /(?:sign-result signed|signed sign-result)/)
  })
  await t.test('调拨、客户配送和售后退回并列，运单不互相替代', async () => {
    const transfer = { legType: 'WAREHOUSE_TRANSFER', fromName: '总部仓', toName: '地区仓',
      shipmentNo: 'DB-1', trackingNo: 'TRANSFER-01', carrierName: '测试物流', status: 'DELIVERED' }
    const html = await render({ ...logistics, flowNo: 'FLOW-1', legs: [transfer, leg], autoSignHours: 36 },
      [{ afterSaleNo: 'SH-01', goods: '巧粉', qty: 3, requestedType: 'RETURN_REFUND', status: 'PENDING_REVIEW', logistics: 'RETURN-01' }])
    assert.match(html, /FLOW-1.*总部仓 → 地区仓.*TRANSFER-01.*地区仓 → 购买人.*售后商品快递.*巧粉.*SH-01.*退货 · 待审核.*RETURN-01.*36 小时/s)
    assert.doesNotMatch(html, /销售确认处理|售后详情/)
    assert.match(html, />总部仓发货</)
    assert.match(html, /一次物流单.*总部仓发货时间.*到仓 \/ 收货确认.*二次物流单.*最终收件人/s)
    assert.doesNotMatch(html, /已二次出库/)
    const relay = await render({ ...logistics, legs: [
      { ...transfer, arrivedAt: '2026-12-19T08:00:00Z' }, { ...leg, outboundAt: '2026-12-19T10:00:00Z' },
    ] })
    assert.match(relay, /地区仓到仓后已二次出库/)
    const parallel = await render({ ...logistics, legs: [{ ...leg, fromName: '总部仓', shipmentNo: 'PS-03' }, leg] })
    assert.match(parallel, />总部仓、地区仓发货</)
    assert.doesNotMatch(parallel, /一次物流单|二次物流单|已二次出库/)
  })
  await t.test('资料不足时不编造路线和签收，客户未发货仍可显示已有售后记录', async () => {
    const empty = await render(null)
    assert.match(empty, /暂无物流信息/)
    const after = await render(null, [{ afterSaleNo: 'SH-9', status: 'PENDING_REVIEW' }])
    assert.match(after, /售后商品快递.*SH-9/s)
    assert.doesNotMatch(after, /购买人|已签收/)
  })
  await t.test('订单可以展开逐行履约，仓库查单、加急定位和无进度异常不折叠', async () => {
    const display = overrides => renderToString(createSSRApp(Progress, {
      progress: { lines }, status: 'COMPLETED', itemKinds: { SALE: '实购', GIFT: '赠品' }, collapsible: true, ...overrides,
    }))
    assert.match(await display({}), /<details[^>]*>.*<summary.*仓库履约进度.*实购.*赠品/s)
    assert.doesNotMatch(await display({ supply: true }), /<details/)
    assert.doesNotMatch(await display({ focus: { line: lines[0] } }), /<details/)
    assert.match(await display({ progress: null, status: 'PENDING_OUTBOUND' }), /暂无法获取备货进度/)
  })
})
