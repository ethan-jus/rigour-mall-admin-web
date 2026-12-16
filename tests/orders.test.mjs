import assert from 'node:assert/strict'
import test from 'node:test'
import { newRequestKey } from '../src/api/http.ts'
import { formatOrderAmount, formatOrderDiscount, invoiceStatusCode, loadOrderLabels, orderLabels, shippingWarehouses, statusText } from '../src/api/orderDisplay.ts'
import { deleteOrder, getOrder, getOrders, saveOrderPrice } from '../src/api/orders.ts'
import {
  accountRuleForOrder, confirmContractTemplate, daysUntilDue, deleteCashRule, getOrderContract, publishContractTemplate, saveAccountRules,
  saveCashRule, setCashRuleEnabled, validateAccountRule, warningTier,
} from '../src/api/orderSettings.ts'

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
    trade_credit_rule_type: options({ A: '台呢设备', B: '快消' }),
    trade_credit_due_status: options({ NOT_DUE: '账期内', OVERDUE: '超过到期日', SETTLED: '账款已结清' }),
    trade_credit_reminder: [
      { code: '3', label: '提前三天' }, { code: '7', label: '提前一周', enabled: false }, { code: '0', label: '关闭提醒' },
    ],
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
  assert.equal(statusText(labels.creditRuleType, 'A'), '台呢设备')
  assert.equal(statusText(labels.creditDueStatus, 'SETTLED'), '账款已结清')
  assert.equal(statusText(labels.templateStatus, 'DRAFT'), '等待发布')
  assert.equal(statusText(labels.templateStatus, 'ACTIVE'), '执行中')
  assert.deepEqual(labels.reminders.map(item => [Number(item.code), item.label]), [[3, '提前三天'], [0, '关闭提醒']])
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
  await saveCashRule({ ruleCode: 'QA-CASH-01' }, newRequestKey())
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
  const cash = { ruleCode: 'QA-CASH-01', provinceCodes: ['410000'], validTo: null, salesMinRateBps: 9500 }
  const rule = { ...cash, id: '81', version: 2 }
  const settings = { version: 3, cashDiscount: 8, accountLimit: 50000, remindDays: 0, rules: [{ code: 'A', days: 30, tiers: [] }] }
  const template = { templateCode: 'CT-03', version: 4 }
  await saveCashRule(cash, 'cash-create')
  await saveCashRule(cash, 'cash-update', rule)
  await setCashRuleEnabled(rule, true, 'cash-status')
  await saveAccountRules({ ...settings, rules: [{ ...settings.rules[0], termCode: 'APR-30' }] })
  await confirmContractTemplate(template, '真实合同正文')
  await publishContractTemplate({ ...template, version: 5 }, { versionId: '1234567890123456789' })
  await getOrderContract('DD-08')
  assert.deepEqual(seen, [
    ['/api/admin/v1/trade/order-cash-discount-rules', 'POST', 'cash-create', cash],
    ['/api/admin/v1/trade/order-cash-discount-rules/81', 'PUT', 'cash-update', { ...cash, version: 2 }],
    ['/api/admin/v1/trade/order-cash-discount-rules/81/status', 'PATCH', 'cash-status', { version: 2, enabled: true }],
    ['/api/admin/v1/credit/account-rules', 'PUT', null, settings],
    ['/api/admin/v1/contract/templates/CT-03/versions', 'POST', null, { version: 4, content: '真实合同正文' }],
    ['/api/admin/v1/contract/templates/CT-03/versions/1234567890123456789/publication', 'POST', null, { version: 5 }],
    ['/api/admin/v1/trade/orders/DD-08/contract', undefined, null, undefined],
  ])
})

test('预警只匹配成交时的账期档位和天数，同天数、历史变更、编码缺失时不猜测', () => {
  const rules = [{ code: 'A', termCode: 'APR-30', days: 30 }, { code: 'B', termCode: 'APR-60', days: 30 }]
  assert.equal(accountRuleForOrder(rules, 'APR-60', 30), rules[1])
  assert.equal(accountRuleForOrder(rules, 'APR-60', 60), undefined)
  assert.equal(accountRuleForOrder(rules, 'A', 30), undefined)
  assert.equal(accountRuleForOrder(rules, null, 30), undefined)
  assert.equal(accountRuleForOrder(rules, 'APR-30', null), undefined)
})

test('account warning assigns boundary days to the stricter tier and uses Beijing dates', () => {
  const rule = { days: 30, tiers: [
    { name: '正常', min: 20, max: 30 },
    { name: '关注', min: 10, max: 20 },
    { name: '高风险', min: 0, max: 10 },
  ] }
  const due = { OVERDUE: '超过到期日' }
  assert.equal(warningTier(rule, 35, due).name, '正常')
  assert.equal(warningTier(rule, 20, due).name, '关注')
  assert.equal(warningTier(rule, 10, due).name, '高风险')
  assert.equal(warningTier(rule, 0, due).name, '高风险')
  assert.equal(warningTier(rule, -1, due).name, '超过到期日')
  assert.equal(daysUntilDue('2026-12-15', new Date('2026-12-14T16:01:00Z')), 0)
  assert.equal(daysUntilDue('2026-12-15', new Date('2026-12-14T15:59:00Z')), 1)
})

test('账期预警与服务端共用 40 字、365 天上限并按实际提交顺序校验', () => {
  const rule = { code: 'A', days: 365, tiers: [
    { name: '正'.repeat(40), min: 2, max: 365, color: '#2F80ED' },
    { name: '关注', min: 1, max: 2, color: '#E9B23C' },
    { name: '预警', min: 0, max: 1, color: '#E8664C' },
  ] }
  assert.doesNotThrow(() => validateAccountRule(rule))
  assert.throws(() => validateAccountRule({ ...rule, tiers: rule.tiers.toReversed() }), /连续覆盖/)
  for (const days of [2, 3, 366]) {
    rule.tiers[0].max = rule.days = days
    if (days === 3) assert.doesNotThrow(() => validateAccountRule(rule))
    else assert.throws(() => validateAccountRule(rule), /3 至 365/)
  }
  rule.tiers[0].max = rule.days = 365
  for (const name of ['正'.repeat(41), '  ']) {
    rule.tiers[0].name = name
    assert.throws(() => validateAccountRule(rule), /最多 40/)
  }
})

test('发货仓展示后端返回的多仓顺序，无仓历史单统一显示短横线', () => {
  for (const value of [null, undefined, [], ['  ']]) assert.deepEqual(shippingWarehouses(value), ['-'])
  assert.deepEqual(shippingWarehouses(['洛阳仓', '', '总部仓']), ['洛阳仓', '总部仓'])
})
