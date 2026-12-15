import assert from 'node:assert/strict'
import test from 'node:test'
import {
  deleteCategory,
  listCategories,
  saveCategory,
  setCategoryPublished,
} from '../src/api/categories.ts'

test('category api builds filter query, saves drafts, toggles publish and deletes with version', async (t) => {
  const calls = []
  const responses = [
    Response.json({ items: [], total: 0, page: 1, size: 20 }),
    Response.json({ id: '101', code: 'CAT001', name: '台呢', version: 1 }),
    Response.json({ id: '101', code: 'CAT001', name: '台呢', published: true, version: 2 }),
    new Response(null, { status: 204 }),
  ]
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init })
    return responses.shift()
  })

  await listCategories({ keyword: '台呢', status: 'ENABLED', published: 'true' }, 2, 10)
  const created = await saveCategory({
    code: '',
    name: '台呢',
    shortName: '台呢',
    alias: '球台布',
    iconKey: '▣',
    description: '赛事级台呢',
    defaultSupplierId: '126236643139534849',
    sortOrder: 10,
    status: 'ENABLED',
    published: true,
  })
  await setCategoryPublished(created, true)
  await deleteCategory({ ...created, version: 2 })

  assert.equal(calls[0].url, '/api/admin/v1/catalog/categories?keyword=%E5%8F%B0%E5%91%A2&status=ENABLED&published=true&page=2&size=10')
  assert.equal(calls[1].url, '/api/admin/v1/catalog/categories')
  assert.equal(calls[1].init.method, 'POST')
  assert.equal(JSON.parse(calls[1].init.body).defaultSupplierId, '126236643139534849')
  assert.equal(calls[2].url, '/api/admin/v1/catalog/categories/101/publish')
  assert.equal(calls[2].init.method, 'PUT')
  assert.deepEqual(JSON.parse(calls[2].init.body), { version: 1, published: true })
  assert.equal(calls[3].url, '/api/admin/v1/catalog/categories/101?version=2')
  assert.equal(calls[3].init.method, 'DELETE')
})
