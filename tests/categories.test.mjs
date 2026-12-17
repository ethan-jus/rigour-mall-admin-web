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
    name: '台呢',
    shortName: '台呢',
    alias: '球台布',
    iconKey: 'images/cloth.jpg',
    description: '赛事级台呢',
    defaultSupplierId: '126236643139534849',
    sortOrder: 10,
    status: 'ENABLED',
    published: false,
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

test('manual category creation requires all eight fields and leaves generated fields to the server', async (t) => {
  const draft = {
    name: '台呢', shortName: '台呢', alias: '球台布', status: 'DRAFT',
    iconKey: 'images/cloth.jpg', description: '比赛用', sortOrder: 0, defaultSupplierId: '126236643139534849',
  }
  const requests = []
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    requests.push(JSON.parse(init.body))
    return Response.json({ id: '101', code: 'CAT101' })
  })
  for (const key of Object.keys(draft)) {
    await assert.rejects(saveCategory({ ...draft, [key]: key === 'sortOrder' ? '' : ' ' }), /请/)
  }
  assert.equal(requests.length, 0)
  await saveCategory({ ...draft, code: 'MANUAL', id: '101', published: true })
  assert.deepEqual(requests, [draft])
})

test('editing a historical category keeps its version, publication and hidden references', async (t) => {
  const item = { id: '101', code: 'CAT101', version: 4, parentId: '12', defaultCreditTermCode: 'NET30' }
  const draft = {
    name: '赛事台呢', shortName: '', alias: '', status: 'ENABLED', published: true,
    iconKey: '', description: '', sortOrder: 0, defaultSupplierId: '',
  }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/admin/v1/catalog/categories/101')
    assert.equal(init.method, 'PUT')
    assert.deepEqual(JSON.parse(init.body), {
      version: 4, name: '赛事台呢', shortName: null, alias: null, status: 'ENABLED', published: true,
      iconKey: null, description: null, sortOrder: 0, defaultSupplierId: null, parentId: '12', defaultCreditTermCode: 'NET30',
    })
    return Response.json(item)
  })
  await saveCategory(draft, item)
})
