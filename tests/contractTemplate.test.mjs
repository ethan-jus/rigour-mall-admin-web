import test from 'node:test'
import assert from 'node:assert/strict'
import { confirmContractTemplate } from '../src/api/orderSettings.ts'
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
  await confirmContractTemplate(profile, '正文', seal)
  const [keep, remove, replace] = requests
  assert.equal(keep.path, '/api/admin/v1/contract/templates/CT-15/versions')
  assert.equal(remove.path, keep.path)
  assert.deepEqual(JSON.parse(keep.body), { version: 5, content: '正文' })
  assert.deepEqual(JSON.parse(remove.body), { version: 5, content: '正文', removeSeal: true })
  assert.equal(replace.path, keep.path + '/with-seal')
  assert.equal(replace.headers.has('Content-Type'), false)
  assert.deepEqual([...replace.body.keys()], ['version', 'content', 'file'])
  assert.equal(replace.body.get('file').name, 'seal.png')
})
