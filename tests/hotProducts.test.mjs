import assert from 'node:assert/strict'
import test from 'node:test'
import { hotLabels, loadHotLabels } from '../src/api/homeContentDisplay.ts'
import { ApiError, getAccessToken, setAccessToken } from '../src/api/http.ts'
import {
  createHotManual, deleteHotManual, getHomeHotProducts, getHotCategories, getHotListings, getHotManual,
  getHotManuals, getHotMode, getHotThresholds, saveHotMode, saveHotThreshold, setHotManualEnabled,
  updateHotManual,
} from '../src/api/hotProducts.ts'
import {
  hotManualDraft, hotManualPreview, hotModeLabel, hotPrice, hotRows, manualEditable, mergeThresholdInputs,
  parseThreshold, reconcileModeRefresh, thresholdNote, thresholdUnchanged, toHotManualConfig,
} from '../src/views/hotContent.ts'
import { createUuidKey } from '../src/views/requestKey.ts'

const id = '9007199254740993'
const row = { id, version: 4 }
const draft = {
  saleProductNo: '  ZS88101  ', rowNo: 2, position: 2,
  startAt: '2026-12-20T00:00', endAt: '2026-12-20T00:00:01',
}
const config = toHotManualConfig(draft)

test('hot labels read all three dictionaries in one fresh authorized request and keep group order', async t => {
  const calls = []
  setAccessToken('hot-test')
  t.after(() => setAccessToken(''))
  const options = (...codes) => codes.map((code, index) => ({ code, label: code, sortOrder: index, enabled: true }))
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    const url = new URL(path, 'http://localhost')
    assert.equal(url.pathname, '/api/admin/v1/system/dicts')
    assert.equal(url.searchParams.has('history'), false)
    assert.equal(init.headers.get('Authorization'), 'Bearer hot-test')
    calls.push(url.searchParams.get('codes'))
    const modes = options('MANUAL', 'AUTO')
    modes[0].label = calls.length === 1 ? '手动' : '手动配置'
    return Response.json({
      operations_hot_mode: modes,
      operations_hot_status: options('PENDING', 'ENABLED', 'DISABLED'),
      operations_hot_display_phase: options('PENDING', 'DISABLED', 'SCHEDULED', 'ACTIVE', 'ENDED', 'INVALID'),
    })
  })
  const first = await loadHotLabels()
  assert.equal(first.complete, true)
  assert.deepEqual(Object.keys(first.modes), ['MANUAL', 'AUTO'])
  assert.equal(first.modes.MANUAL, '手动')
  assert.equal((await loadHotLabels()).modes.MANUAL, '手动配置')
  assert.deepEqual(calls, Array(2).fill('operations_hot_mode,operations_hot_status,operations_hot_display_phase'))
})

test('unknown, disabled or blank hot dictionary options are filtered and never complete the label set', async t => {
  const labels = hotLabels({
    operations_hot_mode: [
      { code: 'AUTO', label: '自动', enabled: false }, { code: 'MANUAL', label: '手动', enabled: true },
      { code: 'HYBRID', label: '混合', enabled: true },
    ],
    operations_hot_status: [{ code: 'PENDING', label: '待生效', enabled: true }],
    operations_hot_display_phase: [
      { code: 'ACTIVE', label: '展示中', enabled: true }, { code: 'INVALID', label: '  ', enabled: true },
    ],
  })
  assert.equal(labels.complete, false)
  assert.deepEqual(labels.modes, { MANUAL: '手动' })
  assert.deepEqual(labels.statuses, { PENDING: '待生效' })
  assert.deepEqual(labels.phases, { ACTIVE: '展示中' })
  t.mock.method(globalThis, 'fetch', async () => Response.json({ detail: '拒绝' }, { status: 403 }))
  await assert.rejects(loadHotLabels(), error => error instanceof ApiError && error.status === 403)
})

