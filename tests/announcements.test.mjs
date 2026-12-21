import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createAnnouncement, deleteAnnouncement, getAnnouncement, getAnnouncements, getHomeNotice, getHomeNotices,
  setAnnouncementPublished, updateAnnouncement,
} from '../src/api/announcements.ts'
import { loadNoticeLabels, noticeLabels } from '../src/api/homeContentDisplay.ts'
import { ApiError, getAccessToken, setAccessToken } from '../src/api/http.ts'
import {
  canDeleteNotice, inputTime, noticeDraft, noticeVisibilityTarget, returnsToDraft, toAnnouncementConfig,
} from '../src/views/announcementContent.ts'

const id = '9007199254740993'
const row = { id, version: 7 }
const draft = {
  title: '  系统公告  ', content: '## 通知\r\n- 第一项\r\n- 第二项  ',
  startAt: '2026-12-20T00:00', endAt: '2026-12-20T00:00:01',
}
const config = toAnnouncementConfig(draft)

test('notice labels read both dictionaries in one fresh authorized request and keep group order', async t => {
  const calls = []
  setAccessToken('notice-test')
  t.after(() => setAccessToken(''))
  const options = (...codes) => codes.map((code, index) => ({ code, label: code, sortOrder: index, enabled: true }))
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    const url = new URL(path, 'http://localhost')
    assert.equal(url.pathname, '/api/admin/v1/system/dicts')
    assert.equal(url.searchParams.has('history'), false)
    assert.equal(init.headers.get('Authorization'), 'Bearer notice-test')
    calls.push(url.searchParams.get('codes'))
    const statuses = options('PENDING', 'PUBLISHED', 'OFFLINE')
    statuses[0].label = calls.length === 1 ? '待发布' : '草稿'
    return Response.json({
      operations_notice_status: statuses,
      operations_notice_display_phase: options('PENDING', 'SCHEDULED', 'ACTIVE', 'ENDED', 'OFFLINE'),
    })
  })
  const first = await loadNoticeLabels()
  assert.equal(first.complete, true)
  assert.equal(first.statuses.PENDING, '待发布')
  assert.equal(first.phases.ACTIVE, 'ACTIVE')
  assert.equal((await loadNoticeLabels()).statuses.PENDING, '草稿')
  assert.deepEqual(calls, Array(2).fill('operations_notice_status,operations_notice_display_phase'))
})

test('unknown, disabled or blank dictionary options are filtered and never complete the label set', async t => {
  const labels = noticeLabels({
    operations_notice_status: [
      { code: 'PENDING', label: '待发布', enabled: false }, { code: 'PUBLISHED', label: '已发布', enabled: true },
      { code: 'OTHER', label: '未知', enabled: true }, { code: 'OFFLINE', label: '  ', enabled: true },
    ],
    operations_notice_display_phase: [
      { code: 'ACTIVE', label: '展示中', enabled: true }, { code: 'PENDING', label: '尚未发布', enabled: true },
    ],
  })
  assert.equal(labels.complete, false)
  assert.deepEqual(labels.statuses, { PUBLISHED: '已发布' })
  assert.deepEqual(labels.phases, { ACTIVE: '展示中', PENDING: '尚未发布' })
  t.mock.method(globalThis, 'fetch', async () => Response.json({ detail: '拒绝' }, { status: 403 }))
  await assert.rejects(loadNoticeLabels(), error => error instanceof ApiError && error.status === 403)
})

test('announcement config trims text, normalizes line breaks and keeps Shanghai wall time', () => {
  assert.deepEqual(config, {
    title: '系统公告', content: '## 通知\n- 第一项\n- 第二项',
    startAt: '2026-12-20T00:00:00+08:00', endAt: '2026-12-20T00:00:01+08:00',
  })
  assert.equal(inputTime('2026-12-19T16:00:00Z'), '2026-12-20T00:00:00')
  assert.equal(noticeDraft().startAt, '')
  const draft = noticeDraft({
    ...row, title: '公告', content: '正文', startAt: '2026-12-19T16:00:00Z', endAt: '2026-12-20T00:00:00Z',
  })
  assert.equal(draft.startAt, '2026-12-20T00:00:00')
  assert.equal(draft.endAt, '2026-12-20T08:00:00')
})

