import assert from 'node:assert/strict'
import test from 'node:test'
import { newRequestKey } from '../src/api/http.ts'
import {
  formatOrderAmount, formatOrderDiscount, formatRefundAmount, invoiceStatusCode, itemPricing, itemReturn, loadOrderLabels, orderLabels, shippingWarehouses, statusText,
} from '../src/api/orderDisplay.ts'
import { canceledOrderCount, deleteOrder, exportOrders, getOrder, getOrderList, getOrders, orderTabMatches, pendingReviews, saveOrderPrice } from '../src/api/orders.ts'
import {
  riskStage, confirmContractTemplate, daysUntilDue, deleteCashRule, getOrderContract, publishContractTemplate, saveAccountRules,
  saveCashRule, setCashRuleEnabled, validateTerms, saveRisk,
} from '../src/api/orderSettings.ts'

test('详情按成交单位配套展示数量和单价，历史明细和不完整快照只显示基础数量', () => {
  const item = { itemKind: 'SALE', quantity: 24, saleUnitName: '件', unitPrice: 10 }
  const sale = { unit: 'CASE', unitName: '箱', quantity: 2, unitPrice: 120 }
  const cases = { quantity: '2 箱', unitPrice: 120, baseUnitPrice: 10, note: '折合 24 件' }
  assert.deepEqual(itemPricing({ ...item, sale }), cases)
  const gift = { itemKind: 'GIFT', quantity: 6, saleUnitName: '件', unitPrice: 0 }
  assert.deepEqual(itemPricing({ ...gift, sale: { ...sale, packQty: 6, quantity: 1, unitPrice: 0 } }),
    { quantity: '1 箱', unitPrice: 0, baseUnitPrice: 0, note: '折合 6 件' })
  assert.equal(itemPricing({ ...gift, sale: { ...sale, packQty: 12, quantity: 1, unitPrice: 0 } }).note, '基础数量')
  assert.deepEqual(itemPricing({ ...item, sale: { ...sale, unitName: null } }), cases)
  assert.deepEqual(itemPricing({ ...item, sale: { unit: 'SINGLE', unitName: '支', quantity: 24, unitPrice: 10 } }),
    { quantity: '24 支', unitPrice: 10, note: '' })
  for (const row of [
    item, { ...item, sale: null }, { ...item, sale: { ...sale, unitPrice: null } },
    { ...item, sale: { ...sale, quantity: null } }, { ...item, itemKind: 'GIFT', sale },
  ]) {
    assert.deepEqual(itemPricing(row), { quantity: '24 件', unitPrice: 10, note: '基础数量' })
  }
})

test('订单页分开查询支付方式、实际支付状态和履约状态，原放行阶段仍可单独传入', async (t) => {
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
    paymentStatus: 'UNPAID',
    displayStatus: 'PENDING_OUTBOUND',
    orderDate: '2026-12-15',
  }
  assert.deepEqual(await getOrders(filters, 2, 20), page)
  assert.deepEqual(await getOrders({ keyword: ' ', orderDate: '' }, 1, 20), page)
  assert.deepEqual(await getOrder('ORD /中文'), orderDetails)
  await getOrders({ paymentStage: 'RELEASED' }, 1, 20)
  await getOrders({ paymentStatus: 'CANCELED' }, 1, 20)
  assert.equal(seen[0].pathname, '/api/admin/v1/trade/orders')
  assert.deepEqual(Object.fromEntries(seen[0].searchParams), { ...filters, keyword: '订单 / 测试', page: '2', size: '20' })
  assert.deepEqual(Object.fromEntries(seen[1].searchParams), { page: '1', size: '20' })
  assert.equal(seen[2].pathname, '/api/admin/v1/trade/orders/ORD%20%2F%E4%B8%AD%E6%96%87')
  assert.deepEqual(Object.fromEntries(seen[3].searchParams), { paymentStage: 'RELEASED', page: '1', size: '20' })
  assert.deepEqual(Object.fromEntries(seen[4].searchParams), { paymentStatus: 'CANCELED', page: '1', size: '20' })
})

