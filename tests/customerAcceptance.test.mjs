import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError, setAccessToken } from '../src/api/http.ts'
import { acceptTask } from '../src/api/inventory.ts'
import { acceptAll, acceptanceBody, acceptanceDraft, acceptanceStep, canRegister } from '../src/views/customerAcceptance.ts'
import { shortageLabel, statuses } from '../src/views/stockPlan.ts'

const lineId = '9007199254740995'
const task = {
  taskNo: 'CK01', version: 7, shipmentNo: 'PS01', shippedAt: '2026-12-15T16:00:45.123456Z', canAccept: true, stage: 'SHIPPED',
  lines: [
    { itemKind: 'SALE', lineId, shippedQty: 60 },
    { itemKind: 'GIFT', lineId, shippedQty: 1 },
  ],
}
const draft = {
  localTime: '2026-12-16T00:00:45.124', proofKeys: ['proof'],
  quantities: [{ acceptedQty: 58, rejectedQty: 2 }, { acceptedQty: 0, rejectedQty: 1 }],
}
const now = Date.parse('2026-12-16T00:00:00Z')
const prepare = (changes, shipment = task) => acceptanceBody(shipment, { ...draft, ...changes }, 'accept-1', now)

test('签收按本仓已发任务和权限开放，已登记、未接入和缺失批次均不允许', () => {
  assert.equal(canRegister(task), true)
  for (const changes of [
    { canAccept: false }, { canAccept: undefined }, { stage: 'READY_TO_SHIP' },
    { stage: 'CANCELLED' }, { acceptanceNo: 'QS01' }, { shipmentNo: null }, { shippedAt: null },
  ]) {
    const row = { ...task, ...changes }
    assert.equal(canRegister(row), false)
    assert.throws(() => prepare({}, row), /不可登记/)
  }
})

test('实签和拒收须逐行主动填写，未核清短少、超量、小数、负数和漏行均拒绝', () => {
  const initial = acceptanceDraft(task)
  assert.equal(initial.quantities.length, 2)
  assert.ok(initial.quantities.every(line => line.acceptedQty === '' && line.rejectedQty === ''))
  assert.throws(() => prepare({ quantities: initial.quantities }), /实签和拒收/)
  assert.throws(() => prepare({ quantities: draft.quantities.slice(0, 1) }), /所有实发明细/)
  for (const [acceptedQty, rejectedQty] of [[60, ''], [59, 0], [60, 1], [58.5, 1.5], [61, -1], [-1, 61]]) {
    assert.throws(() => prepare({ quantities: [{ acceptedQty, rejectedQty }, draft.quantities[1]] }), /第 1 行/)
  }
  assert.throws(() => prepare({ quantities: [draft.quantities[0], { acceptedQty: 0, rejectedQty: 0 }] }), /第 2 行/)
  assert.deepEqual(prepare({}).lines, [
    { itemKind: 'SALE', lineId, acceptedQty: 58, rejectedQty: 2 },
    { itemKind: 'GIFT', lineId, acceptedQty: 0, rejectedQty: 1 },
  ])
})

test('北京时间按 UTC 提交，拒绝出库前同毫秒和未来时间，允许精确边界', () => {
  assert.equal(prepare({}).acceptedAt, '2026-12-15T16:00:45.124Z')
  for (const localTime of ['', '2026-11-31T11:22', '2026-12-16T00:00', '2026-12-16T00:00:45.123',
    '2026-12-16T08:00:00.001', '2026-12-16T08:00Z']) {
    assert.throws(() => prepare({ localTime }), /签收时间/)
  }
  assert.equal(prepare({ localTime: '2026-12-16T08:00' }).acceptedAt, '2026-12-16T00:00:00.000Z')
  assert.equal(prepare({ localTime: '2026-12-16T00:00:45.123' }, { ...task, shippedAt: '2026-12-15T16:00:45.123000Z' })
    .acceptedAt, '2026-12-15T16:00:45.123Z')
})

test('签收单或有效物流回单必填，最多十张并拒绝重复或空凭证', () => {
  const ten = Array.from({ length: 10 }, (_, i) => 'proof-' + i)
  for (const proofKeys of [[], [' '], ['a', 'a'], [...ten, 'extra']]) {
    assert.throws(() => prepare({ proofKeys }), /凭证/)
  }
  assert.deepEqual(prepare({ proofKeys: ten }).proofKeys, ten)
})

