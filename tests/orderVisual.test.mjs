import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { orderTimelineGroups } from '../src/views/orderTimeline.ts'
import { contractCopyHtml } from '../src/views/orderContractCopy.ts'

const labels = {
  paymentStatus: { PAID: '已支付', UNPAID: '待付款', CANCELED: '已取消' },
  payMode: { CREDIT: '账期支付', CASH: '现金支付' }, contractStatus: { SIGNED: '已签署' },
  invoiceStatus: { ISSUED: '已开票' }, orderStatus: { COMPLETED: '已完成' },
  deliveryMethod: { EXPRESS: '快递' }, afterSaleStage: { PENDING: '待售后' },
  afterSaleStatus: { PENDING_REVIEW: '待审核' },
}
const orderNo = 'DD120001'
const createdAt = '2026-12-19T02:00:00Z'
const contract = {
  orderNo, contractNo: 'HT120001', templateCode: 'CT-15', versionNo: 2, creditDays: 15,
  title: '合同样本', content: '合同留存原文', status: 'SIGNED', signedAt: createdAt,
  hasSignature: true, signatureUrl: 'https://example.invalid/test-signature', signerName: '签署样本',
}
const detail = {
  order: {
    orderNo, createdAt, displayStatus: 'COMPLETED', settlementMode: 'CREDIT', paymentStatus: 'PAID',
    creditDays: 15, termCode: 'CREDIT15', allowedActions: ['VIEW_ORDER', 'EXPORT_ORDER'],
  },
  amounts: {}, items: [], logs: [], buyerAndShipping: { buyerName: '订单样本' },
  statusNodes: { currentNodeName: '已完成', orderSteps: [], serviceSteps: [] },
  payment: { paidAt: '2026-12-19T02:01:00Z' },
  logistics: { signStatus: 'SIGNED', signedAt: '2026-12-20T02:10:00Z', warehouseNames: [], legs: [
    { legType: 'WAREHOUSE_TRANSFER', trackingNo: 'TR001', outboundAt: createdAt },
    { legType: 'CUSTOMER_DELIVERY', deliveryMethod: 'EXPRESS', trackingNo: 'WL001', outboundAt: '2026-12-19T03:10:00Z' },
  ] },
  afterSales: [{ afterSaleNo: 'SH001', stage: 'PENDING', status: 'PENDING_REVIEW', goods: '样本商品', qty: 2 }],
  invoice: { status: 'ISSUED', issuedAt: '2026-12-20T03:10:00Z', requestNo: 'FP001' },
}

test('四步分别取下单、收款、客户发运与签收事实，同仓调拨、售后申请均不补造时间', () => {
  const [main, service] = orderTimelineGroups(detail, labels)
  assert.deepEqual(main.steps.map(step => step.title), ['已下单', '支付状态', '商品出库', '签收时间'])
  assert.deepEqual(main.steps.map(step => step.status), Array(4).fill('DONE'))
  assert.match(main.steps[1].summary, /账期支付.*已支付.*10:01:00/)
  assert.match(main.steps[2].summary, /快递.*WL001.*11:10:00/)
  assert.doesNotMatch(main.steps[2].summary, /TR001/)
  assert.match(main.steps[3].summary, /2026-12-20 10:10:00/)
  assert.deepEqual(service.steps.map(step => step.status), ['PROCESSING', 'DONE'])
  const [partial] = orderTimelineGroups({ ...detail, payment: null,
    order: { ...detail.order, displayStatus: 'PARTIAL_OUTBOUND', paymentStatus: 'UNPAID' },
    logistics: { legs: detail.logistics.legs.slice(0, 1) },
  }, labels)
  assert.equal(partial.steps[1].status, 'CURRENT')
  assert.equal(partial.steps[2].status, 'PROCESSING')
  assert.equal(partial.steps[3].status, 'WAITING')
  assert.doesNotMatch(JSON.stringify(partial.steps.slice(1)), /TR001|2026-/)
})