test('manual hot config validates product, row, position and Shanghai schedule', () => {
  assert.deepEqual(config, {
    saleProductNo: 'ZS88101', rowNo: 2, position: 2,
    startAt: '2026-12-20T00:00:00+08:00', endAt: '2026-12-20T00:00:01+08:00',
  })
  assert.equal(toHotManualConfig({ ...draft, rowNo: 1, position: 1 }).rowNo, 1)
  assert.equal(toHotManualConfig({ ...draft, rowNo: 9999 }).rowNo, 9999)
  for (const rowNo of [0, 10000, 1.5, '']) {
    assert.throws(() => toHotManualConfig({ ...draft, rowNo }), /排号/)
  }
  for (const position of [0, 3]) {
    assert.throws(() => toHotManualConfig({ ...draft, position }), /位置/)
  }
  for (const saleProductNo of ['', '  ', 'P'.repeat(41)]) {
    assert.throws(() => toHotManualConfig({ ...draft, saleProductNo }), /商品/)
  }
  for (const endAt of [draft.startAt, '2026-12-19T23:59', '', '2027-02-29T00:00']) {
    assert.throws(() => toHotManualConfig({ ...draft, endAt }), /排期|结束/)
  }
  const restored = hotManualDraft({
    ...row, saleProductNo: 'ZS88101', rowNo: 3, position: 1,
    startAt: '2026-12-19T16:00:00Z', endAt: '2026-12-20T00:00:00Z',
  })
  assert.deepEqual(restored, {
    saleProductNo: 'ZS88101', rowNo: 3, position: 1,
    startAt: '2026-12-20T00:00:00', endAt: '2026-12-20T08:00:00',
  })
  assert.equal(hotManualDraft().rowNo, 1)
  assert.equal(hotManualDraft().position, 1)
  const legacy = hotManualDraft({ ...row, saleProductNo: 'ZS88101', rowNo: 0, position: 0, startAt: '', endAt: '' })
  assert.equal(legacy.rowNo, 1)
  assert.equal(legacy.position, 1)
  assert.equal(legacy.startAt, '')
})

test('threshold input accepts only integers from 0 to one billion', () => {
  assert.equal(parseThreshold('0'), 0)
  assert.equal(parseThreshold(' 27 '), 27)
  assert.equal(parseThreshold(1000000000), 1000000000)
  assert.equal(parseThreshold('1000000000'), 1000000000)
  for (const value of ['', ' ', '-1', '1.5', '1000000001', '1e3', 'abc', -1, 1.5, 1000000001]) {
    assert.throws(() => parseThreshold(value), /阈值/)
  }
})

test('threshold note shows the active threshold and flags unsaved edits', () => {
  assert.equal(thresholdNote(null, '0', 0), '当前生效 0（默认阈值）')
  assert.equal(thresholdNote(3, '5', 5), '当前生效 5（单独设置）')
  assert.equal(thresholdNote(null, '7', 0), '当前生效 0（默认阈值），已修改未保存')
  assert.equal(thresholdNote(null, undefined, 0), '当前生效 0（默认阈值）')
  assert.equal(thresholdUnchanged('0', 0), true)
  assert.equal(thresholdUnchanged('7', 0), false)
  assert.equal(thresholdUnchanged(undefined, 0), true)
  assert.equal(thresholdUnchanged('', 0), false)
})

test('background refresh keeps unsaved threshold edits and drops removed products', () => {
  const items = [
    { saleProductNo: 'SP1', threshold: 0 },
    { saleProductNo: 'SP2', threshold: 5 },
    { saleProductNo: 'SP3', threshold: 9 },
  ]
  const merged = mergeThresholdInputs(items, new Set(['SP1', 'SP3']), { SP1: '7', SP3: '1', SP9: '3' })
  assert.deepEqual(merged, { SP1: '7', SP2: '5', SP3: '1' })
  assert.deepEqual(mergeThresholdInputs(items, new Set(['SP9']), { SP9: '3' }), { SP1: '0', SP2: '5', SP3: '9' })
  assert.deepEqual(mergeThresholdInputs([], new Set(['SP1']), { SP1: '7' }), {})
})

test('two-column preview groups items by row number and sorts left before right', () => {
  const rows = hotRows([
    { id: 'b', rowNo: 2, position: 1 },
    { id: 'a2', rowNo: 1, position: 2 },
    { id: 'a1', rowNo: 1, position: 1 },
    { id: 'c', rowNo: 3, position: 2 },
  ])
  assert.deepEqual(rows, [
    { rowNo: 1, left: { id: 'a1', rowNo: 1, position: 1 }, right: { id: 'a2', rowNo: 1, position: 2 } },
    { rowNo: 2, left: { id: 'b', rowNo: 2, position: 1 } },
    { rowNo: 3, right: { id: 'c', rowNo: 3, position: 2 } },
  ])
  assert.equal(hotPrice(10), '¥10.00')
  assert.equal(hotPrice(null), '—')
  assert.equal(manualEditable({ status: 'ENABLED' }), false)
  assert.equal(manualEditable({ status: 'PENDING' }), true)
  assert.equal(manualEditable({ status: 'DISABLED' }), true)
})

test('phone preview mode text prefers dictionary labels and falls back to built-in copy', () => {
  const labels = { modes: { AUTO: '按成交推荐', MANUAL: '手动配置（字典）' } }
  assert.equal(hotModeLabel('MANUAL', labels), '手动配置（字典）')
  assert.equal(hotModeLabel('AUTO', labels), '按成交推荐')
  assert.equal(hotModeLabel('MANUAL'), '手动配置')
  assert.equal(hotModeLabel('AUTO'), '按成交订单数推荐')
  assert.equal(hotModeLabel(undefined, labels), '按成交订单数推荐')
  assert.equal(hotModeLabel('MANUAL', { modes: { MANUAL: '  ' } }), '手动配置')
})

