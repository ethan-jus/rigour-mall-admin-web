import test from 'node:test'
import assert from 'node:assert/strict'
import { acceptanceTotals } from '../src/views/receiptRecord.ts'

const goods = { itemKind: 'SALE', shippedQty: 2, acceptedQty: 2, rejectedQty: 0 }
const gift = { itemKind: 'GIFT', shippedQty: 1, acceptedQty: 0, rejectedQty: 1 }

test('签收记录按整批核对商品和赠品，拒收出现在后页也需提示', () => {
  assert.equal(acceptanceTotals([goods]).label, '本批全部签收')
  assert.deepEqual(acceptanceTotals([...Array(10).fill(goods), gift]),
    { shipped: 21, accepted: 20, rejected: 1, label: '本批有拒收' })
})

test('历史实签或拒收数量缺失、矛盾、空批次时不推算全签', () => {
  for (const rows of [[], [{ ...goods, acceptedQty: null }], [{ ...goods, rejectedQty: null }],
    [goods, { ...gift, acceptedQty: 1 }]]) {
    const result = acceptanceTotals(rows)
    assert.equal(result.label, '本批数量待核实')
    assert.equal(result.accepted, null)
    assert.equal(result.rejected, null)
  }
})
