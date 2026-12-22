import assert from 'node:assert/strict'
import test from 'node:test'
import { formatCatalogTime } from '../src/api/catalogTime.ts'
import { promotionChoices } from '../src/views/listingSelection.ts'
import {
  changePromotionStatus,
  createPromotionRule,
  deletePromotionRule,
  formatPromotionAmount,
  promotionAmount,
  getPromotionPage,
  getPromotionProducts,
  getPromotionRule,
  updateDefaultPromotion,
  updatePromotionRule,
} from '../src/api/promotions.ts'

test('满额赠和买赠只读有效促销规格，一次加载全部主档，区分已录入、未录入和同名多规格的在售箱规', async t => {
  const products = Array.from({ length: 100 }, (_, i) => ({
    productCode: 'SP' + i, productName: '比赛级台球 ' + i, baseUnit: '颗',
    skus: [{ skuCode: 'SKU' + i, spec: '标准球', defaultPackQty: 12, alreadyListed: false }],
  }))
  products[24].skus.push({ skuCode: 'SKU24-B', spec: '红色球', defaultPackQty: 6, alreadyListed: true })
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method ?? 'GET'])
    return Response.json(products)
  })
  const data = await getPromotionProducts()
  const search = query => promotionChoices(data, query)
  assert.equal(search('').length, 101)
  assert.deepEqual(search('比赛级台球 24').map(s => s.skuCode), ['SKU24', 'SKU24-B'])
  assert.equal(search(' sp24 ').length, 2)
  assert.equal(search('sku24-b')[0].value, '比赛级台球 24 · 红色球 · SKU24-B')
  assert.equal(search('红色球')[0].defaultPackQty, 6)
  assert.equal(search('不存在').length, 0)
  assert.equal(search('标准球').length, 100)
  assert.deepEqual(calls, [['/api/admin/v1/catalog/products/saleable-options?scene=PROMOTION', 'GET']])
})

test('促销候选遇到重复 SKU 不提交残缺清单', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json([{ skus: [{ skuCode: 'DUP' }, { skuCode: 'DUP' }] }]))
  await assert.rejects(getPromotionProducts(), /重新加载/)
})

test('promotions use canonical rule pagination and optimistic locking across rule actions', async (t) => {
  const seen = []
  const condition = { skuCode: 'BUY-01', quantity: 1, unitMode: 'CASE' }
  const gift = { skuCode: 'GIFT-02', quantity: 2, unitMode: 'SINGLE' }
  const draft = { name: '测试买赠', condition, gift, minOrderAmount: 99.8 }
  const rule = { ruleNo: 'GIFT-20001', version: 3 }
  const defaultRule = { enabled: true, minOrderAmount: 100, gift, version: 0 }

  t.mock.method(globalThis, 'fetch', async (path, init) => {
    seen.push([path, init.method ?? 'GET', init.headers.get('Idempotency-Key'), init.body ? JSON.parse(init.body) : null])
    if (path.endsWith('/' + rule.ruleNo) && (init.method ?? 'GET') === 'GET') return Response.json(rule)
    return init.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({})
  })

  await getPromotionPage(2, 20, { keyword: 'rule', status: 'DRAFT' })
  await getPromotionRule(rule.ruleNo)
  await createPromotionRule(draft, 'create-key')
  await updatePromotionRule(rule, draft, 'edit-key')
  await changePromotionStatus(rule, true, 'activate-key')
  await deletePromotionRule(rule, 'delete-key')
  await updateDefaultPromotion(defaultRule, 'default-key')

  const prefix = '/api/admin/v1/promotions'
  assert.deepEqual(seen, [
    [`${prefix}/rules?page=2&size=20&keyword=rule&status=DRAFT`, 'GET', null, null],
    [`${prefix}/rules/GIFT-20001`, 'GET', null, null],
    [`${prefix}/rules`, 'POST', 'create-key', draft],
    [`${prefix}/rules/GIFT-20001`, 'PUT', 'edit-key', { ...draft, version: 3 }],
    [`${prefix}/rules/GIFT-20001/status`, 'PATCH', 'activate-key', { active: true, version: 3 }],
    [`${prefix}/rules/GIFT-20001?version=3`, 'DELETE', 'delete-key', null],
    [`${prefix}/default`, 'PUT', 'default-key', defaultRule],
  ])
})

