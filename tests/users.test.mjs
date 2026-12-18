import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { deleteUser, listUsers, updateUser } from '../src/api/users.ts'

test('用户管理移除状态筛选、列表列、编辑和查看字段，不提供冻结操作', () => {
  const page = readFileSync(new URL('../src/pages/Users.vue', import.meta.url), 'utf8')
  const headers = [...page.matchAll(/<th(?: [^>]*)?>([^<]+)<\/th>/g)].map(match => match[1])
  assert.deepEqual(headers, [
    '序号', '用户名字', '手机号', '浏览商品', '下单商品总数', '所属俱乐部', '已购金额',
    '已购订单数', '账期订单数', '账期未付金额', '售后数量', '申请开票数量', '操作',
  ])
  assert.match(page, /colspan="13"/)
  assert.doesNotMatch(page, /用户状态|冻结|解冻|users\.status|draft\.status|filters\.status|updateUserStatus/)
})

test('用户操作区按原型只保留直接导出 Excel 和同步小程序用户两个按钮', () => {
  const page = readFileSync(new URL('../src/pages/Users.vue', import.meta.url), 'utf8')
  const toolbar = page.match(/<section[^>]*>([\s\S]*?)<\/section>/)[1]
  const buttons = [...toolbar.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)]
  assert.deepEqual(buttons.map(([, body]) => body.replace(/<[^>]+>|\s/g, '')), ['⇩导出用户数据', '⟳同步小程序用户'])
  assert.doesNotMatch(toolbar, /<select|用户导出格式/)
  assert.match(buttons[0][0], /can\('users.export'\)/)
  assert.match(page, /exportUsers\(applied.value, 'xlsx'\)/)
})

test('用户查询不按状态筛选，保存只提交资料并保留 64 位俱乐部 ID', async (t) => {
  const calls = []
  const responses = [
    Response.json({ items: [], total: 0, page: 1, size: 20 }),
    Response.json({ user: { id: '126239212850159700', userNo: 'U0001', version: 2 } }),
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

  assert.equal(
    calls[0].url,
    '/api/admin/v1/identity/users?keyword=%E5%BC%A0%E4%B8%89&clubId=126239212850159888&regStart=2026-12-01&page=1&size=20',
  )
  assert.equal(calls[1].url, '/api/admin/v1/identity/users/126239212850159700')
  assert.equal(calls[1].init.method, 'PUT')
  assert.equal(JSON.parse(calls[1].init.body).primaryClubId, '126239212850159888')
  assert.equal('status' in JSON.parse(calls[1].init.body), false)
  assert.equal(calls.length, 2)
})

test('用户资料不提交已核验手机号和账号状态，自动归属不写成手动指定', async t => {
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const body = JSON.parse(init.body)
    assert.equal('verifiedPhone' in body, false)
    assert.equal('status' in body, false)
    assert.equal(body.primaryClubId, null)
    assert.equal(body.remark, '客服备注')
    return Response.json({})
  })
  await updateUser({ displayName: '甲', primaryClubId: '', remark: ' 客服备注 ' },
    { id: '8000', version: 1, clubId: '7000', primaryClubId: null, status: 'ACTIVE' })
})

test('注册日期倒置时阻止请求', () => {
  assert.throws(() => listUsers({ regStart: '2026-12-02', regEnd: '2026-12-01' }), /开始时间/)
})

test('历史冻结用户未绑定手机号且无备注时可编辑，旧表单中的状态不能解冻用户', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}))
  const user = { id: '123', verifiedPhone: null, status: 'FROZEN', version: 1 }
  await updateUser({ displayName: '甲', primaryClubId: '', status: 'ACTIVE', remark: ' ' }, user)
  assert.equal(fetch.mock.callCount(), 1)
  const [url, init] = fetch.mock.calls[0].arguments
  assert.equal(url, '/api/admin/v1/identity/users/123')
  assert.deepEqual(JSON.parse(init.body), { version: 1, displayName: '甲', primaryClubId: null, remark: null })
})

test('原型主列表姓名独占一行、手机号使用正文样式，保留五个独立查看入口', () => {
  const page = readFileSync(new URL('../src/pages/Users.vue', import.meta.url), 'utf8')
  const table = page.split('<tbody>')[1].split('</tbody>')[0]
  assert.match(table, /<td><b>\{\{ item.displayName .*?\}\}<\/b><\/td>\s*<td>\{\{ item.verifiedPhone .*?\}\}<\/td>/)
  assert.doesNotMatch(table, /userNo|muted|暂未绑定俱乐部/)
  assert.deepEqual([...table.matchAll(/openView\(item, '([a-z]+)'\)/g)].map(m => m[1]), ['browse', 'paid', 'account', 'after', 'invoice'])
  assert.match(page, /用户列表清单/)
  assert.match(page, /size: 10/)
  assert.match(page, /<Pager numbered/)
  assert.doesNotMatch(page, /clubCode|用户全景档案|tab-count/)
})

