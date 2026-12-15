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
    order: { orderNo: 'DD01', version: 3, settlementMode: 'CASH', paymentStatus: 'UNPAID', displayStatus: 'PENDING_PAYMENT' },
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

test('同一授权只展示一次，折扣值限定 9.5 至 9.9 折、步长 0.1', () => {
  const data = order()
  data.salesDiscount.options = [9400,9500,9550,9800,9900,10000].map(rateBps => ({ ...option, rateBps }))
  const { options, rules } = salesChoices(data)
  assert.deepEqual(options.map(o=>o.rateBps), [9500,9800,9900])
  assert.equal(rules.length, 1)
  assert.equal(salesChange(data, '427:9400', '').body, undefined)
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
  for (const update of [{ paymentStatus: 'PAID' }, { displayStatus: 'CLOSED' }, { settlementMode: 'CREDIT' }]) {
    const invalid = { ...data, order: { ...data.order, ...update } }
    assert.equal(salesChange(invalid, 'restore', '').body, undefined)
  }
  data.salesDiscount.originalPayableAmount = null
  assert.equal(salesChange(data, 'restore', '').body, undefined)
})

test('打印字段仅含已保存的订单信息，不带签名链接、授权信息或未保存报价', () => {
  const fields = printFields({
    ...order(),
    buyerAndShipping: { receiverName: '验收收货人', receiverPhone: '138****0000' },
    items: [{ productName: '中硬皮头', quantity: 2, skuCode: 'QA-TIP', image: { url: 'https://example.invalid/?secret' } }],
    contractFile: { url: 'https://example.invalid/?secret' }, token: 'secret',
  })
  assert.match(fields.title, /DD01/)
  assert.equal(fields.rows[0][0], '中硬皮头')
  assert.match(fields.totals.at(-1)[1],/810\.00/)
  assert.doesNotMatch(JSON.stringify(fields), /secret|960\.00|俱乐部满额/)
})
