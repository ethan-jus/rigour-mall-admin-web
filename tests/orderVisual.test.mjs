import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'
import { createSSRApp } from 'vue'
import { routeLocationKey } from 'vue-router'
import { renderToString } from 'vue/server-renderer'
import { orderQuantity, saleShipping } from '../src/api/orderDisplay.ts'
import { orderTimelineGroups } from '../src/views/orderTimeline.ts'
import { contractCopyHtml } from '../src/views/orderContractCopy.ts'

const labels = {
  paymentStatus: { PAID: '已支付', UNPAID: '待付款', CANCELED: '已取消' },
  payMode: { CREDIT: '账期支付', CASH: '现金支付' }, contractStatus: { SIGNED: '已签署' },
  invoiceStatus: { ISSUED: '已开票' }, orderStatus: { COMPLETED: '已完成' },
  deliveryMethod: { EXPRESS: '快递' }, afterSaleStage: { PENDING: '待售后' },
  itemStatus: { PENDING_AFTER_SALE: '待售后', SIGNED: '已签收' },
  afterSaleType: { EXCHANGE: '换货', RETURN: '退货' },
  afterSaleStatus: { PENDING_REVIEW: '待审核', CANCELED: '已取消', REJECTED: '已驳回', PROCESSING: '处理中' }, refundStatus: { PROCESSING: '退款中', SUCCESS: '已退款' },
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

async function orderViews(t) {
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
  const { staff } = await vite.ssrLoadModule('virtual:order-visual-permissions')
  return { vite, staff }
}

test('订单列表按原型排列六个分组和十五列，支付方式只展示大类，预警紧靠操作', async t => {
  const { vite, staff } = await orderViews(t)
  const { default: Orders } = await vite.ssrLoadModule('/src/pages/Orders.vue')
  staff.value.permissions = { orders: 'ALL', 'orders.export': 'ALL' }
  const stats = { orderCount: 2, pendingPaymentOrderCount: 0, paidOrderCount: 1,
    waitingCashOrderCount: 0, waitingCreditOrderCount: 0, releasedCashOrderCount: 0, releasedCreditOrderCount: 1 }
  const row = { ...detail.order, goods: { productName: '样本', quantity: 1 }, goodsAmount: 100, payableAmount: 85.5,
    discountRateBps: 8550, invoiceStatus: 'ISSUED', termCode: 'COD', paymentStage: 'RELEASED', dueDate: '2026-12-27', warehouseNames: ['总部仓'] }
  const canceled = { ...row, orderNo: 'DD120002', displayStatus: null, paymentStatus: 'CANCELED', settlementMode: 'CASH',
    paymentStage: null, termCode: 'CASH', creditDays: 0, invoiceStatus: null, discountRateBps: 8000, warehouseNames: ['甲仓'] }
  t.mock.method(globalThis, 'fetch', async () => Response.json({ items: [row, canceled], size: 10, total: 2, page: 1, stats }))
  const app = createSSRApp(Orders)
  app.provide(routeLocationKey, { meta: { title: '订单列表' } })
  app.mixin({ async serverPrefetch() {
    if (this.$options.__name !== 'Orders') return
    const state = this.$.setupState
    state.labels = { ...state.labels, ...labels, payMode: { CASH: '现金支付', CREDIT: '账期支付' },
      invoiceStatus: { ...labels.invoiceStatus, NOT_APPLIED: '未申请' }, creditDueStatus: { SETTLED: '已结清' } }
    await state.loadPage()
  } })
  const html = await renderToString(app)
  const text = s => s.replace(/<[^>]*>/g, '').trim()
  const cells = (source, pattern) => [...source.matchAll(pattern)].map(m => text(m[1]))
  assert.deepEqual(cells(html.match(/<nav[^>]*订单支付分组[^>]*>(.*?)<\/nav>/s)[1], /<button[^>]*>(.*?)<\/button>/gs),
    ['全部订单2', '已取消1', '待付款 · 现金支付0', '待付款 · 账期支付0', '已支付 · 现金支付0', '已支付 · 账期支付1'])
  assert.deepEqual(cells(html.match(/<select[^>]*>(.*?)<\/select>/s)[1], /<option[^>]*>(.*?)<\/option>/gs),
    ['全部方式', '账期支付', '现金支付'])
  assert.deepEqual(cells(html, /<th\b[^>]*>(.*?)<\/th>/gs),
    ['序号', '订单编号', '下单俱乐部', '下单用户', '商品明细', '订单金额', '折扣', '应付金额', '发货仓',
      '订单状态', '支付方式', '支付状态', '发票', '操作', '账期预警'])
  const data = cells(html, /<td\b[^>]*>(.*?)<\/td>/gs)
  assert.doesNotMatch(html, /<colgroup\b/)
  assert.match(html, /<table[^>]*order-list-table/)
  assert.doesNotMatch(html, /<td class="order-goods"[^>]*>\s*<strong/)
  assert.match(html, /<td class="order-discount-cell"[^>]*>\s*<span class="order-discount"/)
  assert.equal(data.length, 30)
  assert.deepEqual(data.slice(6, 15), ['8.55 折', '¥85.50', '总部仓', '已完成', '账期支付', '已支付', '已开票', '查看', '已结清'])
  assert.equal(data[21], '8.0 折')
  for (const [name, tone] of [['总部仓', 'warn'], ['甲仓', 'brand'], ['账期支付', 'warn'], ['现金支付', 'info'],
    ['已支付', 'brand'], ['未申请', 'info'], ['已开票', 'success'], ['已取消', 'muted']]) {
    assert.match(html, new RegExp('<span class="[^"]*chip-' + tone + '[^"]*"[^>]*>' + name + '</span>'))
  }
  assert.deepEqual(data.slice(24), ['—', '现金支付', '已取消', '未申请', '查看', '—'])
})

test('原型8当前商城规则只有基础现金折扣和到期提醒，预览后直接显示版本', async t => {
  const { vite, staff } = await orderViews(t)
  const { default: Settings } = await vite.ssrLoadModule('/src/views/OrderAccountSettingsDialog.vue')
  const rules = { version: 3, defaultTermCode: 'CASH', cashDiscount: 9.9, remindDays: 0,
    accountLimit: 1000, cashDiscountEnabled: false, modes: [{ name: '现金', termCode: 'CASH', days: 0, enabled: true }] }
  staff.value.permissions = { orders: 'ALL', 'orders.accountRules': 'ALL' }
  async function render() {
    const app = createSSRApp(Settings, { labels: { ...labels, creditRuleType: { CASH: '现金' } } })
    app.mixin({ serverPrefetch() {
      if (this.$options.__name !== 'OrderAccountSettingsDialog') return
      const state = this.$.setupState
      state.saved = rules
      state.resetModes(rules)
    } })
    return renderToString(app)
  }
  const html = await render()
  const card = html.match(/<section class="mall-rules".*?<\/section>/s)[0]
  assert.deepEqual([...card.matchAll(/<label[^>]*>([^<]*)<\/label>/g)].map(m => m[1]), ['基础现金折扣（折）', '到期提醒（天）'])
  assert.match(card, /id="ptCashDiscount"[^>]*min="1" max="10" step="0.1"[^>]*value="10"/)
  assert.match(card, /id="ptRemindDays"[^>]*min="0" max="30" step="1"[^>]*value="0"/)
  assert.match(card, /0表示不提前提醒/)
  assert.doesNotMatch(card, /<button/)
  assert.doesNotMatch(html, /补充设置/)
  assert.equal(card.match(/<input\b/g).length, 2)
  assert.doesNotMatch(html, /ptAccountLimit|单俱乐部账期额度|新增授信默认额度|勾选「启用基础现金折扣」/)
  assert.match(html, /当前商城规则.*<h3[^>]*>支付与账期.*小程序支付选项预览.*当前生效配置.*保存支付与账期/s)
  assert.match(html, /<input[^>]*type="checkbox"[^>]*>在小程序提供此选项<\/label>.*设为默认选项/s)
  assert.equal(html.match(/保存支付与账期/g).length, 1)
  assert.match(html, /当前生效配置 · 版本 3.*保存后生效 · 历史订单不追改.*取消.*保存支付与账期/s)
  assert.doesNotMatch(html, /仅当前离线会话/)
  assert.match(card, /10折不打折/)
  rules.cashDiscountEnabled = true
  assert.match(await render(), /id="ptCashDiscount"[^>]*value="9.9"/)
  rules.cashDiscount = 8.27
  assert.match(await render(), /value="8.27".*保留历史折扣 8.27 折/s)
  rules.modes.push({ name: '30天账期', termCode: 'CREDIT30', days: 30, enabled: true, templateCode: 'T30' })
  rules.contractReadyTerms = []
  rules.defaultTermCode = 'CREDIT30'
  const pending = await render()
  assert.match(pending, /class="active"[^>]*>[^]*?30天账期<[^]*?30天 · 默认 · 待合同生效/)
  assert.match(pending, /对应合同：尚未生效/)
  assert.doesNotMatch(pending, /当前离线|真实小程序|模拟客户手签/)
  delete staff.value.permissions['orders.accountRules']
  assert.doesNotMatch(await render(), /当前商城规则|保存支付与账期|单俱乐部账期额度/)
})

test('实际订单弹窗结构、合同操作与页脚按交易类型、单据许可和导出权限呈现', async t => {
  const { vite, staff } = await orderViews(t)
  const { default: Dialog } = await vite.ssrLoadModule('/src/views/OrderDetailDialog.vue')
  let current = detail
  let snapshot = contract
  let contractReads = 0
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/contract')) {
      contractReads++
      return snapshot ? Response.json(snapshot) : Response.json({ detail: '合同缺档' }, { status: 404 })
    }
    if (url.endsWith('/template-reference')) return Response.json({ orderNo, templateCode: 'CT-OLD' })
    if (url.endsWith('/templates')) return Response.json([{
      templateCode: 'CT-OLD', title: '原关联模板',
      active: { status: 'ACTIVE', versionNo: 3, content: '<b>只读正文</b> {{orderNo}}', sealUrl: 'https://example.invalid/seal' },
    }])
    return Response.json(current)
  })
  async function render(grants, props = {}, preview = false) {
    staff.value.permissions = grants
    const app = createSSRApp(Dialog, { orderNo, labels, ...props })
    // SSR 不触发 mounted。只将真实组件的读单动作前移，仍执行原模板、请求和权限判断。
    app.mixin({ async serverPrefetch() {
      const state = this.$.setupState
      if (this.$options.__name === 'OrderDetailDialog') await state.loadDetail()
      if (this.$options.__name === 'OrderContractDialog') {
        await state.load()
        if (preview) await state.previewReference()
      }
    } })
    return (await renderToString(app)).replace(/<!--[\s\S]*?-->/g, '')
  }
  const grants = { orders: 'ALL', 'orders.export': 'ALL' }
  const html = await render(grants)
  assert.match(html, /<dialog[^>]*class="[^"]*order-detail-modal/)
  assert.match(html, /class="order-detail-chips"[^>]*><span[^>]*>已完成<\/span><span[^>]*>账期支付<\/span><span[^>]*>已支付<\/span>/)
  assert.match(html, /账期支付 · 15天/)
  assert.match(html, /<dialog[^>]*订单详情.*<section class="detail-section timeline-section".*已下单.*支付状态.*商品出库.*WL001.*签收时间.*service-nodes.*售后状态.*样本商品 · 申请合计 2（基础数量）.*待审核.*开票状态.*FP001.*已开票.*<section class="contract-card".*ORDER CREDIT CONTRACT.*账期合同.*HT120001.*CT-15.*第 2 版.*账期天数.*15 天.*合同记录状态.*甲方手写签名.*手签已留档.*test-signature.*referrerpolicy="no-referrer".*查看合同.*下载合同 HTML.*打印 \/ 另存 PDF.*买家与收货信息/s)
  assert.match(html, /<footer class="reference-dialog-footer"[^>]*><small[^>]*>订单编号 DD120001<\/small><button[^>]*>关闭<\/button><button[^>]*>电子合同<\/button><\/footer>/)
  assert.doesNotMatch(html, /模拟客户手签|模拟手签已留存|演示时间|演示版本/)
  assert.match(html, /签署信息以本订单留存的合同原件为准/)
  for (const hasSignature of [false, null, undefined]) {
    snapshot = { ...contract, hasSignature, contractFile: { url: 'https://example.invalid/original.pdf' } }
    const noInk = await render(grants)
    assert.match(noInk, /查看签署原件 PDF.*合同编号.*查看合同.*下载合同 HTML/s)
    assert.doesNotMatch(noInk, /模拟客户手签|甲方手写签名|未提供独立手签|test-signature/)
  }
  snapshot = { ...contract, status: 'PENDING_SIGN' }
  assert.doesNotMatch(await render(grants), /甲方手写签名|test-signature|查看签署原件 PDF/)
  snapshot = { ...contract, signatureUrl: null }
  const withoutExport = await render({ orders: 'ALL' })
  assert.match(withoutExport, /手签已留档.*手签图片暂不可用.*查看合同/s)
  assert.doesNotMatch(withoutExport, /下载合同 HTML|打印 \/ 另存 PDF|导出明细|打印订单/)
  current = { ...detail, order: { ...detail.order, allowedActions: ['VIEW_ORDER'] } }
  assert.doesNotMatch(await render(grants), /下载合同 HTML|打印 \/ 另存 PDF|导出明细|打印订单/)
  for (const noReissueNeeded of [false, true]) {
    current = { ...detail, invoice: { status: 'ISSUED', requestNo: 'KP-OLD', hasFile: true, fullyReversed: true, noReissueNeeded } }
    const reversed = await render({ ...grants, invoiceDone: 'ALL', 'invoiceDone.preview': 'ALL' })
    assert.match(reversed, /已全额红冲/)
    assert.match(reversed, noReissueNeeded ? /可开票金额为 ¥0\.00，无需重开/ : /待财务确认是否重开/)
    assert.doesNotMatch(reversed, /下载原件|>重开<|>红冲</)
  }
  current = { ...detail, invoice: { status: 'ISSUED', requestNo: 'KP-NEW', hasFile: true } }
  const linked = { readonly: true, invoiceStage: 'ISSUED' }
  assert.match(await render({ ...grants, invoiceDone: 'ALL', 'invoiceDone.preview': 'ALL' }, linked), /下载原件/)
  assert.doesNotMatch(await render({ ...grants, invoiceDone: 'ALL' }, linked), /下载原件/)
  current = { ...detail, invoice: { status: 'PENDING', requestNo: 'KP-NEW' } }
  assert.match(await render(grants), /发票申请单.*KP-NEW/s)
  current = { ...detail, payment: { ...detail.payment, refundStatus: 'PROCESSING', refundedAmount: 3.5, refundingAmount: 18.8, netReceivedAmount: 34.1, refunds: [
    { refundNo: 'TK002', amount: 18.8, currency: 'CNY', status: 'PROCESSING' },
    { refundNo: 'TK001', amount: 3.5, currency: 'CNY', status: 'SUCCESS', refundedAt: createdAt },
  ] } }
  const refundView = await render({ ...grants, 'orders.afterSale': 'ALL' }, { manageAfterSales: true })
  assert.match(refundView, /TK002.*退款中.*退款金额<\/dt><dd[^>]*>[¥￥]18\.80<\/dd>.*退款时间<\/dt><dd[^>]*>-<\/dd>.*TK001.*已退款.*[¥￥]3\.50/s)
  assert.doesNotMatch(refundView, /CNY/)
  for (const props of [{}, { readonly: true, invoiceStage: 'ISSUED' }]) {
    const reader = await render({ ...grants, invoiceDone: 'ALL' }, props)
    assert.match(reader, /已退金额.*¥3\.50.*净实收.*¥34\.10.*退款记录.*TK002.*退款中.*¥18\.80.*TK001/s)
    assert.doesNotMatch(reader, />退款重试<|>售后审核<|>申请售后<|>登记退款</)
  }
  assert.doesNotMatch(await render(grants, { supply: true, readonly: true }), /TK002|TK001|退款记录（最新在前）|净实收/)
  current = { ...detail, payment: { ...detail.payment, refundStatus: 'PROCESSING', refundNo: 'TK-OLD' } }
  assert.match(await render(grants), /已退金额.*?<dd[^>]*>—<\/dd>.*净实收.*?<dd[^>]*>—<\/dd>.*TK-OLD/s)
  // 同一笔申请含重名实购和赠品。少收且未核实的行只标申请数。
  const sale = { ...detail.afterSales[0], goods: '同名', qty: 14, lines: [
    { itemKind: 'SALE', orderItemId: '1', productName: '同名', skuSpec: '标准装', skuCode: 'A', appliedQty: 3, returnedQty: 3 },
    { itemKind: 'GIFT', orderItemId: '1', productName: '同名', skuSpec: '赠品装', skuCode: 'A', appliedQty: 1 },
    { itemKind: 'SALE', orderItemId: '2', productName: '同名', skuSpec: '加大装', skuCode: 'B', appliedQty: 10, differenceReceivedQty: 8 },
  ] }
  const refund = { refundStatus: 'SUCCESS', refundedAmount: 21, refundingAmount: 0, netReceivedAmount: 14 }
  const amounts = { goodsAmount: 35, discountAmount: 0, freightAmount: 0, payableAmount: 35, receivedAmount: 35, outstandingAmount: 0 }
  const money = html => {
    const card = html.match(/<dl class="amount-summary"[^>]*>(.*?)<\/dl>/s)[1]
    assert.doesNotMatch(card, /已收金额|未收金额|退款中金额/)
    assert.equal(card.match(/summary-total/g)?.length, 1)
    assert.match(card, /summary-total[^>]*>\s*<dt[^>]*>净实收<\/dt>\s*<dd[^>]*>[^<]+<\/dd>\s*<\/div>\s*$/)
    return card.replace(/<[^>]*>/g, '').replace(/\s/g, '')
  }
  const sold = sale.lines.map((line, i) => ({ ...line, quantity: line.appliedQty, saleUnitName: ['盒', '袋', '件'][i] }))
  current = { ...detail, items: sold, amounts, payment: refund, afterSales: [sale] }
  for (const props of [{}, linked]) {
    const rendered = await render(grants, props)
    assert.match(rendered, /02<\/span>商品明细 · 金额汇总<\/h3>/)
    assert.doesNotMatch(rendered, /累计已收/)
    assert.equal(money(rendered), '商品总额¥35.00优惠金额¥0.00运费¥0.00应付金额¥35.00已退金额¥21.00净实收¥14.00')
    assert.doesNotMatch(rendered, /同名 ×|加大装 · 申请 10 件 · 实退|实退 8 件/)
    for (const line of ['实购 · 同名 · A · 标准装 · 申请 3 盒 · 实退 3 盒', '赠品 · 同名 · A · 赠品装 · 申请 1 袋', '实购 · 同名 · B · 加大装 · 申请 10 件 · 仓库实收 8 件（差异待核实）']) {
      assert.ok(rendered.split(line).length >= 3, line)
    }
  }
  const exchange = { itemKind: 'SALE', orderItemId: '1', productName: '样本商品', quantity: 2,
    saleUnitName: '件', itemStatus: 'AFTER_SALE_COMPLETED', afterSaleStatus: 'EXCHANGED', exchangedQty: 1 }
  current = { ...detail, items: [exchange], afterSales: [{ ...sale, status: 'COMPLETED', requestedType: 'EXCHANGE',
    lines: [{ ...exchange, appliedQty: 1 }] }] }
  for (const props of [{}, linked]) {
    const html = await render(grants, props)
    assert.match(html, /部分换货.*购买 2 件 · 已换 1 件/s)
    assert.ok(html.split('申请 1 件 · 已换 1 件').length >= 3)
    assert.doesNotMatch(html, /全部换货|已退 1 件|实退 1 件/)
  }
  const waitingLine = { ...exchange, itemStatus: 'PENDING_AFTER_SALE', afterSaleStatus: 'PENDING_REVIEW',
    saleUnitName: '盒', exchangedQty: null }
  const waiting = { ...sale, requestedType: 'EXCHANGE', workflowStatus: 'PENDING_REVIEW',
    lines: [{ ...waitingLine, appliedQty: 1 }] }
  const canceled = { ...waiting, afterSaleNo: 'SH000', status: 'CANCELED', workflowStatus: 'CANCELLED', stage: null }
  const replacement = [
    { eventType: 'RETURN_SHIP', mode: 'PICKUP', trackingNo: 'NO-TRACKING', occurredAt: createdAt },
    { eventType: 'EXCHANGE_SHIP', itemKind: 'SALE', orderItemId: '1', mode: 'SELF', occurredAt: createdAt },
    { eventType: 'EXCHANGE_RECEIPT', itemKind: 'SALE', orderItemId: '1', occurredAt: createdAt },
  ]
  for (const props of [{}, linked]) {
    current = { ...detail, items: [{ ...waitingLine, itemStatus: 'SIGNED', afterSaleStatus: 'CANCELED' }], afterSales: [canceled] }
    const closed = await render(grants, props)
    assert.match(closed, /已取消/)
    assert.doesNotMatch(closed, /已驳回|待售后|待审核/)
    current = { ...detail, items: [waitingLine], afterSales: [canceled, waiting] }
    const applied = await render(grants, props)
    const table = applied.match(/<tbody[^>]*>(.*?)<\/tbody>/s)[1].replace(/<[^>]*>/g, '')
    assert.match(table, /换货 · 待审核.*申请 1 盒/s)
    assert.equal(table.split('待审核').length, 2)
    assert.doesNotMatch(table, /待售后|已换|实退|已驳回/)
    current = { ...detail, items: [exchange], afterSales: [{ ...waiting, stage: 'DONE', status: 'EXCHANGED',
      workflowStatus: 'COMPLETED', lines: [{ ...exchange, appliedQty: 1 }], shipping: replacement }] }
    const done = await render(grants, props)
    assert.equal(done.split('退回方式').length, 3)
    assert.equal(done.split('补发签收').length, 3)
    assert.match(done, /退回方式.*取货.*换货补发.*自送.*补发签收.*已签收/s)
    assert.doesNotMatch(done, /已登记换货|退回快递|NO-TRACKING|待售后/)
  }
  current = { ...detail, salesDiscount: { eligible: false, reason: '仅待支付的现金订单可以调价，请刷新订单核对支付状态' } }
  const salesReader = await render({ ...grants, 'orders.priceAdjust': 'ALL' })
  assert.match(salesReader, /销售设置折扣/)
  assert.doesNotMatch(salesReader, /请刷新订单核对支付状态|保存时重新校验金额/)
  current = { ...detail, items: [{ ...exchange, exchangedQty: 2 }] }
  assert.match(await render(grants), /全部换货.*购买 2 件 · 已换 2 件/s)
  current = { ...detail, items: [{ ...exchange, exchangedQty: null }] }
  assert.doesNotMatch(await render(grants), /部分换货|全部换货|已换 1 件/)
  const cash = { ...detail, order: { ...detail.order, settlementMode: 'CASH', creditDays: null, termCode: null } }
  const base = '商品总额¥100.00优惠金额¥0.00运费¥0.00应付金额¥100.00'
  const hundred = { ...amounts, goodsAmount: 100, payableAmount: 100, receivedAmount: 100 }
  for (const props of [{}, linked]) {
    const check = async (data, expected) => {
      current = data
      assert.equal(money(await render(grants, props)), expected)
    }
    await check({ ...cash, amounts: { ...hundred, discountAmount: 20, freightAmount: 5, payableAmount: 85, receivedAmount: 85 },
      payment: { ...refund, refundedAmount: 20, netReceivedAmount: 65 } },
      '商品总额¥100.00优惠金额−¥20.00运费¥5.00应付金额¥85.00已退金额¥20.00净实收¥65.00')
    for (const [savedRuleCode, label] of [[null, '8.0折'], ['R1', '销售设置8.0折']]) {
      await check({ ...cash, amounts: { ...hundred, discountAmount: 20, payableAmount: 80, receivedAmount: 80 },
        salesDiscount: { currentRateBps: 8000, savedRuleCode },
        payment: { paymentStatus: 'PAID', refundedAmount: 0, netReceivedAmount: 80 } },
      '商品总额¥100.00优惠金额（' + label + '）−¥20.00运费¥0.00应付金额¥80.00净实收¥80.00')
    }
    const credit = async (receivedAmount, adjustedAmount, outstandingAmount, status, paymentStatus, refundedAmount, netReceivedAmount, suffix) => {
      await check({ ...detail, order: { ...detail.order, paymentStatus }, amounts: { ...hundred, receivedAmount, outstandingAmount },
        receivable: { receivableAmount: 100, receivedAmount, adjustedAmount, outstandingAmount, status },
        payment: { paymentStatus, refundedAmount, refundingAmount: 0, netReceivedAmount } }, base + suffix)
    }
    await credit(60, 10, 30, 'PARTIAL_PAID', 'UNPAID', 0, 60, '账期冲减¥10.00净实收¥60.00')
    await credit(60, 40, 0, 'PAID', 'PAID', 0, 60, '账期冲减¥40.00净实收¥60.00')
    await credit(0, 100, 0, 'CLOSED', 'CANCELED', 0, 0, '账期冲减¥100.00净实收¥0.00')
    await credit(60, 40, 0, 'PAID', 'PAID', 0, null, '账期冲减¥40.00净实收—')
    await credit(60, 40, 0, 'PAID', 'PAID', 10, 50, '账期冲减¥40.00已退金额¥10.00净实收¥50.00')
    await credit(66.67, 33.33, 0, 'PAID', 'PAID', 20, 46.67, '账期冲减¥33.33已退金额¥20.00净实收¥46.67')
    for (const [stage, paid, net] of [['CANCELED', 0, 0], ['UNPAID', 0, 0], ['CANCELED', null, null], ['PAID', null, null]]) {
      const value = paid == null ? '—' : '¥0.00'
      await check({ ...cash, order: { ...cash.order, paymentStatus: stage },
        amounts: { ...hundred, receivedAmount: paid }, payment: { paymentStatus: stage, netReceivedAmount: net } },
        base + '净实收' + value)
    }
    for (const value of [8, 22, 28]) {
      const v = '¥' + value + '.00'
      await check({ ...cash, amounts: { ...amounts, goodsAmount: value, payableAmount: value, receivedAmount: value },
        payment: { refundedAmount: 0, refundingAmount: 0, netReceivedAmount: value } },
        '商品总额' + v + '优惠金额¥0.00运费¥0.00应付金额' + v + '净实收' + v)
    }
    await check({ ...cash, amounts: hundred, payment: { refundStatus: 'PROCESSING', refundedAmount: 0, refundingAmount: 21, netReceivedAmount: 100 } },
      base + '净实收¥100.00')
    await check({ ...cash, amounts: hundred, payment: { refundStatus: 'PROCESSING', refundedAmount: 20, refundingAmount: 10, netReceivedAmount: 80 } },
      base + '已退金额¥20.00净实收¥80.00')
    await check({ ...cash, amounts: hundred, payment: { refundedAmount: 100, refundingAmount: 0, netReceivedAmount: 0 } },
      base + '已退金额¥100.00净实收¥0.00')
    await check({ ...cash, amounts: { ...hundred, receivedAmount: null }, payment: { refundedAmount: 100, netReceivedAmount: null } },
      base + '已退金额¥100.00净实收—')
    const missing = { ...cash, amounts: { ...hundred, receivedAmount: null } }
    const hidden = { refundStatus: null, refundNo: null, refunds: [], refundedAmount: null, netReceivedAmount: null }
    await check({ ...missing, payment: { ...hidden, refundAmountUnverified: true } }, base + '已退金额—净实收—')
    await check({ ...missing, payment: { ...hidden, refundAmountUnverified: false, refundedAmount: 0 } }, base + '净实收—')
    await check({ ...missing, payment: hidden }, base + '净实收—')
    await check({ ...cash, amounts: hundred, payment: { refundStatus: 'FAILED', refundedAmount: 0, netReceivedAmount: 100 } },
      base + '净实收¥100.00')
  }
  current = { ...detail, items: [{ itemKind: 'GIFT', orderItemId: '2', productName: '样本赠品' }] }
  assert.match(await render({ ...grants, 'orders.afterSale': 'ALL' }, { manageAfterSales: true }), /赠品单独核对，不计入退款金额.*无需等待赠品核对/)
  assert.match(await render({ ...grants, 'orders.afterSale': 'ALL' }, { manageAfterSales: true }), /暂无赠品回收明细，数量待核实/)
  current.giftReviews = [
    { skuCode: 'G1', productName: '同码赠品', toRecover: 1, recovered: 0 },
    { skuCode: 'G1', productName: '同码赠品', toRecover: null, recovered: null },
  ]
  const gifts = await render({ ...grants, 'orders.afterSale': 'ALL' }, { manageAfterSales: true })
  assert.match(gifts, /同码赠品 · G1.*待回收 1 件.*已回收 0 件.*同码赠品 · G1.*待回收 待核实.*已回收 待核实/s)
  assert.match(await render(grants), /赠品单独核对.*同码赠品/s)
  assert.doesNotMatch(await render(grants, { supply: true }), /赠品单独核对|同码赠品/)
  current = detail
  const previewGrants = { ...grants, 'orders.contractTemplates': 'ALL' }
  assert.doesNotMatch(await render(previewGrants), /查看当前模板|当前模板预览/)
  snapshot = { ...contract, sealUrl: 'https://example.invalid/frozen' }
  const withSeal = await render(previewGrants)
  assert.match(withSeal, /甲方手写签名.*test-signature.*乙方电子章.*https:\/\/example.invalid\/frozen.*查看合同/s)
  assert.doesNotMatch(await render(grants), /example.invalid\/frozen/)
  snapshot = { ...contract, hasSignature: false, signatureUrl: null }
  const missing = await render(previewGrants)
  assert.match(missing, /签署原件缺档.*查看当前模板（仅供参考）/s)
  assert.doesNotMatch(missing, /甲方手写签名|<img[^>]+example.invalid|模拟客户手签/)
  assert.doesNotMatch(await render(grants), /查看当前模板（仅供参考）/)
  snapshot = null
  const denied = await render(grants)
  assert.match(denied, /合同缺档.*无权查看当前合同模板/s)
  assert.doesNotMatch(denied, /查看当前模板|当前模板预览/)
  assert.match(await render(previewGrants), /合同缺档.*查看当前模板（仅供参考）/s)
  const preview = (await render(previewGrants, {}, true)).match(/<dialog[^>]*当前模板预览[\s\S]*?<\/dialog>/)?.[0]
  assert(preview)
  assert.match(preview, /仅供参考.*不能作为订单合同或签署凭据.*CT-OLD.*第 3 版.*原关联模板.*&lt;b&gt;只读正文&lt;\/b&gt; {{orderNo}}.*返回订单/s)
  assert.match(preview, /乙方电子章.*<img[^>]+example.invalid\/seal[^>]+当前模板电子章，仅供参考/s)
  assert.doesNotMatch(preview, /签名|手签|下载|打印|签署原件|test-signature|<a |<iframe/)
  const reads = contractReads
  assert.doesNotMatch(await render(grants, { readonly: true }), /contract-card|电子合同/)
  current = { ...detail, order: { ...detail.order, settlementMode: 'CASH' } }
  assert.doesNotMatch(await render(grants), /contract-card|电子合同/)
  assert.equal(contractReads, reads)
})

