import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createBanner, deleteBanner, getBannerCategories, getBannerLanding, getBannerListings, getBanners,
  getHomeArticle, getHomeBanners, moveBanner, saveBannerInterval, setBannerEnabled, updateBanner,
} from '../src/api/banners.ts'
import { bannerLabels, loadBannerLabels } from '../src/api/bannerDisplay.ts'
import { ApiError, getAccessToken, setAccessToken } from '../src/api/http.ts'
import {
  bannerDraft, createBannerKey, imageAddress, inputTime, parseBannerContent,
  refreshDelay, sameTarget, toBannerConfig, validateBannerImage,
} from '../src/views/bannerContent.ts'

const id = '9007199254740993'
const row = {
  id, version: 7, previous: { id: '9007199254740992', version: 2 }, next: { id: '9007199254740994', version: 8 },
}
const draft = {
  ...bannerDraft(), title: '  活动  ', subtitle: '  ', content: '## 说明\n测试',
  startAt: '2026-12-20T00:00', endAt: '2026-12-20T00:00:01',
}
const base = '/api/admin/v1/banners'
const image = new File([Uint8Array.of(255, 216, 255)], 'cover.jpg', { type: 'image/jpeg' })

test('banner reads all three dictionaries in one fresh authorized request and keeps group-specific order', async t => {
  const calls = []
  setAccessToken('banner-test')
  t.after(() => setAccessToken(''))
  const options = (...codes) => codes.map((code, index) => ({ code, label: code, sortOrder: index, enabled: true }))
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    const url = new URL(path, 'http://localhost')
    assert.equal(url.pathname, '/api/admin/v1/system/dicts')
    assert.equal(url.searchParams.has('history'), false)
    assert.equal(init.headers.get('Authorization'), 'Bearer banner-test')
    calls.push(url.searchParams.get('codes'))
    const statuses = options('PENDING', 'ENABLED', 'DISABLED')
    statuses[0].label = calls.length === 1 ? '草稿' : '待确认'
    const phases = options('PENDING', 'DISABLED', 'SCHEDULED', 'ACTIVE', 'ENDED', 'INVALID')
    phases[0].label = '未发布'
    return Response.json({
      operations_banner_status: statuses, operations_banner_display_phase: phases,
      operations_banner_target_type: options('LISTING', 'ALL_CATEGORIES', 'CATEGORY'),
    })
  })
  const first = await loadBannerLabels()
  assert.equal(first.complete, true)
  assert.equal(first.statuses.PENDING, '草稿')
  assert.equal(first.phases.PENDING, '未发布')
  assert.deepEqual(Object.keys(first.targets), ['LISTING', 'ALL_CATEGORIES', 'CATEGORY'])
  assert.equal((await loadBannerLabels()).statuses.PENDING, '待确认')
  assert.deepEqual(calls, Array(2).fill('operations_banner_status,operations_banner_display_phase,operations_banner_target_type'))
})

test('unavailable or unknown dictionary options cannot introduce navigation or a fallback selection', async t => {
  const labels = bannerLabels({
    operations_banner_target_type: [
      { code: 'ALL_CATEGORIES', label: '全部', enabled: false }, { code: 'URL', label: '外链', enabled: true },
      { code: 'LISTING', label: '   ', enabled: true }, { code: 'CATEGORY', label: '分类', enabled: true },
    ],
  })
  assert.equal(labels.complete, false)
  assert.deepEqual(labels.targets, { CATEGORY: '分类' })
  assert.deepEqual(labels.statuses, {})
  assert.deepEqual(labels.phases, {})
  assert.throws(() => toBannerConfig({ ...draft, targetType: 'URL' }), /跳转/)
  t.mock.method(globalThis, 'fetch', async () => Response.json({ detail: '拒绝' }, { status: 403 }))
  await assert.rejects(loadBannerLabels(), error => error instanceof ApiError && error.status === 403)
})

