import test from 'node:test'
import assert from 'node:assert/strict'
import { checkoutDraft, checkoutValues, saveAccountRules, confirmContractTemplate } from '../src/api/orderSettings.ts'
import { accountChanges, contractOptions, sameContractText } from '../src/views/orderSettingsForm.ts'

const modes = [
  { termCode: 'CASH', name: '即时支付', days: 0, enabled: true, templateCode: null },
  { termCode: 'COD', name: '货到付款', days: 7, enabled: true, templateCode: 'CT-COD' },
  { termCode: 'NET7', name: '周结', days: 7, enabled: false, templateCode: 'CT-WEEK' },
  { termCode: 'NET30', name: '月结', days: 30, enabled: true, templateCode: 'CT-30' },
]
const risk = { basis: 'OVERDUE', basisConfirmed: false, stageOneDays: 45, stageTwoDays: 60 }
const saved = { modes, risk, defaultTermCode: 'NET30' }

test('合同模块按固定模板编码关联已保存档位，同天数不串用，现金、缺失和历史状态独立', () => {
  const week = { templateCode: 'CT-WEEK', readOnly: false }
  const old = { templateCode: 'OLD', readOnly: true }
  const cod = { templateCode: 'CT-COD', readOnly: false }
  const profiles = [old, week, cod]
  const options = contractOptions([...modes, { name: '尚未保存', days: 8 }], profiles)
  assert.deepEqual(options.map(o => o.mode?.termCode), ['CASH', 'COD', 'NET7', 'NET30', undefined])
  assert.deepEqual(options.map(o => o.template), [undefined, cod, week, undefined, old])
  assert.equal(options[2].mode.enabled, false)
  assert.equal(options[3].key, 'CT-30')
  assert.equal(options[4].template.readOnly, true)
  assert.deepEqual(contractOptions(undefined, profiles).map(o => o.template), profiles)
  assert.deepEqual(contractOptions(modes).map(o => o.key), options.slice(0, 4).map(o => o.key))
})

test('关闭时仅识别实际修改，空新增面板、仅浏览模板、重排字段、恢复原值均不提示', () => {
  const draft = structuredClone(modes)
  const original = { stageTwoDays: 60, ...risk }
  assert.deepEqual(accountChanges(saved, draft, 3, original, { name: ' ', days: '' }), [])
  assert.deepEqual(accountChanges(saved, draft, 0, risk), ['支付与账期 · 默认支付方式'])
  assert.deepEqual(accountChanges(saved, draft, 3, risk, { name: '', days: 11 }), ['支付与账期 · 新增账期'])
  draft[1].days = 10
  assert.deepEqual(accountChanges(saved, draft, 3, { ...risk, basisConfirmed: true }), ['支付与账期 · 支付档位', '内部风控'])
  draft[1].days = 7
  assert.deepEqual(accountChanges(saved, draft, 3, risk), [])
  draft.splice(2, 1)
  assert.deepEqual(accountChanges(saved, draft, 2, risk), ['支付与账期 · 支付档位'])
})

test('合同正文恢复原文时忽略浏览器换行转换，仍识别真实空行和空格变化', () => {
  assert.ok(sameContractText('第一条\n第二条\n', '第一条\r\n第二条\r'))
  assert.ok(sameContractText(''))
  assert.equal(sameContractText('第一条\n\n第二条', '第一条\n第二条'), false)
  assert.equal(sameContractText(' 第一条', '第一条'), false)
})

