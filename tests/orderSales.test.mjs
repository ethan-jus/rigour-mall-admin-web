import assert from 'node:assert/strict'
import test from 'node:test'
import { canOpenOrder, canOutputOrder, rateKey, salesChange, salesChoices } from '../src/views/orderSales.ts'
import { printFields } from '../src/views/orderPrint.ts'

const option = {
  ruleId: '427', ruleCode: 'CD-001', ruleName: '俱乐部满额', rateBps: 9500,
  minOrderAmount: 1000, previewPayableAmount: 960,
}

function order() {
  return {
    order: { orderNo: 'DD01', version: 3, settlementMode: 'CASH', paymentStatus: 'UNPAID', displayStatus: null },
    amounts: { goodsAmount: 1000, payableAmount: 810, freightAmount: 10, discountAmount: 200 },
    salesDiscount: { currentRateBps: 8000, eligible: true, canRestore: false, options: [option] },
  }
}

test('订单编辑、销售折扣和打印分别核对员工权限及本单授权', () => {
  const all = () => true
  const view = code => code === 'orders'
  const actions = ['VIEW_ORDER', 'EXPORT_ORDER', 'EDIT_ORDER']
  assert.ok(canOpenOrder('edit', actions, all))
  assert.ok(!canOpenOrder('discount', actions, all))
  assert.ok(!canOpenOrder('edit', ['VIEW_ORDER', 'SET_SALES_DISCOUNT'], all))
  assert.ok(!canOpenOrder('discount', ['VIEW_ORDER', 'SET_SALES_DISCOUNT'], view))
  assert.ok(!canOpenOrder('edit', actions, view))
  assert.ok(canOutputOrder(actions, all))
  assert.ok(!canOutputOrder(['VIEW_ORDER'], all))
  assert.ok(!canOutputOrder(['EXPORT_ORDER'], all))
  assert.ok(!canOutputOrder(actions, view))
})

test('折前金额达到门槛时可按服务端报价覆盖 8 折，价格包含运费，不提交应付金额', () => {
  const data = order()
  const key = rateKey(option)
  assert.deepEqual(salesChange(data, key, ' 销售确认 '), {
    payable: 960,
    body: { version: 3, action: 'APPLY', ruleId: '427', rateBps: 9500, reason: '销售确认' },
  })
  assert.equal(salesChange(data, 'keep', '').body, undefined)
  assert.equal(salesChange(data, 'restore', '').body, undefined)
  data.amounts.goodsAmount = 999.99
  assert.equal(salesChange(data, key, '').body, undefined)
})

test('调整活动授权不改已有应付，手动预览仅生成待保存的改价请求', () => {
  const data = order()
  data.amounts = { goodsAmount: 190, payableAmount: 152, freightAmount: 0, discountAmount: 38 }
  const revised = { ...option, ruleCode: 'CD427', minOrderAmount: 190, rateBps: 9100, previewPayableAmount: 172.9 }
  data.salesDiscount.options = [revised]
  const original = structuredClone(data)
  assert.deepEqual(salesChange(data, 'keep', ''), { payable: 152, body: undefined })
  assert.deepEqual(salesChange(data, rateKey(revised), ''), {
    payable: 172.9,
    body: { version: 3, action: 'APPLY', ruleId: '427', rateBps: 9100 },
  })
  assert.deepEqual(data, original)
  data.salesDiscount.options = [{ ...revised, rateBps: 7000, previewPayableAmount: 133 }]
  assert.deepEqual(salesChange(data, rateKey(revised), ''), { payable: 152, body: undefined })
  assert.deepEqual(data.amounts, original.amounts)
})

test('同一授权只展示一次，按接口返回的授权校验 1 至 10 折、步长 0.1', () => {
  const data = order()
  data.salesDiscount.options = [900,1000,7300,9400,9500,9550,9800,9900,10000,10100,'7800'].map(rateBps => ({ ...option, rateBps }))
  const { options, rules } = salesChoices(data)
  assert.deepEqual(options.map(o=>o.rateBps), [1000,7300,9400,9500,9800,9900,10000])
  assert.equal(rules.length, 1)
  assert.equal(salesChange(data, '427:9400', '').body.rateBps, 9400)
  assert.equal(salesChange(data, '427:9300', '').body, undefined)
  data.salesDiscount.options = [{ ...option, previewPayableAmount: null }]
  assert.deepEqual(salesChoices(data).options, [])
})

