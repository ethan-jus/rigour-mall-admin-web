import test from 'node:test'
import assert from 'node:assert/strict'
import { ledgerLabel, transferDifference } from '../src/api/inventory.ts'

const entry = { bizType: 'TRANSFER_IN', bizNo: 'QS1', skuId: 'sku1', deltaAvailable: 0, deltaInTransit: -2 }
const line = { itemId: '1', qualifiedQty: 0, shortQty: 2, damagedQty: 0, rejectedQty: 0 }
const transfer = {
  items: [{ id: '1', skuId: 'sku1' }, { id: '2', skuId: 'sku1' }],
  receipts: [{ receiptNo: 'QS1', items: [line] }],
}

test('纯结差时不显示入库，有合格件时区分全收与含差异，不改其他流水', () => {
  assert.equal(ledgerLabel(entry), '调拨差异')
  assert.equal(ledgerLabel({ ...entry, deltaAvailable: 1 }), '调拨入库含差异')
  assert.equal(ledgerLabel({ ...entry, deltaAvailable: 2 }), '调拨入库')
  assert.equal(ledgerLabel({ ...entry, bizType: 'PURCHASE_IN' }), '备货验收')
})

test('仅按验收单和规格唯一对应且数量吻合时拆分差异，不能将同规格多行混算', () => {
  assert.equal(transferDifference(entry, transfer), '短少 2 件')
  assert.equal(transferDifference({ ...entry, deltaInTransit: -3 }, transfer), '差异 3 件')
  assert.equal(transferDifference({ ...entry, bizNo: 'QS2' }, transfer), '差异 2 件')
  const receipt = { receiptNo: 'QS1', items: [line, { ...line, itemId: '2', shortQty: 0, damagedQty: 2 }] }
  assert.equal(transferDifference(entry, { ...transfer, receipts: [receipt] }), '差异 2 件')
  assert.equal(transferDifference({ ...entry, deltaAvailable: 2 }, transfer), '')
})