test('订单列表临期三档用下单时的账期，保留实际结清、风控阈值和取消状态', async t => {
  const { vite, staff } = await orderViews(t)
  const { default: Orders } = await vite.ssrLoadModule('/src/pages/Orders.vue')
  staff.value.permissions = { orders: 'ALL' }
  const now = Date.parse('2026-12-22T10:11:00+08:00')
  t.mock.timers.enable({ apis: ['Date'], now })
  const order = { ...detail.order, paymentStatus: 'UNPAID', paymentStage: 'RELEASED',
    goods: { productName: '样本', quantity: 1 }, warehouseNames: ['总部仓'], invoiceStatus: 'PENDING' }
  const samples = [
    [30, 21, /正常 \/ 安全.*剩 21 天/],
    [30, 20, /中风险 \/ 关注.*剩 20 天/],
    [30, 10, /高风险 \/ 预警.*剩 10 天/],
    [15, 5, /高风险 \/ 预警/],
    [60, 22, /历史留存 · 60 天.*中风险 \/ 关注/],
    [60, 20, /^历史留存 · 60 天高风险 \/ 预警\s*剩 20 天$/],
    [60, 19, /^历史留存 · 60 天高风险 \/ 预警\s*剩 19 天$/],
    [2, 1, /临近到期.*剩 1 天$/],
    [7, 8, /正常 \/ 安全.*超账期 · 按 7 天计$/],
    [7, 0, /高风险 \/ 预警.*剩 0 天$/],
    [30, -1, /已逾期.*逾期 1 天/],
    [30, -45, /内部风控 · 一级风险关注（45天）/],
    [30, -60, /内部风控 · 二级风险升级（60天）/],
    [30, -90, /内部 · 逾期90天人工法务评估/],
    [15, null, /^—$/],
    [15, null, /^—$/, { paymentStatus: 'PAID' }],
    [15, null, /^—$/, { paymentStatus: 'PAID', dueDate: '2026-02-30' }],
    [15, null, /^—$/, { dueDate: '2026-02-30' }],
    [0, 12, /^—$/],
    [null, -90, /^—$/],
    [3, 2, /中风险 \/ 关注/],
    [3, 1, /高风险 \/ 预警/],
    [30, 11, /中风险 \/ 关注/],
    [30, -89, /内部风控 · 二级风险升级（89天）/],
    [15, 12, /^已结清$/, { paymentStatus: 'PAID' }],
    [15, 12, /^—$/, { paymentStatus: 'CANCELED', displayStatus: null }],
    [15, 12, /^—$/, { paymentWarning: '付款异常' }],
    [null, null, /^—$/, { settlementMode: 'CASH', paymentStatus: 'PAID', paymentWarning: '退款渠道异常；微信退款单已关闭，请联系财务核对该笔退款' }],
    [null, null, /^—$/, { settlementMode: 'CASH', paymentStatus: 'PAID', paymentWarning: '退款处理中' }],
    [null, null, /^—$/, { settlementMode: 'CASH', paymentStatus: 'PAID', paymentWarning: ' ' }],
    [15, 12, /^—$/, { paymentStage: 'WAITING' }],
  ]
  const items = samples.map(([creditDays, days, , props], index) => ({
    ...order, orderNo: 'DD1000' + index, creditDays,
    dueDate: days == null ? null : new Date(now + days * 86400000).toISOString().slice(0, 10),
    ...props,
  }))
  t.mock.method(globalThis, 'fetch', async () => Response.json({ items, size: 20, total: items.length, page: 1, stats: {} }))
  const app = createSSRApp(Orders)
  app.provide(routeLocationKey, { meta: { title: '订单列表' } })
  app.mixin({ async serverPrefetch() {
    if (this.$options.__name !== 'Orders') return
    const state = this.$.setupState
    state.labels = { ...state.labels, ...labels, creditDueStatus: {
      SETTLED: '已结清', OVERDUE: '已逾期', FOLLOW_UP: '一级风险关注', CONTROL: '二级风险升级',
    } }
    state.accountRules = { remindDays: 3, risk: { basis: 'OVERDUE', stageOneDays: 45, stageTwoDays: 60 } }
    await state.loadPage()
  } })
  const html = await renderToString(app)
  const cells = [...html.matchAll(/<td class="order-warning-cell"[^>]*>(.*?)<\/td>/gs)]
  assert.equal(cells.length, samples.length)
  // 订单列表只展示原型的支付状态，不把退款核查信息放进标题、悬浮或辅助阅读属性。
  const rows = [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)].filter(match => match[1].includes('<td'))
  assert.equal(rows.length, items.length)
  rows.forEach((row, i) => {
    const payment = [...row[1].matchAll(/<td([^>]*)>(.*?)<\/td>/gs)][11]
    const state = labels.paymentStatus[items[i].paymentStatus]
    assert.equal(payment[2].replace(/<[^>]*>/g, '').trim(), state)
    assert.doesNotMatch(payment[1] + payment[2], /title=|aria-label=/)
  })
  cells.forEach(([, cell], index) => assert.match(cell.replace(/<[^>]*>/g, '').trim(), samples[index][2]))
})

