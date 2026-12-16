import assert from 'node:assert/strict'
import test from 'node:test'
import { formatCatalogTime } from '../src/api/catalogTime.ts'
import { getSaleableProducts } from '../src/api/products.ts'
import { listingChoices } from '../src/views/listingSelection.ts'
import {
  changePromotionStatus,
  createPromotionRule,
  deletePromotionRule,
  getPromotionPage,
  getPromotionRule,
  updateDefaultPromotion,
  updatePromotionRule,
} from '../src/api/promotions.ts'

test('满额赠和买赠共用新增在售的完整选品数据，已上架和未上架的有效规格都可选', async t => {
  const products = Array.from({ length: 25 }, (_, i) => ({
    productCode: 'SP' + i, productName: '比赛级台球 ' + i, categoryEnabled: true, baseUnit: '颗',
    skus: [{ skuCode: 'SKU' + i, spec: '标准球', alreadyListed: true }],
  }))
  products[24].skus.push({ skuCode: 'SKU24-B', spec: '红色球', alreadyListed: false })
  products[0].categoryEnabled = false
  products[1].skus = []
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method ?? 'GET'])
    return Response.json(products)
  })
  const data = await getSaleableProducts()
  const search = query => listingChoices(data, query, 'PROMOTION').choices
  assert.equal(search('').length, 24)
  assert.deepEqual(search('比赛级台球 24').map(s => s.skuCode), ['SKU24', 'SKU24-B'])
  assert.equal(search(' sp24 ').length, 2)
  assert.equal(search('sku24-b')[0].value, '比赛级台球 24 · 红色球 · SKU24-B')
  assert.equal(search('SKU0').length, 0)
  assert.equal(search('不存在').length, 0)
  assert.deepEqual(listingChoices(data, '').choices.map(s => s.skuCode), ['SKU24-B'])
  assert.deepEqual(calls, [['/api/admin/v1/catalog/products/saleable-options', 'GET']])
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