test('签收绑定业务仓和配送批次，原样重试保留版本、请求键和凭证，缺单号和冲突不能报成功', async t => {
  const calls = []
  setAccessToken('warehouse-test')
  t.after(() => setAccessToken(null))
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/admin/v1/supply/warehouses/9007199254740993/fulfillment-tasks/CK01/acceptances')
    assert.equal(init.headers.get('Authorization'), 'Bearer warehouse-test')
    assert.equal(init.method, 'POST')
    calls.push(JSON.parse(init.body))
    if (calls.length === 1) throw new TypeError('网络中断')
    if (calls.length === 2) return Response.json({ acceptanceNo: 'QS01' }, { status: 201 })
    if (calls.length === 3) return Response.json({}, { status: 201 })
    return Response.json({ code: 'VERSION_CONFLICT' }, { status: 409 })
  })
  const send = () => acceptTask('9007199254740993', task.taskNo, prepare({}))
  await assert.rejects(send(), /网络中断/)
  assert.deepEqual(await send(), { acceptanceNo: 'QS01' })
  assert.deepEqual(calls[0], {
    requestKey: 'accept-1', shipmentNo: 'PS01', version: 7, proofKeys: ['proof'],
    acceptedAt: '2026-12-15T16:00:45.124Z', lines: prepare({}).lines,
  })
  assert.deepEqual(calls[1], calls[0])
  await assert.rejects(send(), /登记单号/)
  await assert.rejects(send(), e => e instanceof ApiError && e.code === 'VERSION_CONFLICT')
  assert.equal(calls.length, 4)
})

test('仓储撤销不等于备齐或交易取消，待审停止和已批保留均明确显示履约已撤销', () => {
  assert.equal(statuses.CLOSED, '已停止')
  for (const status of ['CLOSED', 'APPROVED']) {
    assert.equal(shortageLabel({ sourceCancelled: true, status, sourceShortageQty: null }), '原单履约已撤销')
  }
})

test('全部签收按实际发货填入所有页实购和赠品，保留已有拒收与凭证，禁止替已签任务填数', () => {
  const batch = { ...task, lines: Array.from({ length: 26 }, (_, i) => ({ ...task.lines[i % 2], lineId: String(i) })) }
  const form = { ...draft, ...acceptanceDraft(batch), localTime: draft.localTime, proofKeys: draft.proofKeys }
  acceptAll(batch, form)
  assert.deepEqual(form.quantities[24], { acceptedQty: 60, rejectedQty: 0 })
  assert.deepEqual(form.quantities[25], { acceptedQty: 1, rejectedQty: 0 })
  assert.equal(acceptanceBody(batch, form, 'key', now).lines.length, 26)
  form.quantities[25] = { acceptedQty: 0, rejectedQty: 1 }
  acceptAll(batch, form)
  assert.equal(form.quantities[25].rejectedQty, 1)
  const initial = acceptanceDraft(task)
  acceptAll({ ...task, acceptanceNo: 'QS' }, initial)
  assert.equal(initial.quantities[0].acceptedQty, '')
})

test('签收引导先核对结果，填完时间和凭证也不能跳过，逐项提示下一步', () => {
  const form = acceptanceDraft(task)
  assert.equal(acceptanceStep(task, draft, undefined).field, 'mode')
  assert.equal(acceptanceStep(task, form, 'manual').index, 0)
  acceptAll(task, form)
  assert.equal(acceptanceStep(task, form, 'all').field, 'time')
  form.localTime = draft.localTime
  assert.equal(acceptanceStep(task, form, 'all').field, 'proof')
  form.proofKeys = draft.proofKeys
  assert.equal(acceptanceStep(task, form, 'all'), undefined)
  assert.equal(acceptanceStep(task, draft, 'manual'), undefined)
})

test('底部提示定位后页首个错误数量，明确填 0 后按整批检查', () => {
  const batch = { ...task, lines: [...Array(10).fill(task.lines[0]), task.lines[1]] }
  const form = { ...draft, quantities: [...Array(10).fill(draft.quantities[0]), { acceptedQty: 0, rejectedQty: '' }] }
  assert.equal(acceptanceStep(batch, form, 'manual').index, 10)
  form.quantities[10].rejectedQty = 0
  const step = acceptanceStep(batch, form, 'manual')
  assert.match(step.message, /第 11 行.*应为 1 件/)
  assert.throws(() => prepare(form, batch), /第 11 行/)
  form.quantities[10].rejectedQty = 1
  assert.equal(acceptanceStep(batch, form, 'manual'), undefined)
})

test('凭证上传前提示同毫秒早于出库和未来时间，重新取时保留数量与凭证', () => {
  const form = { ...draft, localTime: '2026-12-16T00:00:45.123', proofKeys: [] }
  const check = () => acceptanceStep(task, form, 'manual', now)
  assert.equal(check().field, 'time')
  assert.match(check().message, /早于出库/)
  form.proofKeys = ['proof']
  form.localTime = '2026-12-16T08:00:00.001'
  assert.match(check().message, /晚于当前/)
  assert.equal(acceptanceStep(task, form, 'manual', now + 1), undefined)
  assert.equal(form.localTime, '2026-12-16T08:00:00.001')
  form.localTime = '2026-12-16T08:00:00.000'
  assert.equal(check(), undefined)
  assert.deepEqual(form.proofKeys, ['proof'])
  assert.deepEqual(form.quantities, draft.quantities)
})
