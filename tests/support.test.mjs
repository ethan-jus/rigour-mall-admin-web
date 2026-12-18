import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError, login, logout, setVisibility } from '../src/api/support.ts'

test('login stores Bearer token and subsequent writes send Authorization header and FAQ version', async (t) => {
  const calls = []
  const responses = [
    Response.json({ accessToken: 'tok-abc-123', tokenType: 'Bearer', expiresIn: 43200 }),
    new Response(JSON.stringify({ detail: '版本冲突' }), { status: 409 }),
    new Response(null, { status: 204 }),
  ]
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init })
    return responses.shift()
  })

  await login('developer', 'local test')
  await assert.rejects(
    setVisibility({ id: '10001', enabled: true, version: 7 }),
    (error) => error instanceof ApiError && error.status === 409,
  )
  await logout()

  assert.deepEqual(
    calls.map(({ url }) => url),
    ['/api/admin/v1/auth/login', '/api/admin/v1/support/faqs/10001/visibility', '/api/admin/v1/auth/logout'],
  )
  assert.equal(calls[0].init.headers.get('Content-Type'), 'application/json')
  assert.deepEqual(JSON.parse(calls[0].init.body), { username: 'developer', password: 'local test' })
  assert.equal(calls[1].init.headers.get('Authorization'), 'Bearer tok-abc-123')
  assert.equal(calls[1].init.method, 'PUT')
  assert.deepEqual(JSON.parse(calls[1].init.body), { version: 7, enabled: false })
  assert.equal(calls[2].init.headers.get('Authorization'), 'Bearer tok-abc-123')
  assert.equal(calls[2].init.method, 'POST')
})

test('FAQ edits and deletion carry the original string ID, version and shortcut flag', async t => {
  const { editFaq, deleteFaq } = await import('../src/api/support.ts')
  const row = { id: '126236643139534849', version: '7' }
  const draft = { question: '问', answer: '答', category: '其他问题', enabled: false, shortcut: true }
  const calls = []
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    calls.push([path, init.method, init.body && JSON.parse(init.body)])
    return Response.json({})
  })
  await editFaq(row, draft)
  await deleteFaq(row)
  const url = '/api/admin/v1/support/faqs/' + row.id
  assert.deepEqual(calls, [[url, 'PUT', { ...draft, version: '7' }], [url + '?version=7', 'DELETE', undefined]])
})

test('工单筛选、详情和操作保留长 ID，网络重试复用请求键，操作变更时换键', async t => {
  const { tickets, conversation, supportWriter } = await import('../src/api/support.ts')
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init })
    if (calls.length === 3) throw new Error('断线')
    return Response.json({})
  })
  const row = { id: '126236643139534849', version: 3 }
  await tickets({ page: 2, status: 'OPEN', agent: 'unassigned', category: '售后问题', keyword: '张 & 123' })
  await conversation(row.id)
  const writer = supportWriter()
  const data = { agentId: '126236643139534899' }
  await assert.rejects(writer.act(row, 'assign', data))
  await writer.act(row, 'assign', data)
  await writer.act(row, 'note', { text: '内部' })
  await writer.save({ online: false, version: 7 })
  const base = '/api/admin/v1/support/tickets/' + row.id
  const params = new URL(calls[0].url, 'https://example.test').searchParams
  assert.equal(params.get('keyword'), '张 & 123')
  assert.equal(params.get('agent'), 'unassigned')
  assert.equal(calls[1].url, base)
  assert.equal(calls[3].url, base + '/assign')
  assert.deepEqual(JSON.parse(calls[3].init.body), { ...data, version: 3 })
  const key = i => calls[i].init.headers.get('Idempotency-Key')
  assert.ok(key(2))
  assert.equal(key(3), key(2))
  assert.notEqual(key(4), key(3))
  assert.equal(calls[4].url, base + '/note')
  assert.equal(calls[5].url, '/api/admin/v1/support/settings')
  assert.equal(calls[5].init.method, 'PUT')
  assert.equal(JSON.parse(calls[5].init.body).online, false)
})