test('手签已留档但临时链接不可用时保留留档状态，下载及打印副本不传递手签链接', () => {
  for (const signatureUrl of [contract.signatureUrl, null]) {
    const html = contractCopyHtml(orderNo, { ...contract, signatureUrl }, labels)
    assert.match(html, /合同留存原文.*手签已留档/s)
    assert.doesNotMatch(html, /test-signature|example.invalid|<img/)
    assert.match(html, /@page\{size:A4/)
  }
})

test('实际订单弹窗结构、合同操作与页脚按交易类型、单据许可和导出权限呈现', async t => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    plugins: [{
      name: 'order-visual-permissions', enforce: 'pre',
      resolveId(id) { if (id === '../router') return 'virtual:order-visual-permissions' },
      load(id) {
        if (id === 'virtual:order-visual-permissions') return `
          import { ref } from 'vue'
          export const staff = ref({ permissions: {} })
          export const can = code => !!staff.value.permissions[code]
          export const hasGlobalPermission = code => staff.value.permissions[code] === 'ALL'
          export const linkFor = () => undefined
        `
      },
    }],
  })
  t.after(() => vite.close())
  const { default: Dialog } = await vite.ssrLoadModule('/src/views/OrderDetailDialog.vue')
  const { staff } = await vite.ssrLoadModule('virtual:order-visual-permissions')
  let current = detail
  let snapshot = contract
  let contractReads = 0
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/contract')) { contractReads++; return Response.json(snapshot) }
    return Response.json(current)
  })
  async function render(grants, props = {}) {
    staff.value.permissions = grants
    const app = createSSRApp(Dialog, { orderNo, labels, ...props })
    // SSR 不触发 mounted。只将真实组件的读单动作前移，仍执行原模板、请求和权限判断。
    app.mixin({ async serverPrefetch() {
      const state = this.$.setupState
      if (this.$options.__name === 'OrderDetailDialog') await state.loadDetail()
      if (this.$options.__name === 'OrderContractDialog') await state.load()
    } })
    return (await renderToString(app)).replace(/<!--[\s\S]*?-->/g, '')
  }
  const grants = { orders: 'ALL', 'orders.export': 'ALL' }
  const html = await render(grants)
  assert.match(html, /<dialog[^>]*订单详情.*<section class="detail-section timeline-section".*已下单.*支付状态.*商品出库.*WL001.*签收时间.*service-nodes.*售后状态.*样本商品 × 2.*待审核.*开票状态.*FP001.*已开票.*<section class="contract-card".*ORDER CREDIT CONTRACT.*账期合同.*HT120001.*CT-15.*第 2 版.*账期天数.*15 天.*合同记录状态.*甲方手写签名.*手签已留档.*test-signature.*referrerpolicy="no-referrer".*查看合同.*下载合同 HTML.*打印 \/ 另存 PDF.*买家与收货信息/s)
  assert.match(html, /<footer class="reference-dialog-footer"[^>]*><small[^>]*>订单编号 DD120001<\/small><button[^>]*>关闭<\/button><button[^>]*>电子合同<\/button><\/footer>/)
  assert.doesNotMatch(html, /模拟客户手签/)
  snapshot = { ...contract, signatureUrl: null }
  const withoutExport = await render({ orders: 'ALL' })
  assert.match(withoutExport, /手签已留档.*手签图片暂不可用.*查看合同/s)
  assert.doesNotMatch(withoutExport, /下载合同 HTML|打印 \/ 另存 PDF|导出明细|打印订单/)
  current = { ...detail, order: { ...detail.order, allowedActions: ['VIEW_ORDER'] } }
  assert.doesNotMatch(await render(grants), /下载合同 HTML|打印 \/ 另存 PDF|导出明细|打印订单/)
  current = { ...detail, items: [{ itemKind: 'GIFT', orderItemId: '2', productName: '样本赠品' }] }
  assert.match(await render({ ...grants, 'orders.afterSale': 'ALL' }, { manageAfterSales: true }), /赠品单独核对，不计入退款金额.*无需等待赠品核对/)
  assert.match(await render({ ...grants, 'orders.afterSale': 'ALL' }, { manageAfterSales: true }), /暂无赠品回收明细，数量待核实/)
  current.giftReviews = [
    { skuCode: 'G1', productName: '同码赠品', toRecover: 1, recovered: 0 },
    { skuCode: 'G1', productName: '同码赠品', toRecover: null, recovered: null },
  ]
  const gifts = await render({ ...grants, 'orders.afterSale': 'ALL' }, { manageAfterSales: true })
  assert.match(gifts, /同码赠品 · G1.*待回收 1 件.*已回收 0 件.*同码赠品 · G1.*待回收 待核实.*已回收 待核实/s)
  assert.doesNotMatch(await render(grants, { manageAfterSales: true }), /赠品单独核对|同码赠品/)
  const reads = contractReads
  assert.doesNotMatch(await render(grants, { readonly: true }), /contract-card|电子合同/)
  current = { ...detail, order: { ...detail.order, settlementMode: 'CASH' } }
  assert.doesNotMatch(await render(grants), /contract-card|电子合同/)
  assert.equal(contractReads, reads)
})