test('订单、账期和发票字典合并读取，履约和明细使用各自标签，缺失值不回退到旧的展示状态', async t => {
  const options = labels => Object.entries(labels).map(([code, label], sortOrder) => ({ code, label, sortOrder }))
  const records = {
    finance_invoice_status: options({ NOT_APPLIED: '尚未申请', PENDING: '等待财务开票', ISSUED: '已出票' }),
    finance_invoice_business_type: options({ MERCHANT_ORDER: '订单销项' }),
    finance_invoice_type: options({ VAT_NORMAL: '普票', VAT_SPECIAL: '专票' }),
    trade_credit_rule_type: options({ COD: '货到付款', CASH: '现金即时支付', CREDIT: '信用账期' }),
    trade_credit_due_status: options({ NOT_DUE: '账期内', OVERDUE: '超过到期日', SETTLED: '账款已结清' }),
    trade_credit_risk_basis: options({ OVERDUE: '逾期天数', AGING: '账龄天数' }),
    trade_contract_template_status: options({ DRAFT: '等待发布', ACTIVE: '执行中', RETIRED: '已退役' }),
    trade_order_contract_status: options({ PENDING: '等待签约' }),
    trade_order_status: options({ PENDING_OUTBOUND: '订单待出库', PARTIAL_OUTBOUND: '部分出库', PENDING_SIGN: '订单待签收', COMPLETED: '已完成' }),
    trade_order_pay_mode: options({ CASH: '现金支付', CREDIT: '账期结算' }),
    trade_order_payment_status: options({ UNPAID: '待结清', PAID: '已结清', CANCELED: '已取消' }),
    trade_order_item_status: options({ PENDING_OUTBOUND: '商品待出库', PENDING_SIGN: '商品待签收', SIGNED: '已签收', PENDING_AFTER_SALE: '待售后', AFTER_SALE_COMPLETED: '已售后' }),
  }
  const calls = []
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    const url = new URL(path, 'http://localhost')
    calls.push([init.method ?? 'GET', url.pathname, Object.fromEntries(url.searchParams)])
    return Response.json(records)
  })
  const labels = await loadOrderLabels()
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].slice(0, 2), ['GET', '/api/admin/v1/system/dicts'])
  const requested = calls[0][2].codes.split(',')
  assert.equal(requested.length, 30)
  assert.equal(new Set(requested).size, 30)
  for (const code of [...Object.keys(records), 'trade_cash_rule_status', 'trade_cash_region_mode', 'trade_order_price_action']) {
    assert.ok(requested.includes(code))
  }
  assert.equal(statusText(labels.invoiceStatus, 'PENDING'), '等待财务开票')
  assert.equal(statusText(labels.creditRuleType, 'COD'), '货到付款')
  assert.equal(statusText(labels.creditDueStatus, 'SETTLED'), '账款已结清')
  assert.equal(statusText(labels.templateStatus, 'DRAFT'), '等待发布')
  assert.equal(statusText(labels.templateStatus, 'ACTIVE'), '执行中')
  assert.equal(statusText(labels.riskBasis, 'OVERDUE'), '逾期天数')
  assert.equal(statusText(labels.contractStatus, 'PENDING'), '等待签约')
  assert.equal(statusText(labels.invoiceBusiness, 'MERCHANT_ORDER'), '订单销项')
  assert.equal(statusText(labels.invoiceType, 'VAT_SPECIAL'), '专票')
  for (const code of [null, undefined, 'NOT_APPLIED']) {
    assert.equal(statusText(labels.invoiceStatus, invoiceStatusCode(code)), '尚未申请')
  }
  assert.equal(statusText(labels.invoiceStatus, invoiceStatusCode('ISSUED')), '已出票')
  assert.equal(statusText(labels.invoiceStatus, invoiceStatusCode('BLOCKED')), '—')
  assert.deepEqual(Object.keys(labels.orderStatus), ['PENDING_OUTBOUND', 'PARTIAL_OUTBOUND', 'PENDING_SIGN', 'COMPLETED'])
  assert.equal(statusText(labels.orderStatus, 'PENDING_SIGN'), '订单待签收')
  assert.equal(statusText(labels.itemStatus, 'PENDING_SIGN'), '商品待签收')
  assert.equal(statusText(labels.itemStatus, 'AFTER_SALE_COMPLETED'), '已售后')
  assert.equal(statusText(labels.payMode, 'CREDIT'), '账期结算')
  assert.equal(statusText(labels.paymentStatus, 'UNPAID'), '待结清')
  for (const value of [null, 'PENDING_AUTHORIZATION', 'PENDING_PAYMENT', 'CANCELED', 'SIGNED', 'constructor']) {
    assert.equal(statusText(labels.orderStatus, value), '—')
  }
  assert.equal(statusText(orderLabels({}).paymentStatus, 'PAID'), '—')
  assert.equal(statusText(undefined, 'OVERDUE'), '—')
})