test('合同保留、移除和更换私章均不接受客户端文件键和签名链接', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    requests.push({ path, ...init })
    return Response.json({})
  })
  const profile = { version: 5, templateCode: 'CT-15', sealFileKey: 'old', sealUrl: 'private-url' }
  await confirmContractTemplate(profile, '正文')
  await confirmContractTemplate(profile, '正文', null)
  const seal = new File(['test'], 'seal.png', { type: 'image/png' })
  await confirmContractTemplate(profile, '正文', seal, '乙方甲')
  await confirmContractTemplate(profile, '正文', undefined, '乙方乙')
  const [keep, remove, replace, renamed] = requests
  assert.equal(keep.path, '/api/admin/v1/contract/templates/CT-15/versions')
  assert.equal(remove.path, keep.path)
  assert.deepEqual(JSON.parse(keep.body), { version: 5, content: '正文' })
  assert.deepEqual(JSON.parse(remove.body), { version: 5, content: '正文', removeSeal: true })
  assert.equal(replace.path, keep.path + '/with-seal')
  assert.equal(replace.headers.has('Content-Type'), false)
  assert.deepEqual([...replace.body.keys()], ['version', 'content', 'sellerName', 'file'])
  assert.equal(replace.body.get('sellerName'), '乙方甲')
  assert.deepEqual(JSON.parse(renamed.body), { version: 5, content: '正文', sellerName: '乙方乙' })
  assert.equal(replace.body.get('file').name, 'seal.png')
})

test('基础折扣、额度、到期提醒与支付档位一次提交，明示开关且不提交合同号或反向调整已有授信', async t => {
  const current = { ...saved, cashDiscountEnabled: false, cashDiscount: 8, accountLimit: 50000, remindDays: 3 }
  const draft = checkoutDraft(current)
  const changes = patch => accountChanges(current, modes, 3, risk, undefined, { ...draft, ...patch })
  assert.deepEqual(changes({ cashDiscount: '10.00', accountLimit: '50000.0' }), [])
  assert.deepEqual(changes({ accountLimit: '0' }), [])
  for (const accountLimit of [null, undefined]) {
    assert.deepEqual(checkoutDraft({ ...current, accountLimit }), { cashDiscount: '10', remindDays: '3' })
  }
  for (const patch of [{ cashDiscount: '8' }, { cashDiscount: '7.5' }, { remindDays: '0' }]) {
    assert.deepEqual(changes(patch), ['支付与账期 · 商城规则'])
  }
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push(JSON.parse(init.body))
    return Response.json(current)
  })
  await saveAccountRules(2, modes, 3, { cashDiscount: '7.5', accountLimit: '60000.29', remindDays: '0' })
  assert.deepEqual(requests, [{
    version: 2, cashDiscountEnabled: true, cashDiscount: 7.5, remindDays: 0,
    modes: modes.map(({ termCode, name, days, enabled }, i) => ({ termCode, name, days, enabled, preferred: i === 3 })),
  }])
})

test('商城规则验证边界、空值和精度，不能将无效值写成 0', async () => {
  const draft = { cashDiscount: '1', remindDays: '30' }
  assert.deepEqual(checkoutValues(draft), { cashDiscountEnabled: true, cashDiscount: 1, remindDays: 30 })
  for (const [key, values] of Object.entries({
    cashDiscount: ['', '0', '1e0', '0.001', '0.01', '0.9', '0.99', '8.27', '9.99', '10.01', '10.1'],
    remindDays: ['', ' ', '-1', '0.5', '31'],
  })) {
    for (const v of values) await assert.rejects(saveAccountRules(2, modes, 3, { ...draft, [key]: v }), /折扣|额度|提醒/)
  }
})

test('基础折扣只接受 1 到 10 折的 0.1 步长，旧折数可原样保留但不能套用到新折数', () => {
  const draft = { remindDays: '0' }
  const read = (cashDiscount, original) => checkoutValues({ ...draft, cashDiscount }, original).cashDiscount
  for (let tenths = 10; tenths <= 100; tenths++) {
    const value = tenths / 10
    const input = { ...draft, cashDiscount: value.toFixed(1) }
    const saved = checkoutValues(input, 8.27)
    assert.equal(saved.cashDiscount, value)
    assert.equal(saved.cashDiscountEnabled, value < 10)
    assert.equal(Number(checkoutDraft(saved).cashDiscount), value)
  }
  assert.equal(read('8.20'), 8.2)
  for (const value of [0.01, 0.99, 8.27, 9.99]) {
    assert.equal(read(String(value), value), value)
    assert.throws(() => read(String(value), 7.5), /步长/)
  }
  for (const value of [0, 10.01, 8.275]) assert.throws(() => read(String(value), value), /步长/)
})
