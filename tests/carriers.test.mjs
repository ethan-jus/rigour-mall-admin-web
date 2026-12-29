import test from 'node:test'
import assert from 'node:assert/strict'
import { carrierName, carrierOptions, suggestCarrier, supportedCarrier } from '../src/api/carriers.ts'

test('仅对格式匹配的常见字母前缀推荐，纯数字和未知号段不猜', () => {
  assert.equal(suggestCarrier(' sf000000000001 '), '顺丰速运')
  assert.equal(suggestCarrier('yt0000000000001'), '圆通速递')
  assert.equal(suggestCarrier('JD00000000001'), '京东物流')
  assert.equal(suggestCarrier('JD000000000000001'), '京东物流')
  for (const no of ['', 'YT', 'SF123', 'YT000000000001', 'SF00000000000A', 'JD0000000000000001',
    '00000000000000', 'DB000000000001', 'SF 000000000001']) {
    assert.equal(suggestCarrier(no), '')
  }
})

test('标准承运商与已有列表合并去重，其他公司仍可登记', () => {
  const options = carrierOptions(['顺丰', ' 顺丰速运 ', 'EMS', '本地专线', ''])
  assert.equal(options.length, 9)
  assert.equal(options.filter(name => name === '顺丰速运').length, 1)
  assert.equal(carrierName('中通'), '中通快递')
  assert.ok(options.includes('本地专线'))
  assert.equal(supportedCarrier('本地专线'), false)
  assert.ok(carrierOptions([]).every(supportedCarrier))
})
