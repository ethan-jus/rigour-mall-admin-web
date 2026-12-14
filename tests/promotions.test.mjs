import assert from 'node:assert/strict'
import test from 'node:test'
import { formatCatalogTime } from '../src/api/catalogTime.ts'
import { getProductOptions } from '../src/api/listings.ts'
import {
  changePromotionStatus,
  createPromotionRule,
  deletePromotionRule,
  getPromotionPage,
  getPromotionRule,
  updateDefaultPromotion,
  updatePromotionRule,
} from '../src/api/promotions.ts'

test('promotions use canonical pagination, candidate scene, and optimistic locking across rule actions', async (t) => {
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
  await getProductOptions('GIFT', 1, 8, 'PROMOTION')
  await createPromotionRule(draft, 'create-key')
  await updatePromotionRule(rule, draft, 'edit-key')
  await changePromotionStatus(rule, true, 'activate-key')
  await deletePromotionRule(rule, 'delete-key')
  await updateDefaultPromotion(defaultRule, 'default-key')

  const prefix = '/api/admin/v1/promotions'
  assert.deepEqual(seen, [
    [`${prefix}/rules?page=2&size=20&keyword=rule&status=DRAFT`, 'GET', null, null],
    [`${prefix}/rules/GIFT-20001`, 'GET', null, null],
    ['/api/admin/v1/catalog/products/options?keyword=GIFT&page=1&size=8&scene=PROMOTION', 'GET', null, null],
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