test('order display preserves zero and unknown amounts', () => {
  assert.equal(formatOrderAmount(null), '—')
  assert.match(formatOrderAmount(0), /0\.00$/)
  const labels = { NONE: '原价销售' }
  assert.equal(formatOrderDiscount(8000, labels), '8 折')
  assert.equal(formatOrderDiscount(10000, labels), '原价销售')
  assert.equal(formatOrderDiscount(10000, {}), '—')
  assert.equal(formatOrderDiscount(null, labels), '—')
})

test('order mutations send the current version and preserve the provided idempotency key', async (t) => {
  const seen = []
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    seen.push({ path, method: init.method, key: init.headers.get('Idempotency-Key'), body: init.body && JSON.parse(init.body) })
    return init.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({ version: 8 })
  })
  const change = { action: 'APPLY', ruleId: 'QA-01', rateBps: 9500, version: 7 }
  assert.deepEqual(await saveOrderPrice('DD/01', change, 'adjust-key'), { version: 8 })
  assert.equal((await deleteOrder('DD/01', 8, 'delete-key')).status, 204)
  assert.deepEqual(seen, [
    { path: '/api/admin/v1/trade/orders/DD%2F01/price-adjustments', method: 'POST', key: 'adjust-key', body: change },
    { path: '/api/admin/v1/trade/orders/DD%2F01?version=8', method: 'DELETE', key: 'delete-key', body: undefined },
  ])
})

test('普通 HTTP 未提供 randomUUID 时，调价、删除订单和现金折扣操作仍携带合法幂等键', async (t) => {
  const getRandomValues = crypto.getRandomValues.bind(crypto)
  t.mock.getter(globalThis, 'crypto', () => ({ getRandomValues }))
  const keys = []
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    keys.push(init.headers.get('Idempotency-Key'))
    return init.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({})
  })
  const change = { action: 'APPLY', ruleId: 'QA-01', rateBps: 9500, version: 7 }
  const rule = { id: '81', version: 2 }
  const adjustmentKey = newRequestKey()
  await saveOrderPrice('DD01', change, adjustmentKey)
  await saveOrderPrice('DD01', change, adjustmentKey)
  await deleteOrder('DD01', 8, newRequestKey())
  await saveCashRule({ ruleName: '器材优惠', salesMinRateBps: 9100, salesMaxRateBps: 9700 }, newRequestKey())
  await setCashRuleEnabled(rule, false, newRequestKey())
  await deleteCashRule(rule, newRequestKey())
  assert.equal(keys.length, 6)
  assert.equal(keys[0], keys[1])
  assert.equal(new Set(keys).size, 5)
  for (const key of keys) assert.match(key, /^[0-9a-f]{32}$/)
})

test('cash rules, account rules and contract publication use their independent endpoints', async (t) => {
  const seen = []
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    seen.push([path, init.method, init.headers.get('Idempotency-Key'), init.body && JSON.parse(init.body)])
    return Response.json({})
  })
  const cash = {
    ruleName: '器材优惠', provinceCodes: ['410000'], cityCodes: ['410300'], minOrderAmount: 190,
    validFrom: '2026-12-18T16:00:00Z', validTo: '2026-12-31T15:59:59Z', salesMinRateBps: 7000, salesMaxRateBps: 8000,
  }
  const rule = { ...cash, ruleCode: 'CD81', id: '81', version: 2 }
  const settings = { version: 3, modes: [{ termCode: 'CASH', name: '现金即时支付', days: 0, enabled: true, preferred: true }] }
  const template = { templateCode: 'CT-03', version: 4 }
  assert.throws(() => saveCashRule({ ...cash, ruleCode: 'CD81' }, 'bad-create'), /生成编号/)
  await saveCashRule(cash, 'cash-create')
  await saveCashRule({ ...cash, ruleCode: 'CD99' }, 'cash-update', rule)
  await setCashRuleEnabled(rule, true, 'cash-status')
  await saveAccountRules(settings.version, settings.modes, 0)
  await confirmContractTemplate(template, '真实合同正文')
  await publishContractTemplate({ ...template, version: 5 }, { versionId: '1234567890123456789' })
  await getOrderContract('DD-08')
  assert.deepEqual(seen, [
    ['/api/admin/v1/trade/order-cash-discount-rules', 'POST', 'cash-create', cash],
    ['/api/admin/v1/trade/order-cash-discount-rules/81', 'PUT', 'cash-update', { ...cash, ruleCode: 'CD81', version: 2 }],
    ['/api/admin/v1/trade/order-cash-discount-rules/81/status', 'PATCH', 'cash-status', { version: 2, enabled: true }],
    ['/api/admin/v1/credit/account-rules', 'PUT', null, settings],
    ['/api/admin/v1/contract/templates/CT-03/versions', 'POST', null, { version: 4, content: '真实合同正文' }],
    ['/api/admin/v1/contract/templates/CT-03/versions/1234567890123456789/publication', 'POST', null, { version: 5 }],
    ['/api/admin/v1/trade/orders/DD-08/contract', undefined, null, undefined],
  ])
})

