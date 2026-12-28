import test from 'node:test'
import assert from 'node:assert/strict'
import { inventoryRows, visibleStock } from '../src/api/inventory.ts'

test('出库阶段筛选在页签计数前生效，保留同一任务的多个商品行', () => {
  const data = {
    lots: [{ id: 'A', remainingQty: 1 }, { id: 'B', remainingQty: 0 }],
    activities: [
      { status: 'PENDING', no: 'CK1', lineId: '1' },
      { status: 'PENDING', no: 'CK1', lineId: '2' },
      { status: 'SHIPPED', no: 'PS1' },
      { status: 'INVOICE', no: 'FP1' },
    ],
  }
  const rows = inventoryRows(data)
  assert.equal(visibleStock(rows, '').length, 4)
  const pending = visibleStock(rows, 'PENDING')
  assert.deepEqual(pending.map(row => row.activity.lineId), ['1', '2'])
  assert.equal(pending.filter(row => row.status === '待出库').length, 2)
  assert.deepEqual(visibleStock(rows, 'SHIPPED').map(row => row.activity.no), ['PS1'])
  assert.equal(rows.length, 5)
  assert.ok(rows.every(row => row.activity?.status !== 'INVOICE'))
})
