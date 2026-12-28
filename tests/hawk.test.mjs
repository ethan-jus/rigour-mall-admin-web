import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import test from 'node:test'
import {
  activityResult, cooperation, deviceStatus, duration, exportHawk, hawkTime, listHawkActivities,
  listHawkClubs, listHawkDevices, listHawkRenewals, listHawkUsers, listHawkPlayers, listStatusEvents, listRenewals, playedTime, modes,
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

test('用户详情按模式整理台球侧实际提供的结果字段', async () => {
  const {
    activityResultRows, activitySummary, ballTypeLabel, challengeGradeLabel, modeLabel,
  } = await import('../src/api/hawk.ts')
  assert.equal(modeLabel('GRADING'), '等级评定')
  assert.equal(ballTypeLabel('EIGHT_BALL'), '中式 8 球')
  assert.equal(ballTypeLabel('UNKNOWN'), 'UNKNOWN')
  assert.equal(challengeGradeLabel(1), '初级')
  assert.equal(challengeGradeLabel(3), '高级')
  assert.equal(challengeGradeLabel(null), '—')
  const ai = activityResultRows({
    recordId: '1', mode: 'AI', ballType: 'NINE_BALL', gameScore: 7, gameWin: true, totalFrames: 5,
    totalFouls: 2, totalShot: 18, potSuccessRate: 68,
  })
  assert.deepEqual(activitySummary({ recordId: '1', mode: 'AI', ballType: 'NINE_BALL', gameScore: 7, gameWin: true }),
    '赛制：中式 9 球 / 得分：7')
  assert.deepEqual(ai.map(row => row.label), ['赛制', '得分', '胜负', '总对局数', '犯规数', '出杆数', '进球成功率', '记录方式'])
  assert.equal(ai.find(row => row.label === '胜负')?.value, '胜')
  assert.equal(ai.find(row => row.label === '进球成功率')?.value, '68%')
  const challenge = activityResultRows({
    recordId: '2', mode: 'CHALLENGE', questionName: '清台练习', challengeGrade: 2, challengeStage: 4,
  })
  assert.deepEqual(challenge, [
    { label: '题目', value: '清台练习' }, { label: '关卡等级', value: '中级' }, { label: '题位', value: '4' },
  ])
  const grading = activityResultRows({
    recordId: '3', mode: 'GRADING', totalScore: '88.5', maxScore: '100', examLevel: 3, questionCount: 20, shotCount: 45,
  })
  assert.deepEqual(grading.map(row => [row.label, row.value]), [
    ['总分', '88.5'], ['满分', '100'], ['考试等级', '3'], ['题目数量', '20'], ['杆数', '45'],
  ])
  assert.deepEqual(activityResultRows({ recordId: '4', mode: 'ENDGAME' }), [])
  assert.equal(activitySummary({ recordId: '4', mode: 'ENDGAME' }), '—')
})

test('打球记录详情只展示当前参与者的结果，保留零分并处理无明细的记录', async t => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { default: detail } = await vite.ssrLoadModule('/src/components/HawkActivityDetail.vue')
  const activity = { recordId: '20', mode: 'AI', userName: '示例用户', gameScore: 0, gameWin: false }
  const html = await renderToString(createSSRApp(detail, { activity }))
  assert.match(html, /记录编号 20/)
  assert.match(html, /示例用户/)
  assert.equal(html.match(/得分/g)?.length, 1)
  assert.match(html, /得分<\/dt><dd[^>]*>0</)
  assert.match(html, /胜负<\/dt><dd[^>]*>负</)
  const empty = await renderToString(createSSRApp(detail, {
    activity: { recordId: '21', mode: 'ENDGAME' }, player: '用户甲',
  }))
  assert.match(empty, /用户甲/)
  assert.match(empty, /台球侧未记录/)
})

test('设备个人页签跟随个人权限，用户默认打开基本概览', async t => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { default: detail } = await vite.ssrLoadModule('/src/components/HawkDeviceDetail.vue')
  const props = { club: { clubId: '10' }, device: { deviceId: '101', onlineSeconds: 3600 } }
  const basic = await renderToString(createSSRApp(detail, { ...props, personal: false }))
  assert.match(basic, /状态变更记录/)
  assert.match(basic, /01:00:00/)
  assert.doesNotMatch(basic, /打球用户|打球记录/)
  const full = await renderToString(createSSRApp(detail, { ...props, personal: true }))
  assert.match(full, /打球用户/)
  assert.match(full, /打球记录/)
  const { default: user } = await vite.ssrLoadModule('/src/components/HawkUserDetail.vue')
  const html = await renderToString(createSSRApp(user, { user: { userId: 'u-1', playedSeconds: 90 } }))
  assert.match(html, /基本概览/)
  assert.match(html, /00:01:30/)
  assert.equal(playedTime({ playedSeconds: 0, missingDurationCount: 2 }), '00:00:00（缺 2 条）')
})

test('列表与导出共用最近活动筛选，设备明细始终携带门店和设备', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async path => {
    calls.push(path)
    return path.includes('/export') ? new Response('csv', { headers: { 'Content-Type': 'text/csv' } })
      : Response.json({ items: [], total: 0 })
  })
  const filters = { device: 'S-1', fromDate: '2026-12-01', toDate: '2026-12-28' }
  await listHawkUsers({ ...q, keyword: '', filters })
  await exportHawk('users', '', q.signal, filters)
  for (const load of [listHawkPlayers, listStatusEvents, listRenewals]) await load(q, '10', '101')
  assert.equal(calls[0].split('size=20&')[1], calls[1].split('?')[1])
  assert.deepEqual(calls.slice(2), ['players', 'status-events', 'renewals']
    .map(path => '/api/admin/v1/hawk/' + path + '?page=2&size=20&clubId=10&deviceId=101'))
})

test('续约查询保留俱乐部、来源和分页，明细按完整订单号重新读取', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(init.signal, q.signal)
    assert.equal(init.method ?? 'GET', 'GET')
    calls.push(path)
    return Response.json({ items: [], total: 0 })
  })
  const orderNo = 'DR' + 'a'.repeat(30)
  await listHawkRenewals({ clubId: '12', orderSource: 'MALL_MINI', sn: '' }, 2, q.signal)
  await listHawkRenewals({ clubId: '12', orderNo }, 1, q.signal)
  assert.deepEqual(calls, [
    '/api/admin/v1/hawk/renewal-orders?clubId=12&orderSource=MALL_MINI&page=2&size=20',
    '/api/admin/v1/hawk/renewal-orders?clubId=12&orderNo=' + orderNo + '&page=1&size=20',
  ])
})