test('按逾期或账龄分段，90天评估只看逾期，北京时间跨天正确', async () => {
  const risk = { basis: 'OVERDUE', basisConfirmed: true, stageOneDays: 45, stageTwoDays: 60 }
  assert.deepEqual([0, -1, -44, -45, -59, -60, -89, -90].map(r => riskStage(risk, r, 100)),
    ['NOT_DUE', 'OVERDUE', 'OVERDUE', 'FOLLOW_UP', 'FOLLOW_UP', 'CONTROL', 'CONTROL', 'LEGAL_REVIEW'])
  assert.equal(riskStage({ ...risk, basis: 'AGING' }, -20, 90), 'CONTROL')
  assert.equal(riskStage(risk, NaN, 20), null)
  for (const [stageOneDays, stageTwoDays] of [[0, 60], [45, 45], [45, 90], [1.5, 27]]) {
    await assert.rejects(saveRisk(1, { ...risk, stageOneDays, stageTwoDays }), /风险天数/)
  }
  assert.ok(Number.isNaN(daysUntilDue('2026-02-30')))
  assert.ok(Number.isNaN(daysUntilDue('')))
  assert.equal(daysUntilDue('2028-02-29', new Date('2028-02-28T16:01:00Z')), 0)
  assert.equal(daysUntilDue('2026-12-15', new Date('2026-12-14T16:01:00Z')), 0)
  assert.equal(daysUntilDue('2026-12-15', new Date('2026-12-14T15:59:00Z')), 1)
})

test('支付方式默认项须启用，信用账期不可重复，天数含1和30，货到付款独立', () => {
  const term = days => ({ name: days + '天账期', days, enabled: true })
  const cash = { ...term(0), termCode: 'CASH' }
  const cod = { ...term(7), termCode: 'COD' }
  assert.doesNotThrow(() => validateTerms([cash, cod, term(1), term(7), term(30)], 2))
  for (const days of [0, 31, 1.5]) assert.throws(() => validateTerms([cash, term(days)], 0), /1至30/)
  assert.throws(() => validateTerms([cash, term(7), term(7)], 0), /重复/)
  assert.throws(() => validateTerms([{ ...cash, enabled: false }, cod], 0), /默认/)
  assert.throws(() => validateTerms([{ ...cash, days: 5 }], 0), /0天/)
})

test('发货仓展示后端返回的多仓顺序，无仓历史单统一显示短横线', () => {
  for (const value of [null, undefined, [], ['  ']]) assert.deepEqual(shippingWarehouses(value), ['-'])
  assert.deepEqual(shippingWarehouses(['洛阳仓', '', '总部仓']), ['洛阳仓', '总部仓'])
  assert.deepEqual(shippingWarehouses([' 总部一仓 ', '洛阳配送中心', '总部一仓', '洛阳配送中心 ']), ['总部一仓', '洛阳配送中心'])
})

test('订单页每页十条，基础筛选统计不受当前分组影响，导出和列表复用同一查询', async t => {
  const requests = []
  const base = { keyword: '示例', orderDate: '2026-01-01', displayStatus: 'PENDING_SIGN' }
  const tab = { mode: 'CREDIT', paymentStatus: 'PAID' }
  const grouped = { ...base, settlementMode: 'CREDIT', paymentStatus: 'PAID' }
  t.mock.method(globalThis, 'fetch', async path => {
    const params = Object.fromEntries(new URL(path, 'http://localhost').searchParams)
    requests.push(params)
    const count = params.paymentStatus === 'PAID' ? 12 : 32
    return Response.json({ total: count, size: +params.size, page: +params.page, stats: { orderCount: count, releasedCreditOrderCount: 12 } })
  })
  const view = await getOrderList(base, tab, 2)
  assert.equal(view.result.total, 12)
  assert.equal(view.tabStats.orderCount, 32)
  assert.equal(view.tabStats.releasedCreditOrderCount, 12)
  assert.deepEqual(view.query, grouped)
  assert.deepEqual(requests, [
    { ...grouped, page: '2', size: '10' },
    { ...base, page: '1', size: '1' },
  ])
  requests.length = 0
  assert.equal((await getOrderList(grouped, {}, 3)).result.page, 2)
  assert.deepEqual(requests, [
    { ...grouped, page: '3', size: '10' },
    { ...grouped, page: '2', size: '10' },
  ])
  assert.equal(orderTabMatches(grouped, tab), true)
  assert.equal(orderTabMatches({ settlementMode: 'CASH' }, tab), false)
  await assert.rejects(getOrderList({ paymentStatus: 'CANCELED' }, tab, 1), /筛选条件/)
  assert.equal(requests.length, 2)
})

