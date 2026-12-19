import test from 'node:test'
import assert from 'node:assert/strict'
import { cashRuleDraft, coveredCities, openCashRule, toggleProvince } from '../src/views/cashRuleForm.ts'
import { salesChoices, salesRateText } from '../src/views/orderSales.ts'

const beijing = { code: '110000', name: '北京市', children: [{ code: '110100', name: '北京市' }] }
const henan = { code: '410000', name: '河南省', children: [
  { code: '410100', name: '郑州市' }, { code: '410300', name: '洛阳市' },
] }
const regions = [beijing, henan]

function example() {
  return { ...openCashRule(), ruleName: '俱乐部冬季器材折扣', validFrom: '2026-12-16T07:10:00', validTo: '2026-12-31T23:59:59' }
}

test('新增默认不授权销售调价，服务端生成编号并控制启用，时间由北京时间转 UTC', () => {
  assert.deepEqual(cashRuleDraft(example(), []), {
    ruleName: '俱乐部冬季器材折扣', minOrderAmount: 5000, discountRateBps: 10000,
    validFrom: '2026-12-15T23:10:00.000Z', validTo: '2026-12-31T15:59:59.000Z',
    salesMinRateBps: null, salesMaxRateBps: null, provinceCodes: [], cityCodes: [],
  })
})

test('允许手输 9.1 折及 1 到 10 的整十分位，拒绝越界、颠倒和过细精度', () => {
  const draft = (salesMin, salesMax) => cashRuleDraft({ ...example(), salesEnabled: true, salesMin, salesMax }, [])
  assert.equal(draft(9.1, 9.9).salesMinRateBps, 9100)
  assert.equal(draft(1, 10).salesMaxRateBps, 10000)
  assert.equal(draft(9.9, 9.9).salesMinRateBps, 9900)
  for (const values of [[0.9, 9.9], [1, 10.1], [9.3, 9.21], [9.4, 9.3], ['', 9.9], ['', ''], [9.55, 9.9]]) {
    assert.throws(() => draft(...values), /折扣/)
  }
})

test('新建销售授权必须填写名称、有效起止时间和正数门槛', () => {
  for (const patch of [{ ruleName: '  ' }, { minOrderAmount: 0 }, { validTo: '' }, { validFrom: '' }, { validTo: '2026-12-16T07:10:00' }]) {
    assert.throws(() => cashRuleDraft({ ...example(), salesEnabled: true, salesMin: 8.2, salesMax: 9.4, ...patch }, []))
  }
})

test('旧自动优惠和长期规则可原样编辑保存，不意外授予销售调价', () => {
  const initial = {
    ...cashRuleDraft(example(), []), ruleCode: 'CD001', minOrderAmount: 0, validTo: null,
    discountRateBps: 8000, salesMinRateBps: null, salesMaxRateBps: null,
  }
  assert.deepEqual(cashRuleDraft(openCashRule(initial), []), initial)
})

test('按省多选默认覆盖各自城市，增删省份时保留其他省份已调整的子集，切回全国提交空数组', () => {
  const editor = { ...example(), area: 'PROVINCE' }
  const draft = () => cashRuleDraft(editor, regions)
  assert.throws(draft, /省份/)
  toggleProvince(editor, henan)
  assert.deepEqual(draft().cityCodes, ['410100', '410300'])
  editor.selectedCities = ['410300']
  toggleProvince(editor, beijing)
  assert.deepEqual(coveredCities(editor, regions).map(city => city.name), ['郑州市', '洛阳市', '北京市'])
  assert.deepEqual(draft().cityCodes, ['110100', '410300'])
  toggleProvince(editor, henan)
  assert.deepEqual(draft().cityCodes, ['110100'])
  editor.selectedCities = []
  assert.throws(draft, /城市/)
  editor.selectedCities = null
  assert.deepEqual(draft().cityCodes, ['110100'])
  editor.area = 'NATIONWIDE'
  assert.deepEqual(draft().provinceCodes, [])
  assert.deepEqual(draft().cityCodes, [])
})

test('只选部分城市可回显，地区缺失不能误扩到全省，历史空城市列表按省展开', () => {
  const source = { ...cashRuleDraft(example(), []), ruleCode: 'CD81', provinceCodes: ['410000'], cityCodes: ['410300'] }
  const editor = openCashRule(source)
  assert.deepEqual(cashRuleDraft(editor, regions), source)
  assert.throws(() => cashRuleDraft(editor, [beijing]), /省份/)
  assert.throws(() => cashRuleDraft(editor, [{ ...henan, children: henan.children.slice(0, 1) }]), /城市/)
  assert.deepEqual(cashRuleDraft(openCashRule({ ...source, cityCodes: [] }), regions).cityCodes, ['410100', '410300'])
})

test('销售只能选已授权报价，重叠或不连续的报价不能误报可选区间', () => {
  const order = {
    order: { settlementMode: 'CASH', paymentStatus: 'UNPAID' },
    amounts: { goodsAmount: 5000 },
    salesDiscount: { eligible: true, options: [9100, 9900, 9700, 9500, 9500, 10000].map((rateBps, i) => ({
      rateBps, ruleId: String(i), previewPayableAmount: rateBps / 2,
    })) },
  }
  assert.equal(salesRateText(salesChoices(order).options), '9.1、9.5、9.7、9.9、10 折')
  order.salesDiscount.options.length = 1
  assert.equal(salesRateText(salesChoices(order).options), '9.1 折')
  assert.equal(salesRateText([2100,2200,2300,2500].map(rateBps => ({ rateBps }))), '2.1～2.3、2.5 折')
})

test('单独配置自动折扣时不授予销售调价权限，再启用时校验门槛和期限', () => {
  const editor = { ...example(), salesEnabled: false, automaticRate: 8.125, minOrderAmount: 0, validTo: '' }
  const draft = cashRuleDraft(editor, [])
  assert.equal(draft.discountRateBps, 8125)
  assert.equal(draft.salesMinRateBps, null)
  assert.equal(draft.salesMaxRateBps, null)
  editor.salesEnabled = true
  assert.throws(() => cashRuleDraft(editor, []), /结束时间/)
})

test('按实际基点精度保存活动力度，不能静默四舍五入或把空输入写作零', () => {
  const draft = automaticRate => cashRuleDraft({ ...example(), automaticRate }, [])
  for (const rate of [0.001, 1.001, 8.125, 10]) assert.equal(draft(rate).discountRateBps, Math.round(rate * 1000))
  for (const rate of [0, '', 9.0001, 10.001, NaN, Infinity]) assert.throws(() => draft(rate), /自动折扣/)
  assert.throws(() => cashRuleDraft({ ...example(), minOrderAmount: 0.009 }, []), /最低消费/)
  assert.throws(() => cashRuleDraft({ ...example(), salesEnabled: true }, []), /折扣/)
})
