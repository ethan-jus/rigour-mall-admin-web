import { taskLink } from '../src/views/customerAcceptance.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { listFulfillmentTasks, taskTarget } from '../src/api/inventory.ts'

test('出库行使用本仓任务，配送和待核实行使用配送批次，不对无任务订单行或售后猜测单号', () => {
  const row = { status: 'PENDING', no: 'CK1', orderNo: 'DD1' }
  assert.equal(taskTarget(row), undefined)
  assert.deepEqual(taskTarget({ ...row, taskLine: { taskAvailable: true } }), { taskNo: 'CK1' })
  for (const status of ['SHIPPED', 'UNVERIFIED']) {
    assert.deepEqual(taskTarget({ ...row, status, no: 'PS1' }), { shipmentNo: 'PS1' })
  }
  assert.equal(taskTarget({ status: 'AFTERSALE', no: 'PS1' }), undefined)
})

test('本仓精确查询保留长 ID，服务端忽略条件、近似匹配或返回多条时禁止误办', async t => {
  let result = { items: [{ shipmentNo: 'PS10' }], total: 1, page: 1, size: 10 }
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, '/api/admin/v1/supply/warehouses/9007199254740993/fulfillment-tasks?page=1&size=10&stage=SHIPPED&shipmentNo=PS1')
    return Response.json(result)
  })
  const load = () => listFulfillmentTasks('9007199254740993', 1, '', { size: 10, stage: 'SHIPPED', shipmentNo: 'PS1' })
  await assert.rejects(load(), /定位/)
  result = { ...result, items: [{ shipmentNo: 'PS1' }], total: 2 }
  await assert.rejects(load(), /定位/)
  result.total = 1
  assert.deepEqual(await load(), result)
  result = { ...result, total: 0, items: [] }
  assert.deepEqual(await load(), result)
})

test('库存任务按钮按整单阶段和本仓权限显示，未查全时保留核对入口', () => {
  const ship = { taskNo: 'CK1' }
  const delivery = { shipmentNo: 'PS1' }
  const actions = ['warehouseDetail.ship', 'warehouseDetail.accept']
  const ready = { ...ship, stage: 'READY_TO_SHIP', canShip: true }
  const sent = { ...delivery, shippedAt: '2026-01-01', stage: 'SHIPPED', canAccept: true }
  const tasks = { items: [ready, sent], total: 2 }
  assert.equal(taskLink(ship, tasks, actions), '办理出库')
  assert.equal(taskLink(ship, tasks, []), '查看出库详情')
  assert.equal(taskLink(delivery, tasks, actions), '登记签收')
  assert.equal(taskLink(delivery, tasks, []), '查看配送详情')
  ready.canShip = false
  assert.equal(taskLink(ship, tasks, actions), '查看出库详情')
  ready.stage = 'WAITING_STOCK'
  assert.equal(taskLink(ship, tasks, actions), '查看缺货详情')
  sent.acceptanceNo = 'QS1'
  assert.equal(taskLink(delivery, tasks, actions), '查看签收记录')
  const history = { shipmentNo: 'PS2' }
  assert.equal(taskLink(history, tasks, actions), undefined)
  assert.equal(taskLink(history, { ...tasks, total: 3 }, actions), '查看配送详情')
  assert.equal(taskLink(ship, undefined, actions), '查看出库详情')
})

