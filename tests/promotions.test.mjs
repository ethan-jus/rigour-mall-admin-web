import assert from 'node:assert/strict'
import test from 'node:test'
import { formatCatalogTime } from '../src/api/catalogTime.ts'
import { promotionChoices } from '../src/views/listingSelection.ts'
import {
  changePromotionStatus,
  createPromotionRule,
  deletePromotionRule,
  getPromotionPage,
  getPromotionProducts,
  getPromotionRule,
  updateDefaultPromotion,
  updatePromotionRule,
} from '../src/api/promotions.ts'

test('满额赠和买赠只读有效促销规格，跨页区分同名商品、同名不同规格和在售箱规', async t => {
  const products = Array.from({ length: 101 }, (_, i) => ({
    productCode: 'SP' + i, productName: '比赛级台球 ' + i, baseUnit: '颗',
    skuCode: 'SKU' + i, spec: '标准球', defaultPackQty: 6,
  }))
  products[100] = { ...products[24], skuCode: 'SKU24-B', spec: '红色球' }
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method ?? 'GET'])
    const page = calls.length
    return Response.json({ total: products.length, size: 100, page, items: products.slice((page - 1) * 100, page * 100) })
  })
  const data = await getPromotionProducts()
  const search = query => promotionChoices(data, query)
  assert.equal(search('').length, 101)
  assert.deepEqual(search('比赛级台球 24').map(s => s.skuCode), ['SKU24', 'SKU24-B'])
  assert.equal(search(' sp24 ').length, 2)
  assert.equal(search('sku24-b')[0].value, '比赛级台球 24 · 红色球 · SKU24-B')
  assert.equal(search('红色球')[0].defaultPackQty, 6)
  assert.equal(search('不存在').length, 0)
  assert.deepEqual(calls, [1, 2].map(page => [`/api/admin/v1/catalog/products/options?scene=PROMOTION&page=${page}&size=100`, 'GET']))
})

test('促销候选翻页时遇到重复 SKU 不提交残缺清单', async t => {
  let page = 0
  t.mock.method(globalThis, 'fetch', async () => Response.json({ page: ++page, total: 2, items: [{ skuCode: 'DUP' }] }))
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
