import assert from 'node:assert/strict'
import test from 'node:test'
import {
  deleteClub,
  coordinateText,
  previewClubCoordinate,
  listClubs,
  saveClub,
  saveClubLevelRules,
  updateClubStatus,
} from '../src/api/clubs.ts'

test('clubs api omits undefined ordered filter, creates with managers/attachments, saves level rules and deletes', async (t) => {
  const calls = []
  const responses = [
    Response.json({ items: [], total: 0, page: 1, size: 20 }),
    Response.json({
      club: { id: '126239212850159901', clubCode: 'CLB000001', name: '星河台球俱乐部', version: 1 },
      managers: [],
      attachments: [],
    }),
    Response.json({ id: '126239212850159901', status: 'DISABLED', version: 2 }),
    Response.json([{ levelCode: 'C', levelName: 'C 级俱乐部', minCompletedAmount: 10000, discountRate: 0.95 }]),
    new Response(null, { status: 204 }),
  ]
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init })
    return responses.shift()
  })

  await listClubs({ keyword: '星河', levelCode: 'A' }, 1, 20)
  const created = await saveClub({
    clubCode: '',
    coordCode: '112.45,34.62',
    name: '星河台球俱乐部',
    status: 'ENABLED',
    levelCode: 'NORMAL',
    provinceCode: '410000',
    cityCode: '410300',
    districtCode: '410311',
    detailAddress: '洛龙区开元大道 88 号',
    ownerName: '王总',
    ownerPhone: '13800138001',
    invoiceTitle: '洛阳星河台球有限公司',
    taxNo: '91410300MA000002XX',
    remark: '',
    managers: [{ memberName: '李店长', memberPhone: '13900139001' }],
    licenseFileName: 'license.jpg',
    licenseFileKey: 'file:99',
    photos: [{ fileName: 'front.jpg', fileKey: 'dev/catalog/front.jpg' }],
  })
  await updateClubStatus(created.club, 'DISABLED')
  await saveClubLevelRules([{ levelCode: 'C', levelName: 'C 级俱乐部', minCompletedAmount: 10000, discountRate: 0.95 }])
  await deleteClub({ ...created.club, version: 2 })

  assert.equal(calls[0].url, '/api/admin/v1/customer/clubs?keyword=%E6%98%9F%E6%B2%B3&levelCode=A&page=1&size=20')
  assert.equal(calls[1].url, '/api/admin/v1/customer/clubs')
  assert.equal(calls[1].init.method, 'POST')
  assert.equal('coordCode' in JSON.parse(calls[1].init.body), false)
  assert.equal(JSON.parse(calls[1].init.body).managers.length, 1)
  assert.equal(JSON.parse(calls[1].init.body).attachments.length, 2)
  assert.equal(calls[2].url, '/api/admin/v1/customer/clubs/126239212850159901/status')
  assert.equal(calls[3].url, '/api/admin/v1/customer/clubs/level-rules')
  assert.equal(calls[4].url, '/api/admin/v1/customer/clubs/126239212850159901?version=2')
})

test('档案保存前拦截不完整采购角色和重复手机号', async () => {
  const row = { name: '俱乐部', ownerName: '负责人', ownerPhone: '13900000000', managers: [] }
  await assert.rejects(saveClub({ ...row, ownerPhone: '' }), /负责人/)
  await assert.rejects(saveClub({ ...row, managers: [{ memberName: '', memberPhone: '13900000001' }] }), /店长/)
  await assert.rejects(saveClub({ ...row, managers: [{ memberName: '店长', memberPhone: row.ownerPhone }] }), /重复/)
})

const club = {
  name: '测试门店', clubCode: '', coordCode: '', status: 'ENABLED', levelCode: '',
  ownerName: '负责人', ownerPhone: '13900000000', managers: [{ memberName: '店长', memberPhone: '13900000001' }],
  provinceCode: '410000', cityCode: '410300', districtCode: '410311', detailAddress: '测试路 1 号',
  invoiceTitle: '', taxNo: '', remark: '', licenseFileKey: '', licenseFileName: '', photos: [],
}