test('已取消按同一范围的支付三态计算，缺项和无效统计不能当作零', () => {
  const stats = { orderCount: 21, pendingPaymentOrderCount: 11, paidOrderCount: 6 }
  assert.equal(canceledOrderCount(stats), 4)
  assert.equal(canceledOrderCount({ ...stats, orderCount: 17 }), 0)
  for (const bad of [undefined, {}, { ...stats, orderCount: 16 }, { ...stats, paidOrderCount: -1 },
    { ...stats, paidOrderCount: null }, { ...stats, pendingPaymentOrderCount: 1.5 }]) {
    assert.equal(canceledOrderCount(bad), undefined)
  }
})

test('已取消分组同时查询两种支付方式，可按方式缩小范围，导出沿用同一条件', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async path => {
    const url = new URL(path, 'http://localhost')
    const params = Object.fromEntries(url.searchParams)
    calls.push([url.pathname, params])
    if (url.pathname.endsWith('/export')) return Response.json({})
    const canceled = params.paymentStatus === 'CANCELED'
    const total = canceled ? 11 : 21
    return Response.json({ total, page: +params.page, size: +params.size, items: [],
      stats: { orderCount: total, pendingPaymentOrderCount: canceled ? 0 : 8, paidOrderCount: canceled ? 0 : 2 } })
  })
  const tab = { paymentStatus: 'CANCELED' }
  const path = '/api/admin/v1/trade/orders'
  for (const base of [{}, { settlementMode: 'CASH' }, { settlementMode: 'CREDIT', displayStatus: 'COMPLETED' }]) {
    const { tabStats, query } = await getOrderList(base, tab, 2)
    assert.equal(canceledOrderCount(tabStats), 11)
    await assert.rejects(exportOrders(query), /订单 Excel/)
    assert.deepEqual(calls.splice(0), [
      [path, { ...base, ...tab, page: '2', size: '10' }], [path, { ...base, page: '1', size: '1' }],
      [path + '/export', { ...base, ...tab }],
    ])
  }
  await getOrderList(tab, tab, 1)
  assert.deepEqual(calls.splice(0), [[path, { ...tab, page: '1', size: '10' }]])
  for (const paymentStatus of ['UNPAID', 'PAID']) {
    await assert.rejects(getOrderList({ paymentStatus }, tab, 1), /筛选条件/)
  }
  assert.deepEqual(calls, [])
})

test('待审核查询、支付分组与导出使用同一范围，末页失效回退，售后单与销售订单分开统计', async t => {
  const calls = []
  const filters = { keyword: '示例', afterSalePendingReview: true }
  const tab = { mode: 'CREDIT', paymentStatus: 'UNPAID' }
  t.mock.method(globalThis, 'fetch', async path => {
    const params = Object.fromEntries(new URL(path, 'http://localhost').searchParams)
    calls.push(params)
    if (!params.page) return Response.json({})
    const total = params.settlementMode ? 1 : 5
    return Response.json({
      items: +params.page === 1 ? [{ pendingReviewCount: 2 }] : [], page: +params.page, size: +params.size, total,
      stats: { orderCount: total, pendingReviewOrderCount: total, pendingReviewCount: total + 1 },
    })
  })
  const { result, query, tabStats } = await getOrderList(filters, tab, 2)
  assert.equal(result.page, 1)
  assert.deepEqual(pendingReviews(result.stats), { orders: 1, cases: 2 })
  assert.deepEqual(pendingReviews(tabStats), { orders: 5, cases: 6 })
  await assert.rejects(exportOrders(query), /订单 Excel/)
  const base = { keyword: '示例', afterSalePendingReview: 'true' }
  const filtered = { ...base, settlementMode: 'CREDIT', paymentStatus: 'UNPAID' }
  assert.deepEqual(calls, [
    { ...filtered, page: '2', size: '10' }, { ...base, page: '1', size: '1' },
    { ...filtered, page: '1', size: '10' }, filtered,
  ])
})