test('mode refresh keeps an unsaved choice and clears the stale base version once the server matches it', () => {
  assert.deepEqual(reconcileModeRefresh(true, 'MANUAL', 'AUTO'), { selectedMode: 'MANUAL', clearBaseVersion: false })
  assert.deepEqual(reconcileModeRefresh(true, 'MANUAL', 'MANUAL'), { selectedMode: 'MANUAL', clearBaseVersion: true })
  assert.deepEqual(reconcileModeRefresh(false, 'AUTO', 'MANUAL'), { selectedMode: 'MANUAL', clearBaseVersion: true })
  assert.deepEqual(reconcileModeRefresh(false, 'AUTO', 'AUTO'), { selectedMode: 'AUTO', clearBaseVersion: true })
})

test('manual editor hides stale image and price after changing product and keeps the chosen listing name', () => {
  const detail = {
    saleProductNo: 'OLD-1', productName: '旧商品', imageUrl: 'https://images.example.invalid/old.webp', priceFrom: 99,
  }
  assert.deepEqual(hotManualPreview(detail, 'OLD-1'), {
    productName: '旧商品', imageUrl: detail.imageUrl, priceFrom: 99, hidesSnapshot: false,
  })
  assert.deepEqual(hotManualPreview(detail, 'NEW-1', '新商品'), {
    productName: '新商品', imageUrl: null, priceFrom: null, hidesSnapshot: true,
  })
  assert.deepEqual(hotManualPreview(detail, 'NEW-1'), {
    productName: '', imageUrl: null, priceFrom: null, hidesSnapshot: true,
  })
  assert.deepEqual(hotManualPreview(detail, ''), {
    productName: '', imageUrl: null, priceFrom: null, hidesSnapshot: true,
  })
  assert.deepEqual(hotManualPreview(undefined, 'NEW-1', '新商品'), {
    productName: '新商品', imageUrl: null, priceFrom: null, hidesSnapshot: false,
  })
})

test('hot endpoints submit only editable fields with encoded product codes and string ids', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    const method = init.method ?? 'GET'
    calls.push([path, method, init.headers.get('Idempotency-Key'), init.body ? JSON.parse(init.body) : null])
    if (method === 'GET') return Response.json({ items: [], total: 0, page: 2, size: 10 })
    if (path === '/api/admin/v1/home/hot-manuals' && method === 'POST') {
      return new Response(JSON.stringify({ id }), { status: 201, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response(null, { status: 204 })
  })
  const key = createUuidKey()
  assert.match(key, /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/)
  const created = await createHotManual(config, key)
  assert.equal((await created.json()).id, id)
  await getHotMode()
  await saveHotMode(3, 'MANUAL')
  await getHotThresholds()
  await saveHotThreshold('ZS/01', 5)
  await saveHotThreshold('ZS1', 5, 2)
  await getHotManuals(2, 10)
  await getHotManual(id)
  await updateHotManual(row, config)
  await setHotManualEnabled(row, true)
  await deleteHotManual(row)
  await getHotCategories()
  await getHotListings('C1', 'a&b', 3)
  assert.deepEqual(calls, [
    ['/api/admin/v1/home/hot-manuals', 'POST', key, config],
    ['/api/admin/v1/home/hot-mode', 'GET', null, null],
    ['/api/admin/v1/home/hot-mode', 'PUT', null, { version: 3, mode: 'MANUAL' }],
    ['/api/admin/v1/home/hot-thresholds', 'GET', null, null],
    ['/api/admin/v1/home/hot-thresholds/ZS%2F01', 'PUT', null, { threshold: 5 }],
    ['/api/admin/v1/home/hot-thresholds/ZS1', 'PUT', null, { threshold: 5, version: 2 }],
    ['/api/admin/v1/home/hot-manuals?page=2&size=10', 'GET', null, null],
    [`/api/admin/v1/home/hot-manuals/${id}`, 'GET', null, null],
    [`/api/admin/v1/home/hot-manuals/${id}`, 'PUT', null, { ...config, version: 4 }],
    [`/api/admin/v1/home/hot-manuals/${id}/visibility`, 'PUT', null, { enabled: true, version: 4 }],
    [`/api/admin/v1/home/hot-manuals/${id}?version=4`, 'DELETE', null, null],
    ['/api/admin/v1/home/targets/categories', 'GET', null, null],
    ['/api/admin/v1/home/targets/listings?categoryCode=C1&keyword=a%26b&page=3&size=20', 'GET', null, null],
  ])
})

test('public hot preview never receives staff credentials and cannot invalidate the staff session', async t => {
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
  await assert.rejects(getHomeHotProducts(), e => e instanceof ApiError && e.status === 401)
  assert.equal(getAccessToken(), 'isolated-staff')
  await assert.rejects(saveHotMode(1, 'AUTO'),
    e => e instanceof ApiError && e.status === 409 && e.code === 'VERSION_CONFLICT')
})
