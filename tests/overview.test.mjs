import test from 'node:test'
import assert from 'node:assert/strict'
import {
  box, cards, checkPending, flow, loadOverview, lowStock, money, overviewAccess, pendingDetail, pendingTotal, warehousePath,
} from '../src/api/overview.ts'

test('01 流程、指标顺序和原型跳转目标保持一致', () => {
  const steps = flow({ shipments: { shipped: 5, signed: 4 }, policy: { hours: 36 } })
  assert.deepEqual(steps.map(s => s.label), ['俱乐部客户下单','待出库商品','已出货列表','签收列表','售后退换货'])
  assert.deepEqual(steps.map(s => s.page), ['orders','pending','fulfillment','fulfillment','afterSales'])
  assert.equal(steps[2].num, 5)
  assert.equal(steps[3].num, 4)
  assert.match(steps[3].sub, /36 小时/)
  const list = cards({ orders: { total: 12, payable: 1234.5, newThisMonth: 3 },
    receipts: { received: 123, outstanding: 10, terms: '7/30' }, users: 0 })
  assert.deepEqual(list.map(c => c.label), ['订单数','订单金额','已收款','未收款（账期）','俱乐部数','用户数','商品数','供应商数'])
  assert.deepEqual(list.map(c => c.page), ['orders','orders','receivables','receivables','clubs','users','products','suppliers'])
  assert.deepEqual(list.slice(0, 4).map(c => c.value), [12,'¥1,234.50','¥123.00','¥10.00'])
  assert.equal(list[0].foot, '本月新增 3 单')
  assert.match(list[3].foot, /7\/30/)
  assert.equal(list[5].value, 0)
  assert.equal(money(null), '—')
  assert.equal(money(0), '¥0.00')
})

test('01 今日待办与流程条按行计数，分仓、同规格实购和赠品不能合并', () => {
  const sale = { itemKind: 'SALE', skuCode: 'X', quantity: 5, boxQty: 6, unit: '个' }
  const groups = [{ rows: [sale, { ...sale, itemKind: 'GIFT' }] }, { rows: [sale] }, { rows: [] }]
  assert.equal(pendingTotal(groups), 3)
  assert.equal(flow({ groups })[1].num, 3)
  assert.equal(pendingTotal(groups.slice(1)), 1)
  assert.equal(pendingTotal([]), 0)
  assert.equal(pendingTotal(undefined), undefined)
  assert.equal(box(sale), '1 箱 = 6 个')
  assert.equal(box({ ...sale, boxQty: 0 }), '')
  assert.deepEqual([0,4,5,6].filter(n => n < lowStock), [0,4])
})

test('01 仓库菜单按授权单元匹配，详情和跳转校验按业务仓及履约行查询，均只读', async t => {
  const row = { warehouseId: '126239212850159700', id: '126239212850159701' }
  const menus = [{ permissionCode: 'warehouseDetail', resourceId: '42', path: '/warehouse/42' }]
  assert.equal(warehousePath(menus, row.warehouseId), undefined)
  assert.equal(warehousePath(menus, '42'), '/warehouse/42')
  const paths = []
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(init.method ?? 'GET', 'GET')
    paths.push(path)
    return Response.json({})
  })
  await loadOverview()
  await pendingDetail(row)
  await checkPending(row)
  const base = '/api/admin/v1/overview'
  const line = base + '/warehouses/' + row.warehouseId + '/pending/' + row.id
  assert.deepEqual(paths, [base, line, line + '/check'])
})

test('刷新同一账号的会话保留任务，切换账号、权限或可见仓库时清空', () => {
  const session = { username: 'a', permissions: { overview: 'ALL', warehouseDetail: 'UNIT' },
    menus: [{ permissionCode: 'warehouseDetail', resourceId: '1' }] }
  const key = overviewAccess(session)
  assert.equal(overviewAccess({ ...session, permissions: { warehouseDetail: 'UNIT', overview: 'ALL' } }), key)
  assert.notEqual(overviewAccess({ ...session, username: 'b' }), key)
  assert.notEqual(overviewAccess({ ...session, permissions: { overview: 'ALL' } }), key)
  assert.notEqual(overviewAccess({ ...session, menus: [] }), key)
  assert.notEqual(overviewAccess(null), key)
})
