import assert from 'node:assert/strict'
import test from 'node:test'
import {
  activityResult, cooperation, deviceStatus, duration, exportHawk, hawkTime, listHawkActivities,
  listHawkClubs, listHawkDevices, listHawkUsers, modes,
} from '../src/api/hawk.ts'
import { setAccessToken } from '../src/api/http.ts'

const q = { page: 2, size: 20, keyword: '球 & 台', mode: '', signal: new AbortController().signal }

test('只请求商城后台，筛选保留关键字和长编号，活动按用户或俱乐部及设备查询', async t => {
  setAccessToken('staff-test')
  t.after(() => setAccessToken(null))
  const calls = []
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(init.headers.get('Authorization'), 'Bearer staff-test')
    assert.equal(init.cache, 'no-store')
    assert.equal(init.signal, q.signal)
    calls.push(path)
    return Response.json({ items: [], total: 0, summary: null })
  })
  const id = '9007199254740993123'
  await listHawkClubs(q)
  await listHawkUsers({ ...q, keyword: '' })
  await listHawkDevices(q, '832')
  await listHawkActivities(q, { userId: id })
  await listHawkActivities({ ...q, mode: 'GRADING' }, { clubId: '832', deviceId: '3' })
  assert.deepEqual(calls, [
    '/api/admin/v1/hawk/clubs?page=2&size=20&keyword=%E7%90%83+%26+%E5%8F%B0',
    '/api/admin/v1/hawk/users?page=2&size=20',
    '/api/admin/v1/hawk/devices?page=2&size=20&clubId=832&keyword=%E7%90%83+%26+%E5%8F%B0',
    '/api/admin/v1/hawk/activities?page=2&size=20&userId=' + id,
    '/api/admin/v1/hawk/activities?page=2&size=20&clubId=832&deviceId=3&mode=GRADING',
  ])
  assert.deepEqual(modes.map(m => m.code), ['AI', 'MANUAL', 'CHALLENGE', 'ENDGAME', 'ARENA', 'TRAINING', 'GRADING'])
})

test('导出两个页面均只传查询条件，拒绝授权和数据源不可用不返回空表', async t => {
  const expected = [
    ['/api/admin/v1/hawk/clubs/export?keyword=AB%2BC', new Response('csv', { headers: { 'Content-Type': 'text/csv;charset=UTF-8' } })],
    ['/api/admin/v1/hawk/users/export', new Response('<html>')],
    ['/api/admin/v1/hawk/users/export', Response.json({ detail: '无导出权限' }, { status: 403 })],
    ['/api/admin/v1/hawk/users?page=2&size=20', Response.json({ detail: '台球系统未配置' }, { status: 503 })],
  ]
  t.mock.method(globalThis, 'fetch', async path => {
    const [url, result] = expected.shift()
    assert.equal(path, url)
    return result
  })
  assert.equal(await (await exportHawk('clubs', 'AB+C', q.signal)).text(), 'csv')
  await assert.rejects(exportHawk('users', '', q.signal), /未收到 CSV/)
  await assert.rejects(exportHawk('users', '', q.signal), { status: 403, message: '无导出权限' })
  await assert.rejects(listHawkUsers({ ...q, keyword: '' }), { status: 503, message: '台球系统未配置' })
})

test('台球设备未知、维修、零时长、跨天累计及北京时间边界分别呈现', () => {
  assert.deepEqual([null, 0, 1, 2, 9].map(v => deviceStatus(v).label), ['未知', '离线', '在线', '维修', '未知'])
  assert.deepEqual([null, 0, 1, 2, 9].map(cooperation), ['未知', '采购', '租用', '续租', '未知'])
  assert.deepEqual([null, -1, 0, 360001].map(duration), ['—', '—', '00:00:00', '100:00:01'])
  assert.equal(hawkTime('2026-12-15T16:00:00Z'), '2026-12-16 00:00:00')
  assert.equal(hawkTime('2026-12-16T00:00:01+08:00'), '2026-12-16 00:00:01')
  assert.equal(hawkTime(''), '—')
  assert.equal(hawkTime(null), '—')
  assert.equal(activityResult('GRADING', 'FAILED'), '未通过')
  assert.equal(activityResult('CHALLENGE', 'FAILED'), '失败')
  assert.equal(activityResult('TRAINING', null), '—')
})