test('Shanghai wall time is sent with an explicit offset, dates stay ordered across UTC midnight', () => {
  const result = toBannerConfig(draft)
  assert.equal(result.title, '活动')
  assert.equal(result.subtitle, null)
  assert.equal(result.startAt, '2026-12-20T00:00:00+08:00')
  assert.equal(result.endAt, '2026-12-20T00:00:01+08:00')
  assert.equal(inputTime('2026-12-19T16:00:00Z'), '2026-12-20T00:00:00')
  assert.equal(inputTime(result.endAt), draft.endAt)
  for (const endAt of [draft.startAt, '2026-12-19T23:59', '', '2027-02-29T00:00']) {
    assert.throws(() => toBannerConfig({ ...draft, endAt }), /排期/)
  }
  assert.equal(refreshDelay(result.startAt, result.endAt, 200), 800)
  assert.equal(refreshDelay(result.endAt, result.endAt, 0), 100)
  assert.equal(refreshDelay(result.endAt, null, 0), 60000)
  assert.equal(refreshDelay(result.endAt, '2027-01-10T01:00:00Z', 0), 60000)
})

test('lengths are in code points, and unsupported HTML or links cannot be saved', () => {
  const max = { ...draft, title: '🏆'.repeat(100), subtitle: '文'.repeat(300), content: '🎱'.repeat(20000) }
  assert.equal(toBannerConfig(max).content, max.content)
  for (const field of ['title', 'subtitle', 'content']) {
    assert.throws(() => toBannerConfig({ ...max, [field]: max[field] + '字' }))
  }
  for (const content of ['', '  ', '<script>alert(1)</script>', '<!--注释-->', '![图](https://example.org)', '[点此](url)']) {
    assert.throws(() => toBannerConfig({ ...draft, content }), /正文/)
  }
  assert.equal(toBannerConfig({ ...draft, content: '1 < 2' }).content, '1 < 2')
})

test('article parser preserves paragraph breaks, groups lists and treats unrecognized syntax as plain text', () => {
  assert.deepEqual(parseBannerContent(' # 主标题 \r\n## 次标题\r### 小节\n- 一\n* 二\n说明\n下一行\n\n#### 原样\n<div>'), [
    { type: 'heading', level: 1, text: '主标题' },
    { type: 'heading', level: 2, text: '次标题' },
    { type: 'heading', level: 3, text: '小节' },
    { type: 'list', items: ['一', '二'] },
    { type: 'paragraph', text: '说明\n下一行' },
    { type: 'paragraph', text: '#### 原样\n<div>' },
  ])
})

test('invalid legacy targets must be reselected and no stale product can be sent with a category', () => {
  const legacy = bannerDraft({ targetType: 'NOTICE', categoryCode: 'old', saleProductNo: 'stale' })
  assert.equal(legacy.targetType, '')
  assert.throws(() => toBannerConfig({ ...draft, targetType: legacy.targetType }), /跳转/)
  assert.throws(() => toBannerConfig({ ...draft, targetType: 'CATEGORY' }), /品类/)
  const category = { ...draft, targetType: 'CATEGORY', categoryCode: 'C1', saleProductNo: 'stale' }
  assert.equal(toBannerConfig(category).saleProductNo, null)
  assert.equal(toBannerConfig({ ...category, targetType: 'ALL_CATEGORIES' }).categoryCode, null)
  assert.throws(() => toBannerConfig({ ...category, targetType: 'LISTING', saleProductNo: '' }), /商品/)
})

test('local validation checks MIME, signature and exact 8 MiB boundary before browser decoding', async () => {
  await validateBannerImage(image)
  const png = new File([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), new Uint8Array(8 * 1024 * 1024 - 8)],
    'cover.png', { type: 'image/png' })
  await validateBannerImage(png)
  await validateBannerImage(new File(['RIFF0000WEBP'], 'cover.webp', { type: 'image/webp' }))
  for (const invalid of [
    new File([png, 'x'], 'large.png', { type: 'image/png' }),
    new File([image], 'fake.png', { type: 'image/png' }),
    new File(['<svg>'], 'fake.jpg', { type: 'image/jpeg' }),
    new File([], 'empty.jpg', { type: 'image/jpeg' }),
  ]) await assert.rejects(validateBannerImage(invalid))
  assert.equal(imageAddress('javascript:alert(1)'), '')
  assert.equal(imageAddress('http://example.test/image'), '')
})