test('规则停用后仍可恢复下单快照，缺失报价、已支付、已关单或账期均不能提交', () => {
  const data = order()
  data.salesDiscount = { ...data.salesDiscount, canRestore: true, savedRuleCode: option.ruleCode,
    currentRateBps: 9500, originalPayableAmount: 810 }
  data.amounts.payableAmount = 960
  assert.equal(salesChange(data, rateKey(option), '').body, undefined)
  data.salesDiscount.eligible = false
  assert.deepEqual(salesChange(data, 'restore', ''), { payable: 810, body: { version: 3, action: 'RESTORE' } })
  assert.equal(salesChoices(data).options.length, 0)
  for (const update of [{ paymentStatus: 'PAID' }, { paymentStatus: 'CANCELED' }, { closedAt: '2026-12-15T00:00:00Z' }, { settlementMode: 'CREDIT' }]) {
    const invalid = { ...data, order: { ...data.order, ...update } }
    assert.equal(salesChange(invalid, 'restore', '').body, undefined)
  }
  data.salesDiscount.originalPayableAmount = null
  assert.equal(salesChange(data, 'restore', '').body, undefined)
})

const labels = {
  orderStatus: { PENDING_OUTBOUND: '订单待出库' },
  payMode: { CASH: '现金支付', CREDIT: '账期支付' },
  paymentStatus: { UNPAID: '尚未结清', CANCELED: '已取消' },
  itemStatus: { PENDING_OUTBOUND: '明细待出库', AFTER_SALE_COMPLETED: '售后已完成' },
}

test('账期放行不等同于结清，已取消时履约和商品明细都可为空，待出库不授权调价', () => {
  const data = order()
  data.buyerAndShipping = {}
  data.items = [{ productName: '巧粉', quantity: 1, itemStatus: 'PENDING_OUTBOUND' }]
  data.order = { ...data.order, settlementMode: 'CREDIT', displayStatus: 'PENDING_OUTBOUND' }
  const released = printFields(data, labels)
  assert.equal(Object.fromEntries(released.facts)['支付状态'], '尚未结清')
  assert.equal(Object.fromEntries(released.facts)['订单状态'], '订单待出库')
  assert.equal(released.rows[0][released.headers.indexOf('商品状态')], '明细待出库')
  assert.equal(salesChange(data, rateKey(option), '').body, undefined)
  data.order = { ...data.order, settlementMode: 'CASH', paymentStatus: 'PAID' }
  assert.equal(salesChange(data, rateKey(option), '').body, undefined)
  data.order = { ...data.order, paymentStatus: 'CANCELED', displayStatus: null }
  data.items[0].itemStatus = null
  const canceled = printFields(data, labels)
  assert.equal(Object.fromEntries(canceled.facts)['支付状态'], '已取消')
  assert.equal(Object.fromEntries(canceled.facts)['订单状态'], '—')
  assert.equal(canceled.rows[0][canceled.headers.indexOf('商品状态')], '—')
})

test('打印字段仅含已保存的订单信息，不带签名链接、授权信息或未保存报价', () => {
  const fields = printFields({
    ...order(),
    buyerAndShipping: { receiverName: '验收收货人', receiverPhone: '138****0000' },
    items: [{ productName: '中硬皮头', quantity: 2, skuCode: 'QA-TIP', itemStatus: 'AFTER_SALE_COMPLETED', image: { url: 'https://example.invalid/?secret' } }],
    contractFile: { url: 'https://example.invalid/?secret' }, token: 'secret',
  }, labels)
  assert.equal(Object.fromEntries(fields.facts)['订单状态'], '—')
  assert.equal(Object.fromEntries(fields.facts)['支付状态'], '尚未结清')
  assert.equal(fields.rows[0][fields.headers.indexOf('商品状态')], '售后已完成')
  assert.match(fields.title, /DD01/)
  assert.equal(fields.rows[0][0], '中硬皮头')
  assert.match(fields.totals.at(-1)[1],/810\.00/)
  assert.doesNotMatch(JSON.stringify(fields), /secret|960\.00|俱乐部满额/)
})