test('订单操作区与五项筛选对应原型，待审订单不增加筛选和办理链接，销售折扣单独授权', async t => {
  const { vite, staff } = await orderViews(t)
  const { default: Orders } = await vite.ssrLoadModule('/src/pages/Orders.vue')
  const render = async orders => {
    const app = createSSRApp(Orders)
    app.provide(routeLocationKey, { meta: { title: '订单列表' } })
    app.mixin({ serverPrefetch() {
      if (this.$options.__name !== 'Orders') return
      const state = this.$.setupState
      state.table = { stats: { pendingReviewOrderCount: orders, pendingReviewCount: orders }, items: [], total: 0, page: 1, size: 10 }
    } })
    return renderToString(app)
  }
  staff.value.permissions = { orders: 'ALL', 'orders.afterSale': 'ALL', 'orders.cashRules': 'ALL',
    'orders.accountRules': 'ALL', 'orders.export': 'ALL' }
  const html = await render(0)
  assert.match(html, /toolbar-title.*OPERATIONS · 操作区.*⇩.*导出订单.*🎁.*现金折扣定期配置.*⚙.*账期规则和合同模块配置/s)
  assert.deepEqual([...html.matchAll(/<label[^>]*class="field"[^>]*>\s*<span[^>]*>([^<]+)<\/span>/g)].map(m => m[1]),
    ['订单号 / 俱乐部 / 用户', '支付方式', '支付状态', '订单状态', '下单日期'])
  assert.doesNotMatch(html, /售后审核|sales-tip/)
  staff.value.permissions['orders.afterSaleReview'] = 'ALL'
  const withReview = await render(1)
  assert.doesNotMatch(withReview, /售后审核|售后待审核|仅看待审核订单|张售后单待审核/)
  assert.equal([...withReview.matchAll(/<label[^>]*class="field"/g)].length, 5)
  staff.value.permissions = { orders: 'ALL', 'orders.priceAdjust': 'ALL' }
  const sales = await render(1)
  assert.match(sales, /sales-tip.*当前授权档位/s)
  assert.doesNotMatch(sales, /售后审核|现金折扣定期配置|账期规则和合同模块配置|9.5–9.9/)
})

test('售后按成交箱规和实际交接记录展示，缺失成交单位不猜测', () => {
  const item = { itemKind: 'SALE', quantity: 12, saleUnitName: '盒',
    sale: { unit: 'CASE', unitName: '箱', packQty: 6, unitPrice: 30, quantity: 2 } }
  assert.equal(orderQuantity(item, 6), '1 箱')
  assert.equal(orderQuantity(item, 5), '5 盒')
  assert.equal(orderQuantity(undefined, 1), '1（基础数量）')
  assert.equal(orderQuantity(item, null), '—')
  const sale = { lines: [{ itemKind: 'SALE', orderItemId: '11' }], shipping: [
    { eventType: 'EXCHANGE_SHIP', mode: 'EXPRESS', carrier: '联调快递', trackingNo: 'TEST1', itemKind: 'SALE', orderItemId: '11' },
    { eventType: 'EXCHANGE_SHIP', mode: 'EXPRESS', trackingNo: 'TEST2', itemKind: 'GIFT', orderItemId: '11' },
  ] }
  assert.deepEqual(saleShipping(sale), [{ label: '换货补发', text: '快递 · 联调快递 · TEST1' }])
})
