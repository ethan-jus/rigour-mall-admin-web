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