test('catalog dates preserve real RFC 3339 precision and explicit offsets without breaking rendering', () => {
  const serverTimestamp = '2026-12-14T08:49:57.748115Z'
  const shanghaiTime = '2026-12-14 16:49:57'
  const epochMillis = Date.parse(serverTimestamp)

  assert.equal(formatCatalogTime(serverTimestamp), shanghaiTime)
  assert.equal(formatCatalogTime('2026-12-14T16:49:57.748115+08:00'), shanghaiTime)
  assert.equal(formatCatalogTime('2026-12-14 08:49:57.748115'), shanghaiTime)
  assert.equal(formatCatalogTime(epochMillis), shanghaiTime)
  assert.equal(formatCatalogTime(epochMillis / 1000), shanghaiTime)
  assert.equal(formatCatalogTime(String(epochMillis)), shanghaiTime)
  for (const invalid of ['invalid', '', null, undefined, Infinity]) {
    assert.equal(formatCatalogTime(invalid), '—')
  }
})

test('促销门槛按 17 位整数及 4 位小数读取、分组展示并以原始 JSON 数字提交', async t => {
  const maximum = '99999999999999999.9999'
  const decimal = '12345678901234567.1234'
  const raw = '{"minOrderAmount":' + decimal + ',"version":3,"ruleNo":"MZ001"}'
  const writes = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (init.body) {
      writes.push(init.body)
      return Response.json({})
    }
    return new Response(url.includes('?')
      ? '{"items":[' + raw + '],"defaultPromotion":{"minOrderAmount":' + maximum + '}}' : raw)
  })
  const list = await getPromotionPage(1, 10, { keyword: '', status: '' })
  assert.equal(list.defaultPromotion.minOrderAmount, maximum)
  assert.equal(formatPromotionAmount(list.items[0].minOrderAmount), '12,345,678,901,234,567.1234')
  const detail = await getPromotionRule('MZ001')
  assert.equal(detail.minOrderAmount, decimal)
  const name = '双引号 "minOrderAmount":1 与反斜线 \\'
  await updatePromotionRule(detail, { name, minOrderAmount: detail.minOrderAmount }, 'same')
  await updateDefaultPromotion({ enabled: true, minOrderAmount: maximum, version: 0 }, 'maximum')
  assert.ok(writes[0].includes('"minOrderAmount":' + decimal + ','))
  assert.equal(JSON.parse(writes[0]).name, name)
  assert.ok(writes[1].includes('"minOrderAmount":' + maximum + ','))
  assert.equal(promotionAmount('000000010.0100'), 10.01)
  assert.equal(promotionAmount('00000000000000000.0001'), 0.0001)
  assert.equal(promotionAmount('100000000000.1000'), '100000000000.1')
  for (const invalid of ['-1', '1x', '0.00001', '1e5', '123456789012345678', '0,"version":3', Infinity, Number(decimal)]) {
    assert.throws(() => createPromotionRule({ minOrderAmount: invalid }, 'invalid'), /金额/)
  }
  assert.equal(writes.length, 2)
})

test('浏览器不能保留原始大额门槛时拒绝继续保存，普通金额仍能提交', async t => {
  const seen = []
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    seen.push(init.body)
    return new Response('{"minOrderAmount":12345678901234567.1234}')
  })
  t.mock.method(JSON, 'parse', (parse => (source, revive) =>
    parse(source, (key, value) => revive(key, value)))(JSON.parse))
  await assert.rejects(getPromotionRule('MZ001'), /准确读取/)
  const original = JSON.rawJSON
  try {
    JSON.rawJSON = undefined
    assert.throws(() => createPromotionRule({ minOrderAmount: '12345678901234567.1234' }, 'old'), /准确提交/)
    await createPromotionRule({ minOrderAmount: '10.1234' }, 'normal')
    assert.deepEqual(seen, [undefined, '{"minOrderAmount":10.1234}'])
  } finally {
    JSON.rawJSON = original
  }
})