test('库存行仅直接办理或核对异常，交易正常签收、只读和预取缺失仍可从详情查询', () => {
  const actions = ['warehouseDetail.accept', 'warehouseDetail.ship']
  const target = taskTarget({ no: 'PS1', status: 'SHIPPED', qty: 1, signedQty: 1 })
  const task = { shipmentNo: 'PS1', stage: 'SHIPPED', shippedAt: '2026-01-01', canAccept: false }
  const tasks = { items: [task], total: 1 }
  const shortcut = () => taskLink(target, tasks, actions, 'inventory')
  assert.equal(shortcut(), undefined)
  assert.equal(taskLink(target, undefined, actions, 'inventory'), undefined)
  assert.equal(taskLink(target, { items: [], total: 101 }, actions, 'inventory'), undefined)
  task.tradeReceiptStatus = 'ACCEPTED'
  assert.equal(shortcut(), undefined)
  assert.equal(taskLink(target, tasks, actions), '查看配送详情')
  task.tradeReceiptStatus = 'EXCEPTION'
  assert.equal(shortcut(), '核对签收')
  delete task.tradeReceiptStatus
  task.canAccept = true
  assert.equal(shortcut(), '登记签收')
  assert.equal(taskLink(target, tasks, [], 'inventory'), undefined)
  task.acceptanceNo = 'QS1'
  assert.equal(taskLink(target, tasks, actions), '查看签收记录')
  assert.equal(shortcut(), undefined)
  const ready = { taskNo: 'CK1', stage: 'READY_TO_SHIP', canShip: true }
  tasks.items = [ready]
  assert.equal(taskLink(ready, tasks, actions, 'inventory'), '办理出库')
  assert.equal(taskLink(ready, tasks, [], 'inventory'), undefined)
  ready.stage = 'WAITING_STOCK'
  assert.equal(taskLink(ready, tasks, actions, 'inventory'), undefined)
})

test('仓管登记后按整批检查拒收，赠品拒收时保留签收记录入口，全签时收进详情', () => {
  const target = taskTarget({ no: 'PS1', status: 'UNVERIFIED', qty: 1, signedQty: 1 })
  const sale = { itemKind: 'SALE', shippedQty: 1, acceptedQty: 1, rejectedQty: 0 }
  const gift = { itemKind: 'GIFT', shippedQty: 1, acceptedQty: 0, rejectedQty: 1 }
  const task = { shipmentNo: 'PS1', stage: 'SHIPPED', canAccept: false, acceptanceNo: 'QS1', lines: [sale, gift] }
  const tasks = { items: [task], total: 1 }
  const actions = ['warehouseDetail.accept']
  assert.equal(taskLink(target, tasks, actions, 'inventory'), '查看签收记录')
  assert.equal(taskLink(target, tasks, []), '查看签收记录')
  gift.acceptedQty = 1
  gift.rejectedQty = 0
  assert.equal(taskLink(target, tasks, actions, 'inventory'), undefined)
  assert.equal(taskLink(target, tasks, actions), '查看签收记录')
})

test('同任务不同批次保留任务需求，登记和回执只使用本批实购和赠品，缺少批次数量时不代填', async t => {
  const line = { itemKind: 'SALE', lineId: '11', skuCode: 'SKU', quantity: 8, shippedQty: 8, batchShippedQty: 4 }
  const gift = { ...line, itemKind: 'GIFT', quantity: 1, shippedQty: 1, batchShippedQty: 1 }
  const batch = { taskNo: 'CK1', stage: 'SHIPPED', shipmentNo: 'PS2', canAccept: true, lines: [line, gift] }
  const first = { ...batch, shipmentNo: 'PS1', canAccept: false, lines: [line, { ...gift, batchShippedQty: 0 }] }
  let items = [first, batch]
  t.mock.method(globalThis, 'fetch', async () => Response.json({ items, total: items.length, size: 10, page: 1 }))
  const load = () => listFulfillmentTasks('1', 1, '', { taskNo: 'CK1', size: 10 })
  const page = await load()
  assert.deepEqual(page.items[0].lines.map(l => l.shippedQty), [4])
  assert.deepEqual(page.items[1].lines.map(l => l.shippedQty), [4, 1])
  assert.equal(page.items[1].lines[0].quantity, 8)
  for (const bad of [undefined, null, -1, 0.5, 9]) {
    items = [{ ...batch, lines: [{ ...line, batchShippedQty: bad }, gift] }]
    const result = (await load()).items[0]
    assert.equal(result.canAccept, false)
    assert.equal(result.lines.length, 0)
    assert.match(result.acceptanceBlockedReason, /核实/)
  }
  items = [first, first]
  await assert.rejects(load(), /定位/)
  items = [first, { ...batch, taskNo: 'CK2' }]
  await assert.rejects(load(), /定位/)
})
