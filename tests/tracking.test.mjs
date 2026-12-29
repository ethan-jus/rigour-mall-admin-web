import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTrace, receiptProgress, trackingPath } from '../src/api/tracking.ts'

test('售后查询使用业务编号及仓库和明细范围，地址中不包含承运商、运单或个人信息', () => {
  const url = trackingPath({
    kind: 'EXCHANGE_SHIP', no: 'SH1', orderNo: 'DD1', warehouseId: '3', itemId: '9007199254740997',
    trackingNo: 'SF000001', carrier: '顺丰',
  })
  assert.equal(url, '/api/admin/v1/logistics/EXCHANGE_SHIP/SH1?orderNo=DD1&warehouseId=3&itemId=9007199254740997')
  assert.equal(trackingPath({ kind: 'TRANSFER', no: 'DB01' }), '/api/admin/v1/logistics/TRANSFER/DB01')
  assert.equal(trackingPath({ kind: 'PURCHASE', no: 'FH1', planId: '5', arrivals: false }),
    '/api/admin/v1/logistics/PURCHASE/FH1?planId=5&arrivals=false')
})

test('打开仅查询缓存，主动刷新使用同一配送批次并支持取消', async t => {
  const path = trackingPath({ kind: 'CUSTOMER', no: 'PS1', orderNo: 'DD1' })
  const controller = new AbortController()
  const methods = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/admin/v1/logistics/CUSTOMER/PS1?orderNo=DD1')
    assert.equal(init.signal, controller.signal)
    methods.push(init.method)
    return Response.json({ state: 'SIGNED', nodes: [] })
  })
  assert.equal((await loadTrace(path, false, controller.signal)).state, 'SIGNED')
  await loadTrace(path, true, controller.signal)
  assert.deepEqual(methods, ['GET', 'POST'])
})

test('补录只通过原授权路径的 JSON 提交并保留前导零', async t => {
  const path = trackingPath({ kind: 'TRANSFER', no: 'DB1' })
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/admin/v1/logistics/TRANSFER/DB1')
    assert.equal(init.method, 'POST')
    assert.equal(init.headers.get('Content-Type'), 'application/json')
    assert.deepEqual(JSON.parse(init.body), { phoneTail: '0123' })
    return Response.json({ subscription: 'CLOSED', nodes: [] })
  })
  await loadTrace(path, true, new AbortController().signal, '0123')
})

test('批次回执和本商品实签各自保留核验依据', () => {
  const acceptedAt = '2026-01-02T00:00:00Z'
  assert.deepEqual(receiptProgress({ acceptedAt, needsCheck: true }, 1), [
    { label: '本批签收待核实', time: acceptedAt }, { label: '本商品实签 1 件' },
  ])
  assert.deepEqual(receiptProgress({ acceptedAt }, undefined, true), [
    { label: '客户已收货', time: acceptedAt }, { label: '本商品实签待核实' },
  ])
  assert.deepEqual(receiptProgress({ completedAt: acceptedAt, state: 'SIGNED' }), [])
})