test('旧服务缺待审统计、忽略待审条件或混入非待审行时拒绝展示筛选结果', async t => {
  const filters = { afterSalePendingReview: true }
  const stats = { pendingReviewOrderCount: 1, pendingReviewCount: 1 }
  const empty = { pendingReviewOrderCount: 0, pendingReviewCount: 0 }
  assert.equal(pendingReviews({}), undefined)
  assert.deepEqual(pendingReviews(empty), { orders: 0, cases: 0 })
  const pages = [
    { stats: {}, items: [] }, { stats: empty, items: [{ pendingReviewCount: 0 }] },
    { stats, items: [{}] }, { stats, items: [{ pendingReviewCount: 0 }] },
  ]
  t.mock.method(globalThis, 'fetch', async () => Response.json({ page: 1, total: 1, size: 10, ...pages.shift() }))
  for (let i = pages.length; i > 0; i--) await assert.rejects(getOrderList(filters, {}, 1), /待审核范围/)
})

test('逐笔退款使用实际币种，未知币种和无效金额不回填人民币或零', () => {
  for (const amount of [0, 0.01, 18.8, 12345.67]) {
    assert.equal(formatRefundAmount(amount, 'CNY'), formatOrderAmount(amount))
  }
  assert.match(formatRefundAmount(18.8, 'CNY'), /^[¥￥]18\.80$/)
  assert.match(formatRefundAmount(12345.67, 'CNY'), /^[¥￥]12,345\.67$/)
  assert.equal(formatRefundAmount(NaN, 'CNY'), '-')
  assert.equal(formatRefundAmount(10, 'CN'), '-')
  assert.match(formatRefundAmount(2.25, 'USD'), /^USD\s*2\.25$/)
  assert.equal(formatRefundAmount(10, ''), '-')
  assert.equal(formatRefundAmount(null, 'CNY'), '-')
})

test('切换分组时列表和统计请求一起取消，过时数据不能再触发末页回查', async t => {
  const controller = new AbortController()
  const requests = []
  t.mock.method(globalThis, 'fetch', async (path, { signal }) => {
    requests.push([path, signal])
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  })
  const pending = getOrderList({}, { mode: 'CASH', paymentStatus: 'UNPAID' }, 2, controller.signal)
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(requests.length, 2)
  for (const [, signal] of requests) assert.equal(signal, controller.signal)
})

test('列表和明细导出拒绝伪成功的 JSON、空工作簿和错误文件，单笔只传订单号', async t => {
  const xlsx = { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
  const responses = [Response.json({}), new Response(null, { headers: xlsx }), new Response('error', { headers: xlsx })]
  const requests = []
  t.mock.method(globalThis, 'fetch', async path => {
    requests.push(Object.fromEntries(new URL(path, 'http://localhost').searchParams))
    return responses.shift()
  })
  await assert.rejects(exportOrders({ keyword: ' 试单 ', paymentStatus: 'UNPAID' }), /订单 Excel/)
  await assert.rejects(exportOrders({}, 'DD/01'), /订单 Excel/)
  await assert.rejects(exportOrders({}), /订单 Excel/)
  assert.deepEqual(requests, [{ keyword: '试单', paymentStatus: 'UNPAID' }, { orderNo: 'DD/01' }, {}])
})

test('退货按成交行核收基础件数，整箱换算，赠品和缺凭据不推断', () => {
  const item = { itemKind: 'SALE', quantity: 2, saleUnitName: '盒', returnedQty: 1 }
  assert.deepEqual(itemReturn(item), { label: '部分退货', note: '购买 2 盒 · 已退 1 盒' })
  assert.equal(itemReturn({ ...item, returnedQty: 2 }).label, '全部退货')
  for (const returnedQty of [null, undefined, -1, 0, 1.5, 3]) assert.equal(itemReturn({ ...item, returnedQty }), null)
  assert.equal(itemReturn({ ...item, itemKind: 'GIFT' }), null)
  const boxes = { ...item, quantity: 24, sale: { unit: 'CASE', unitName: '箱', quantity: 2, packQty: 12, unitPrice: 99 } }
  assert.equal(itemReturn({ ...boxes, returnedQty: 12 }).note, '购买 2 箱 · 已退 1 箱')
  assert.equal(itemReturn({ ...boxes, returnedQty: 7 }).note, '购买 2 箱 · 已退 7 盒')
})
