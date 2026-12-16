import assert from 'node:assert/strict'
import test from 'node:test'
import {
  deleteClub,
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
  ownerName: '负责人', ownerPhone: '13900000000', managers: [],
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

test('新建时空白店长行不产生采购身份，允许默认等级和无附件，编辑不能清空已有行冒充移除', async t => {
  const managers = [{ memberName: '', memberPhone: '' }]
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}))
  await saveClub({ ...club, managers })
  const body = JSON.parse(fetch.mock.calls[0].arguments[1].body)
  assert.equal(body.levelCode, 'NORMAL')
  assert.deepEqual(body.managers, [])
  assert.deepEqual(body.attachments, [])
  await assert.rejects(saveClub({ ...club, managers }, { id: '9', version: 1 }), /店长/)
  assert.equal(fetch.mock.callCount(), 1)
})
