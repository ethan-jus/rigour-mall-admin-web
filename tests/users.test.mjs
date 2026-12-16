import assert from 'node:assert/strict'
import test from 'node:test'
import { listUsers, updateUser, updateUserStatus } from '../src/api/users.ts'

test('users api filters, preserves 64-bit club id as string on update, and toggles frozen status', async (t) => {
  const calls = []
  const responses = [
    Response.json({ items: [], total: 0, page: 1, size: 20 }),
    Response.json({ user: { id: '126239212850159700', userNo: 'U0001', version: 2 } }),
    Response.json({ id: '126239212850159700', status: 'FROZEN', version: 3 }),
  ]
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init })
    return responses.shift()
  })

  await listUsers({ keyword: '张三', clubId: '126239212850159888', status: 'ACTIVE', regStart: '2026-12-01' }, 1, 20)
  await updateUser(
    {
      displayName: '张三',
      verifiedPhone: '13800138000',
      primaryClubId: '126239212850159888',
      status: 'ACTIVE',
      remark: 'VIP 客户',
    },
    { id: '126239212850159700', version: 1 },
  )
  await updateUserStatus({ id: '126239212850159700', version: 2 }, 'FROZEN')

  assert.equal(
    calls[0].url,
    '/api/admin/v1/identity/users?keyword=%E5%BC%A0%E4%B8%89&clubId=126239212850159888&status=ACTIVE&regStart=2026-12-01&page=1&size=20',
  )
  assert.equal(calls[1].url, '/api/admin/v1/identity/users/126239212850159700')
  assert.equal(calls[1].init.method, 'PUT')
  assert.equal(JSON.parse(calls[1].init.body).primaryClubId, '126239212850159888')
  assert.equal(calls[2].url, '/api/admin/v1/identity/users/126239212850159700/status')
  assert.equal(JSON.parse(calls[2].init.body).status, 'FROZEN')
})

test('用户资料不提交已核验手机号和未变更的账号状态，自动归属不写成手动指定', async t => {
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const body = JSON.parse(init.body)
    assert.equal('verifiedPhone' in body, false)
    assert.equal('status' in body, false)
    assert.equal(body.primaryClubId, null)
    assert.equal(body.remark, '客服备注')
    return Response.json({})
  })
  await updateUser({ displayName: '甲', primaryClubId: '', status: 'ACTIVE', remark: ' 客服备注 ' },
    { id: '8000', version: 1, clubId: '7000', primaryClubId: null, status: 'ACTIVE' })
})

test('注册日期倒置时阻止请求', () => {
  assert.throws(() => listUsers({ regStart: '2026-12-02', regEnd: '2026-12-01' }), /开始时间/)
})

test('未绑定手机号且无备注时允许保存资料，冻结与恢复均只走状态接口', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}))
  const user = { id: '123', verifiedPhone: null, status: 'ACTIVE', version: 1 }
  await updateUser({ displayName: '甲', primaryClubId: '', status: 'ACTIVE', remark: ' ' }, user)
  const [url, init] = fetch.mock.calls[0].arguments
  assert.equal(url, '/api/admin/v1/identity/users/123')
  assert.deepEqual(JSON.parse(init.body), { version: 1, displayName: '甲', primaryClubId: null, remark: null })
  for (const [version, status] of [[2, 'FROZEN'], [3, 'ACTIVE']]) {
    await updateUserStatus({ ...user, version }, status)
    const [path, request] = fetch.mock.calls.at(-1).arguments
    assert.equal(path, url + '/status')
    assert.equal(request.method, 'PUT')
    assert.deepEqual(JSON.parse(request.body), { version, status })
  }
})