test('announcement validation counts code points and rejects unsafe content or invalid schedules', () => {
  const max = { ...draft, title: '🏆'.repeat(100), content: '🎱'.repeat(20000) }
  assert.equal(toAnnouncementConfig(max).content.length, 40000)
  for (const field of ['title', 'content']) {
    assert.throws(() => toAnnouncementConfig({ ...max, [field]: max[field] + '字' }))
  }
  for (const content of ['', '  ', '<script>alert(1)</script>', '<!--注释-->', '![图](https://example.org)', '[点此](url)']) {
    assert.throws(() => toAnnouncementConfig({ ...draft, content }), /正文/)
  }
  assert.equal(toAnnouncementConfig({ ...draft, content: '1 < 2' }).content, '1 < 2')
  for (const endAt of [config.startAt, '2026-12-19T23:59', '', '2027-02-29T00:00']) {
    assert.throws(() => toAnnouncementConfig({ ...draft, endAt }), /排期|结束/)
  }
})

test('published notices return to draft when edited and cannot be deleted before going offline', () => {
  assert.equal(returnsToDraft({ status: 'PENDING' }), false)
  assert.equal(returnsToDraft({ status: 'PUBLISHED' }), true)
  assert.equal(returnsToDraft({ status: 'OFFLINE' }), true)
  assert.equal(canDeleteNotice({ status: 'PUBLISHED' }), false)
  assert.equal(canDeleteNotice({ status: 'PENDING' }), true)
  assert.equal(canDeleteNotice({ status: 'OFFLINE' }), true)
  assert.equal(noticeVisibilityTarget({ status: 'PUBLISHED' }), 'OFFLINE')
  assert.equal(noticeVisibilityTarget({ status: 'PENDING' }), 'PUBLISHED')
  assert.equal(noticeVisibilityTarget({ status: 'OFFLINE' }), 'PUBLISHED')
})

test('announcement endpoints submit only editable fields with string ids and versions', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    const method = init.method ?? 'GET'
    calls.push([path, method, init.headers.get('Idempotency-Key'), init.body ? JSON.parse(init.body) : null])
    if (method === 'GET') return Response.json({ items: [], total: 0, page: 2, size: 10 })
    if (path.endsWith('/announcements') && method === 'POST') {
      return new Response(JSON.stringify({ id }), { status: 201, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response(null, { status: 204 })
  })
  const key = '123e4567-e89b-42d3-a456-426614174000'
  const created = await createAnnouncement(config, key)
  assert.equal((await created.json()).id, id)
  await getAnnouncements(2, 10)
  await getAnnouncement(id)
  await updateAnnouncement(row, config)
  await setAnnouncementPublished(row, true)
  await deleteAnnouncement(row)
  assert.deepEqual(calls, [
    ['/api/admin/v1/announcements', 'POST', key, config],
    ['/api/admin/v1/announcements?page=2&size=10', 'GET', null, null],
    [`/api/admin/v1/announcements/${id}`, 'GET', null, null],
    [`/api/admin/v1/announcements/${id}`, 'PUT', null, { ...config, version: 7 }],
    [`/api/admin/v1/announcements/${id}/visibility`, 'PUT', null, { enabled: true, version: 7 }],
    [`/api/admin/v1/announcements/${id}?version=7`, 'DELETE', null, null],
  ])
})

test('public notice preview never receives staff credentials and cannot invalidate the staff session', async t => {
  setAccessToken('isolated-staff')
  t.after(() => setAccessToken(null))
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    if (path.startsWith('/api/mini/v1/')) {
      assert.equal(init.credentials, 'omit')
      assert.equal(init.headers.has('Authorization'), false)
      return Response.json({ detail: '未开放' }, { status: 401 })
    }
    assert.equal(init.credentials, 'same-origin')
    assert.equal(init.headers.get('Authorization'), 'Bearer isolated-staff')
    return Response.json({ code: 'VERSION_CONFLICT', detail: '请刷新' }, { status: 409 })
  })
  await assert.rejects(getHomeNotices(), e => e instanceof ApiError && e.status === 401)
  await assert.rejects(getHomeNotice(id), e => e instanceof ApiError && e.status === 401)
  assert.equal(getAccessToken(), 'isolated-staff')
  await assert.rejects(updateAnnouncement(row, config),
    e => e instanceof ApiError && e.status === 409 && e.code === 'VERSION_CONFLICT')
})