test('新增和编辑均在请求前拦截空负责人、缺失区划、空白地址和超量照片', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}))
  for (const existing of [undefined, { id: '9', version: 1 }]) {
    await assert.rejects(saveClub({ ...club, ownerName: '', ownerPhone: '' }, existing), /负责人/)
    await assert.rejects(saveClub({ ...club, ownerPhone: '123' }, existing), /负责人/)
    for (const key of ['provinceCode', 'cityCode', 'districtCode']) {
      await assert.rejects(saveClub({ ...club, [key]: ' ' }, existing), /省.*市.*区/)
    }
    await assert.rejects(saveClub({ ...club, detailAddress: '   ' }, existing), /详细地址/)
    await assert.rejects(saveClub({ ...club, photos: Array(6).fill({ fileKey: 'x', fileName: '图' }) }, existing), /5 张/)
  }
  assert.equal(fetch.mock.callCount(), 0)
})

test('新增和编辑至少一位店长，忽略多余空行，禁止静默清空已有身份', async t => {
  const blank = { memberName: '', memberPhone: '' }
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}))
  for (const existing of [undefined, { id: '9', version: 1 }]) {
    for (const managers of [[], [blank], [...club.managers, { id: '8', ...blank }]]) {
      await assert.rejects(saveClub({ ...club, managers }, existing), /店长/)
    }
    await saveClub({ ...club, managers: [...club.managers, blank] }, existing)
    const body = JSON.parse(fetch.mock.calls.at(-1).arguments[1].body)
    assert.equal(body.levelCode, 'NORMAL')
    assert.deepEqual(body.managers, club.managers)
    assert.deepEqual(body.attachments, [])
  }
  assert.equal(fetch.mock.callCount(), 2)
})

test('03 原型清单、详情顺序和四个独立记录入口', async () => {
  const { readFileSync } = await import('node:fs')
  const page = readFileSync(new URL('../src/pages/Clubs.vue', import.meta.url), 'utf8')
  const labels = ['俱乐部名称', '省市', '负责人', '负责人电话', '等级', '已购商品总数', '已购金额',
    '已购订单数', '账期订单数', '账期未付金额', '售后数量', '申请开票数量']
  assert.deepEqual([...page.matchAll(/<th(?: [^>]*)?>([^<]+)<\/th>/g)].map(m => m[1]), ['序号', ...labels, '操作'])
  assert.deepEqual([...page.matchAll(/<dt>([^<]+)<\/dt>/g)].map(m => m[1]), ['俱乐部 ID', '俱乐部名称',
    '唯一坐标 ID', '负责人', '负责人电话', '店长', '店长电话', '所在区域', '详细地址', '营业执照', '门店照片', ...labels.slice(4)])
  assert.doesNotMatch(page, /toggleStatus|俱乐部状态|filters.status|v-model="draft.status"/)
  assert.equal((page.match(/class="link-btn" :disabled="busy" @click="openView/g) ?? []).length, 4)
  const { recordLayout } = await import('../src/views/userRecords.ts')
  const club = { clubCode: 'CLB1', name: '测试店', accountOrderCount: 2 }
  assert.equal(recordLayout('account', club, false).title, '账期订单 · 俱乐部 测试店（共 2 单）')
  assert.equal(recordLayout('account', club, true).headers[4], '收货地址')
})

test('俱乐部导入支持三种格式，全部重复时允许零条成功且不提交覆盖参数', async t => {
  const { importClubs } = await import('../src/api/clubs.ts')
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/admin/v1/master-data/clubs/import')
    assert.deepEqual([...init.body.keys()], ['file'])
    return Response.json({ created: 0 })
  })
  for (const ext of ['xlsx', 'xls', 'csv']) assert.equal(await importClubs(new File(['test'], 'a.' + ext)), 0)
  await assert.rejects(importClubs(new File(['test'], 'test.html')), /请选择/)
  assert.equal(fetch.mock.callCount(), 3)
})

test('俱乐部坐标只提交地址，预览只展示 GEO 坐标，档案保存不接收手工坐标', async t => {
  const controller = new AbortController()
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/admin/v1/customer/clubs/coordinate')
    assert.equal(init.method, 'POST')
    assert.deepEqual(JSON.parse(init.body), {
      provinceCode: '410000', cityCode: '410300', districtCode: '410311', detailAddress: '测试路 1 号',
    })
    assert.equal(init.signal, controller.signal)
    return Response.json({ coordCode: 'GEO-112.4000,34.6000@tianditu', message: '' })
  })
  const result = await previewClubCoordinate(club, controller.signal)
  assert.equal(coordinateText(result.coordCode), 'GEO-112.4000,34.6000')
  assert.equal(coordinateText('GEO-112.4000,34.6000@amap'), 'GEO-112.4000,34.6000')
  assert.equal(coordinateText(null), '')
})
