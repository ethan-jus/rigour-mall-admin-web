import assert from 'node:assert/strict'
import test from 'node:test'
import { masterWorkbook } from '../src/api/workbook.ts'
import { exportUsers } from '../src/api/users.ts'

test('模板不带筛选，俱乐部导出保留 false、状态和区划，用户两种格式共用查询条件', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method ?? 'GET'])
    return new Response(null, { status: 403 })
  })
  const book = masterWorkbook('clubs', '俱乐部')
  const denied = error => error.status === 403
  await assert.rejects(book.template(), denied)
  await assert.rejects(book.export({
    keyword: ' A & B ', levelCode: '', ordered: 'false', cityCode: '410300', status: 'DISABLED',
  }), denied)
  const filter = { keyword: ' 甲 ', clubId: '9223372036854775806', regStart: '2026-12-01', status: '' }
  await assert.rejects(exportUsers(filter, 'csv'), denied)
  await assert.rejects(exportUsers(filter, 'xlsx'), denied)
  await assert.rejects(exportUsers({ ...filter, regEnd: '2026-11-30' }, 'xlsx'), /开始时间/)
  const users = '/api/admin/v1/identity/users/export?keyword=%E7%94%B2&clubId=9223372036854775806&regStart=2026-12-01'
  assert.deepEqual(calls, [
    ['/api/admin/v1/master-data/clubs/template', 'GET'],
    ['/api/admin/v1/master-data/clubs/export?keyword=A+%26+B&ordered=false&cityCode=410300&status=DISABLED', 'GET'],
    [users, 'GET'], [users + '&format=xlsx', 'GET'],
  ])
})

test('批量新增复用上传契约，拦截空文件和超限文件，不吞掉服务端行号和重复文件错误', async t => {
  const book = masterWorkbook('clubs', '俱乐部')
  const file = new File(['test'], 'club.xlsx')
  const responses = [
    Response.json({ created: 3 }),
    Response.json({ detail: '第 4 行，店长手机号格式不正确' }, { status: 400 }),
    Response.json({ detail: '该文件已导入' }, { status: 409 }),
    Response.json({}),
  ]
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/admin/v1/master-data/clubs/import')
    assert.equal(init.method, 'POST')
    assert.equal(init.body.get('file').name, 'club.xlsx')
    return responses.shift()
  })
  for (const invalid of [new File([], 'a.xlsx'), new File(['x'], 'a.csv'), new File([new Uint8Array(2097153)], 'a.xlsx')]) {
    await assert.rejects(book.import(invalid), /xlsx/)
  }
  assert.equal(fetch.mock.callCount(), 0)
  assert.equal(await book.import(file), 3)
  await assert.rejects(book.import(file), /第 4 行/)
  await assert.rejects(book.import(file), /已导入/)
  await assert.rejects(book.import(file), /结果异常/)
})