test('用户详情和编辑表单按有效原型排序，保留已核验手机号只读及编辑权限', () => {
  const page = readFileSync(new URL('../src/pages/Users.vue', import.meta.url), 'utf8')
  assert.deepEqual([...page.matchAll(/<dt>(.+?)<\/dt>/g)].map(m => m[1]), [
    '用户 ID', '用户名字', '手机号', '所属俱乐部', '来源渠道', '最后登录', '下单商品总数',
    '已购金额', '已购订单数', '账期订单数', '账期未付金额', '售后数量', '申请开票数量', '浏览商品次数',
  ])
  assert.deepEqual([...page.matchAll(/<label for="user-[^"]+">([^<]+)/g)].map(m => m[1]), [
    '用户名字', '手机号', '所属俱乐部', '来源渠道', '注册时间', '最后登录', '用户备注',
  ])
  assert.match(page, /<input id="user-phone" [^>]*readonly/)
  assert.match(page, /v-if="can\('users.edit'\)"[^>]+>编辑该记录/)
  assert.match(page, /保存修改/)
})

test('用户记录弹窗与页签各自的列、标题和总数来自所选用户', async () => {
  const { recordLayout, duration } = await import('../src/views/userRecords.ts')
  const user = { displayName: '甲', browseCount: 61, paidOrderCount: 4, accountOrderCount: 3, afterSaleCount: 2, invoiceCount: 1 }
  const layout = (tab, embedded = false) => recordLayout(tab, user, embedded)
  assert.deepEqual(layout('browse').headers, ['小程序界面', '停留时长', '访问时间'])
  assert.equal(layout('browse').total, 61)
  assert.equal(layout('paid').title, '已购订单 · 用户 甲（共 4 单）')
  assert.deepEqual(layout('paid').headers, ['订单编号', '商品明细', '订单金额', '支付状态', '签收状态', '订单明细'])
  assert.deepEqual(layout('account').headers, ['订单编号', '商品明细', '挂账金额', '签收状态', '订单明细', '电子合同'])
  for (const tab of ['paid', 'account']) {
    assert.deepEqual(layout(tab, true).headers, ['订单编号', '商品明细', '商品金额', '签收时间', '收货地址', '订单明细'])
  }
  assert.deepEqual(layout('after').headers, ['售后单号', '售后商品', '类型 / 状态', '售后阶段', '处理结果', '售后快递', '申请时间', '订单明细'])
  assert.deepEqual(layout('after', true).headers, ['售后单号', '商品', '类型', '原因', '处理结果', '订单明细'])
  assert.deepEqual(layout('invoice').headers, ['申请单号', '发票抬头', '开票金额', '发票类型', '状态', '发票文件', '订单明细'])
  assert.deepEqual([null, 0, 84, 3610].map(duration), ['—', '00:00', '01:24', '60:10'])
})

test('售后阶段区分退货与换货，驳回、取消和未知状态不误报成功', async () => {
  const { afterProgress } = await import('../src/views/userRecords.ts')
  const result = (status, aftersaleType = 'EXCHANGE') => afterProgress({ status, aftersaleType })
  assert.equal(result('COMPLETED').result, '重新补发商品')
  assert.equal(result('COMPLETED', 'RETURN_REFUND').result, '商品已退货')
  assert.equal(result('PENDING_REVIEW').phase, '待售后')
  assert.equal(result('REJECTED').phase, '已驳回')
  assert.equal(result('CANCELLED').phase, '已取消')
  assert.equal(result('UNKNOWN').phase, '—')
})

test('用户操作按查看、编辑、删除排序，删除单独授权，确认之前不发送请求', () => {
  const page = readFileSync(new URL('../src/pages/Users.vue', import.meta.url), 'utf8')
  const ops = page.split('<div class="op-group">')[1].split('</div>')[0]
  assert.deepEqual([...ops.matchAll(/<button [^>]+>([^<]+)<\/button>/g)].map(m => m[1]), ['查看', '编辑', '删除'])
  assert.match(page, /canDelete = computed\(\(\) => can\('users'\) && can\('users.delete'\)\)/)
  assert.match(ops, /v-if="canDelete"[^>]*@click="openDelete\(item\)">删除/)
  assert.doesNotMatch(page.split('function openDelete')[1].split('function submitDelete')[0], /deleteUser\(/)
  const dialog = page.split('title="删除确认"')[1].split('</EditorDialog>')[0]
  assert.match(dialog, /确定删除「.*」吗？删除后该记录将从列表移除，操作不可恢复。/)
  assert.match(dialog, /@click="closeDialog">取消<.*\s+.*@click="submitDelete">确认删除</)
})

test('删除用户带上原始长 ID 和所选版本，拒绝及版本冲突不会重试或降级为账号状态操作', async t => {
  const statuses = [403, 409, 204]
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: statuses.shift() }))
  const user = { id: '126239212850159700', version: 7 }
  for (const status of [403, 409]) await assert.rejects(deleteUser(user), { status })
  await deleteUser(user)
  assert.equal(fetch.mock.callCount(), 3)
  for (const { arguments: [url, init] } of fetch.mock.calls) {
    assert.equal(url, '/api/admin/v1/identity/users/126239212850159700?version=7')
    assert.equal(init.method, 'DELETE')
    assert.equal(init.body, undefined)
  }
})