test('multipart creates reuse one request key and edits preserve the existing image when omitted', async t => {
  const key = createBannerKey()
  assert.match(key, /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/)
  const calls = []
  const config = toBannerConfig(draft)
  const unsafe = { ...config, enabled: true, imageKey: 'untrusted', targetUrl: 'untrusted', version: 90 }
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    const { body, headers } = init
    assert.equal(headers.has('Content-Type'), false)
    assert.equal(body.get('config').type, 'application/json')
    const fields = JSON.parse(await body.get('config').text())
    calls.push([path, init.method, headers.get('Idempotency-Key'), fields, body.get('image')?.name])
    return new Response(null, { status: init.method === 'POST' ? 201 : 204 })
  })
  await createBanner(unsafe, image, key)
  await createBanner(unsafe, image, key)
  await updateBanner(row, unsafe)
  await updateBanner(row, unsafe, image)
  const create = [base, 'POST', key, config, image.name]
  const edit = [`${base}/${id}`, 'PUT', null, { ...config, version: row.version }]
  assert.deepEqual(calls, [create, create, [...edit, undefined], [...edit, image.name]])
})

test('read and selection call only Banner endpoints and submit the chosen public business codes', async t => {
  const paths = []
  t.mock.method(globalThis, 'fetch', async path => {
    paths.push(path)
    return Response.json([])
  })
  await getBanners(2, 10)
  await getBannerCategories()
  await getBannerListings('C1', 'a&b', 3)
  assert.deepEqual(paths, [
    `${base}?page=2&size=10`, `${base}/targets/categories`, `${base}/targets/listings?categoryCode=C1&keyword=a%26b&page=3&size=20`,
  ])
})

test('adjacent versions and direction are preserved, including a neighbor outside the current page', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    calls.push([path, init.method, init.body ? JSON.parse(init.body) : null])
    return new Response(null, { status: 204 })
  })
  assert.throws(() => moveBanner({ ...row, previous: null }, 'UP'), /相邻/)
  await moveBanner(row, 'UP')
  await moveBanner(row, 'DOWN')
  await setBannerEnabled(row, false)
  await deleteBanner(row)
  await saveBannerInterval({ version: 3, intervalSeconds: 5, hotRecommendMode: 'MANUAL' })
  assert.deepEqual(calls, [
    [`${base}/${id}/position`, 'PUT', { version: 7, direction: 'UP', neighborId: row.previous.id, neighborVersion: 2 }],
    [`${base}/${id}/position`, 'PUT', { version: 7, direction: 'DOWN', neighborId: row.next.id, neighborVersion: 8 }],
    [`${base}/${id}/visibility`, 'PUT', { version: 7, enabled: false }],
    [`${base}/${id}?version=7`, 'DELETE', null],
    ['/api/admin/v1/home/banner-interval', 'PUT', { intervalSeconds: 5, version: 3 }],
  ])
})

test('public preview never receives staff credentials and cannot invalidate the staff session', async t => {
  setAccessToken('isolated-staff')
  t.after(() => setAccessToken(null))
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    if (path.startsWith('/api/mini/v1/')) {
      assert.equal(init.credentials, 'omit')
      assert.equal(init.headers.has('Authorization'), false)
      return Response.json({ detail: '未开放' }, { status: 401 })
    }
    assert.equal(init.headers.get('Authorization'), 'Bearer isolated-staff')
    return Response.json({ code: 'VERSION_CONFLICT', detail: '请刷新' }, { status: 409 })
  })
  await assert.rejects(getHomeBanners(), e => e.status === 401)
  await assert.rejects(getHomeArticle(id), e => e.status === 401)
  assert.equal(getAccessToken(), 'isolated-staff')
  await assert.rejects(updateBanner(row, toBannerConfig(draft)),
    e => e instanceof ApiError && e.status === 409 && e.code === 'VERSION_CONFLICT')
})

test('refuse changed destinations and recheck buyability and category ownership on the public product page', async t => {
  const target = { type: 'LISTING', categoryCode: 'CAT', saleProductNo: 'S-1' }
  let product = { ...target, buyable: true, name: '测试商品' }
  t.mock.method(globalThis, 'fetch', async path => {
    assert.equal(path, '/api/mini/v1/catalog/products/S-1')
    return Response.json(product)
  })
  assert.equal((await getBannerLanding(target)).product.name, product.name)
  assert.equal(sameTarget(target, { ...target, saleProductNo: 'S-2' }), false)
  product.buyable = false
  await assert.rejects(getBannerLanding(target), /不可用/)
  product = { ...product, buyable: true, categoryCode: 'OTHER' }
  await assert.rejects(getBannerLanding(target), /不可用/)
})