test('打印与订单详情的优惠扣减方向一致，零额不加减号，缺金额不补零', () => {
  const data = { ...order(), items: [] }
  const discount = () => Object.fromEntries(printFields(data, labels).totals)['优惠金额']
  assert.match(discount(), /^− [¥￥]200\.00$/)
  data.amounts.discountAmount = 0
  assert.match(discount(), /^[¥￥]0\.00$/)
  data.amounts.discountAmount = null
  assert.equal(discount(), '—')
})

test('多页打印预览保留全部订单明细、单位、字典折扣和服务端合计', () => {
  const items = Array.from({ length: 82 }, (_, i) => ({
    productName: '台呢', skuCode: 'SKU' + i, quantity: 1, saleUnitName: '卷', discountRateBps: 10000,
  }))
  const data = { ...order(), items }
  const fields = printFields(data, { ...labels, discountSource: { NONE: '原价销售' } })
  assert.deepEqual(fields.rows.map(row => row[1]), items.map(item => item.skuCode))
  assert.equal(fields.rows[81][fields.headers.indexOf('数量')], '1卷')
  assert.equal(fields.rows[81][fields.headers.indexOf('折扣')], '原价销售')
  assert.match(fields.totals.at(-1)[1], /810\.00/)
})

test('打印整箱成交保留成交和基础单价，赠品、旧快照及多仓逐行核对', () => {
  const line = { itemKind: 'SALE', productName: '体验款', unitPrice: 12, saleUnitName: '件', quantity: 20,
    sale: { unit: 'CASE', quantity: 2, unitPrice: 120, unitName: '箱' },
    warehouseNames: ['一仓', '二仓'], discountRateBps: 9800, subtotal: 235.2 }
  const fields = printFields({
    ...order(), logistics: { warehouseNames: ['一仓', '二仓', '三仓'] },
    items: [line, { ...line, itemKind: 'GIFT', unitPrice: 0, quantity: 1, warehouseNames: ['三仓'], subtotal: 0 },
      { ...line, sale: { ...line.sale, unit: 'PIECE' }, warehouseNames: [] }],
  }, { ...labels, itemKind: { GIFT: '赠送品' } })
  const values = column => fields.rows.map(row => row[fields.headers.indexOf(column)])
  assert.equal(Object.fromEntries(fields.facts)['发货仓'], '一仓、二仓、三仓')
  assert.deepEqual(values('发货仓'), ['一仓、二仓', '三仓', '-'])
  assert.deepEqual(values('数量'), ['2 箱\n折合 20 件', '1件', '20件'])
  assert.match(values('单价')[0], /120\.00\n基础 .*12\.00/)
  assert.match(values('单价')[1], /0\.00\n基础单价/)
  assert.match(values('单价')[2], /12\.00\n基础单价/)
  assert.equal(values('商品名称')[1], '赠送品 · 体验款')
  assert.equal(values('折扣')[0], '9.8 折')
  assert.match(values('小计')[0], /235\.20/)
})

test('支付冲突、退款及缺合同保持实际支付状态，打印不新增内部核验信息', () => {
  const dict = { ...labels, paymentStatus: { PAID: '已支付', UNPAID: '待支付' } }
  const data = { ...order(), items: [] }
  for (const [settlementMode, paymentStatus, paymentWarning] of [
    ['CASH', 'PAID', '缺少有效收款凭据'],
    ['CASH', 'PAID', '已退款'],
    ['CREDIT', 'UNPAID', '账期合同缺失'],
  ]) {
    data.order = { ...data.order, settlementMode, paymentStage: 'RELEASED', paymentStatus, paymentWarning }
    const facts = Object.fromEntries(printFields(data, dict).facts)
    assert.equal(facts['支付状态'], dict.paymentStatus[paymentStatus])
    assert.equal(facts['核查提示'], undefined)
    assert(!Object.values(facts).includes(paymentWarning))
  }
  data.order.paymentWarning = ' '
  const normal = Object.fromEntries(printFields(data, dict).facts)
  assert.equal(normal['支付状态'], '待支付')
  assert.equal(normal['核查提示'], undefined)
})
