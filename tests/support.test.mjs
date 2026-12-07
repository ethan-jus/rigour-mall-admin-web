import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError, login, setVisibility } from '../src/api/support.ts'

test('a write after login uses the new session token and sends the displayed FAQ version', async (t) => {
  const calls = []
  const responses = [
    Response.json({ headerName: 'X-CSRF-TOKEN', token: 'before-login' }),
    new Response(null, { status: 204 }),
    Response.json({ headerName: 'X-CSRF-TOKEN', token: 'after-login' }),
    new Response(null, { status: 409 }),
  ]
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init })
    return responses.shift()
  })

  await login('developer', 'local test')
  await assert.rejects(setVisibility({ id: 'q-1', enabled: true, version: 7 }),
    (error) => error instanceof ApiError && error.status === 409)

  assert.deepEqual(calls.map(({ url }) => url), [
    '/api/admin/v1/session/csrf', '/api/admin/v1/session/login',
    '/api/admin/v1/session/csrf', '/api/admin/v1/support/faqs/q-1/visibility',
  ])
  assert.equal(calls[1].init.headers.get('X-CSRF-TOKEN'), 'before-login')
  assert.deepEqual([...calls[1].init.body], [['username', 'developer'], ['password', 'local test']])
  assert.equal(calls[3].init.headers.get('X-CSRF-TOKEN'), 'after-login')
  assert.equal(calls[3].init.credentials, 'same-origin')
  assert.equal(calls[3].init.method, 'PUT')
  assert.deepEqual(JSON.parse(calls[3].init.body), { version: 7, enabled: false })
})
