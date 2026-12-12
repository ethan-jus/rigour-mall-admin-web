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
