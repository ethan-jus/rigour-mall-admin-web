import assert from 'node:assert/strict'
import test from 'node:test'
import { searchSkus } from '../src/api/supply.ts'

test('选品列表缩减时沿用生效的关键词及条数回到有效页，空列表停留在第一页', async t => {
  const calls = []
  let total = 11
  t.mock.method(globalThis, 'fetch', async url => {
    const params = new URL(url, 'http://localhost').searchParams
    const page = Number(params.get('page'))
    const size = Number(params.get('size') || 20)
    calls.push([params.get('keyword'), page, size])
    const items = (page - 1) * size < total ? [{ id: 'S1' }] : []
    return Response.json({ page, size, total, items })
  })
  const result = await searchSkus('商品 & 规格', 3, 10)
  assert.equal(result.page, 2)
  assert.equal(result.items[0].id, 'S1')
  assert.deepEqual(calls, [['商品 & 规格', 3, 10], ['商品 & 规格', 2, 10]])
  total = 0
  const empty = await searchSkus('A', 2, 50)
  assert.equal(empty.page, 1)
  assert.deepEqual(empty.items, [])
  assert.deepEqual(calls.slice(2), [['A', 2, 50], ['A', 1, 50]])
})

test('选品翻页失败不自动改用空条件或其他页重试', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({}, { status: 403 }))
  await assert.rejects(searchSkus('SKU', 2), error => error.status === 403)
  assert.equal(request.mock.callCount(), 1)
})
