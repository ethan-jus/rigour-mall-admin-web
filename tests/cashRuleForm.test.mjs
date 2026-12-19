import test from 'node:test'
import assert from 'node:assert/strict'
import { cashRuleDraft, coveredCities, hasSalesRange, openCashRule, toggleProvince } from '../src/views/cashRuleForm.ts'
import { salesChoices, salesRateText } from '../src/views/orderSales.ts'

const beijing = { code: '110000', name: '北京市', children: [{ code: '110100', name: '北京市' }] }
const henan = { code: '410000', name: '河南省', children: [
  { code: '410100', name: '郑州市' }, { code: '410300', name: '洛阳市' },
] }
const regions = [beijing, henan]

function example() {
  return { ...openCashRule(), ruleName: '俱乐部冬季器材折扣', validFrom: '2026-12-16T07:10:00', validTo: '2026-12-31T23:59:59' }
}

test('新增默认全国、5000 元及 9.5 至 9.9 折，服务端生成编号并控制启用，时间由北京时间转 UTC', () => {
  assert.deepEqual(cashRuleDraft(example(), []), {
    ruleName: '俱乐部冬季器材折扣', minOrderAmount: 5000,
    validFrom: '2026-12-15T23:10:00.000Z', validTo: '2026-12-31T15:59:59.000Z',
    salesMinRateBps: 9500, salesMaxRateBps: 9900, provinceCodes: [], cityCodes: [],
  })
})

test('允许手输 9.1 折及 1 到 10 的整十分位，拒绝越界、颠倒和过细精度', () => {
  const draft = (salesMin, salesMax) => cashRuleDraft({ ...example(), salesMin, salesMax }, [])
  assert.equal(draft(9.1, 9.7).salesMinRateBps, 9100)
  assert.equal(draft(7, 8).salesMaxRateBps, 8000)
  assert.equal(draft(1, 10).salesMaxRateBps, 10000)
  assert.equal(draft(9.9, 9.9).salesMinRateBps, 9900)
  for (const values of [[0.9, 9.9], [1, 10.1], [9.3, 9.21], [9.4, 9.3], ['', 9.9], ['', ''], [9.55, 9.9], [9.1, ''], [null, 9.9], [9.1, null], [NaN, 9.1], [7, Infinity]]) {
    assert.throws(() => draft(...values), /折扣/)
  }
})

test('新建销售授权必须填写名称、有效起止时间和正数门槛', () => {
  for (const patch of [{ ruleName: '  ' }, { minOrderAmount: 0 }, { validTo: '' }, { validFrom: '' }, { validTo: '2026-12-16T07:10:00' }]) {
    assert.throws(() => cashRuleDraft({ ...example(), salesMin: 8.2, salesMax: 9.4, ...patch }, []))
  }
})

test('已有销售授权可保留历史零门槛和长期设置，其他记录不得放宽门槛和期限', () => {
  const initial = {
    ...cashRuleDraft(example(), []), ruleCode: 'CD001', minOrderAmount: 0, validTo: null,
    salesMinRateBps: 7100, salesMaxRateBps: 8300,
  }
  assert.deepEqual(cashRuleDraft(openCashRule(initial), []), initial)
  const current = openCashRule({ ...cashRuleDraft(example(), []), ruleCode: 'CD12' })
  assert.throws(() => cashRuleDraft({ ...current, minOrderAmount: 0 }, []), /最低消费/)
  assert.throws(() => cashRuleDraft({ ...current, validTo: '' }, []), /结束时间/)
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

test('既有规则缺少销售范围，编辑时不得默认补齐或沿用过时字段', () => {
  const initial = { ...cashRuleDraft(example(), []), ruleCode: 'CD77', discountRateBps: 8000 }
  const legacy = { ...initial, salesMinRateBps: null, salesMaxRateBps: null }
  const editor = openCashRule(legacy)
  assert.equal(hasSalesRange(legacy), false)
  assert.equal(editor.salesMin, '')
  assert.equal(editor.salesMax, '')
  assert.throws(() => cashRuleDraft(editor, []), /折扣/)
  const draft = cashRuleDraft({ ...editor, salesMin: 7, salesMax: 8 }, [])
  assert.equal(hasSalesRange(draft), true)
  assert.equal(draft.ruleCode, legacy.ruleCode)
  assert.equal(draft.salesMinRateBps, 7000)
  assert.equal(draft.salesMaxRateBps, 8000)
  assert.ok(!('discountRateBps' in draft))
  for (const patch of [{ minOrderAmount: 0 }, { validTo: null }]) {
    const invalid = { ...openCashRule({ ...legacy, ...patch }), salesMin: 7, salesMax: 8 }
    assert.throws(() => cashRuleDraft(invalid, []), /最低消费|结束时间/)
  }
})

test('首次从全国选择省份自动覆盖该省所有城市，再选全国不会沿用省份限制', () => {
  const editor = example()
  assert.equal(editor.area, 'NATIONWIDE')
  toggleProvince(editor, henan)
  assert.equal(editor.area, 'PROVINCE')
  assert.deepEqual(cashRuleDraft(editor, regions).cityCodes, ['410100', '410300'])
  editor.area = 'NATIONWIDE'
  assert.deepEqual(cashRuleDraft(editor, regions).cityCodes, [])
  toggleProvince(editor, beijing)
  assert.deepEqual(cashRuleDraft(editor, regions).cityCodes, ['110100'])
})

test('消费门槛必须是正数且至多两位小数', () => {
  for (const minOrderAmount of [0, -1, 0.009, NaN, Infinity, '']) {
    assert.throws(() => cashRuleDraft({ ...example(), minOrderAmount }, []), /最低消费/)
  }
  assert.equal(cashRuleDraft({ ...example(), minOrderAmount: 0.01 }, []).minOrderAmount, 0.01)
})
