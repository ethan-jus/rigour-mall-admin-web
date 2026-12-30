import test from 'node:test'
import assert from 'node:assert/strict'
import { ref, shallowRef } from 'vue'
import { exportLedger } from '../src/api/inventory.ts'
import { tabs, useWarehouseList } from '../src/views/warehouseList.ts'

function setup() {
  const balance = { availableQty: 0, reservedQty: 6, inTransitQty: 2, safetyStockQty: 5 }
  const data = shallowRef({
    skus: ['01', '010'].map(id => ({ id, skuCode: id, productName: '毛巾', categoryCode: 'C' })),
    balances: Array.from({ length: 23 }, (_, i) => ({ ...balance, skuId: String(i) })),
    lots: [
      { id: 'a', skuId: '01', remainingQty: 1, sourceType: 'PURCHASE_IN' },
      { id: 'b', skuId: '01', remainingQty: 0, sourceType: 'MANUAL_IN' },
      { id: 'c', skuId: '010', remainingQty: 1, sourceType: 'MANUAL_IN' },
    ],
    ledger: [
      { lotId: 'a', skuId: '01', occurredAt: '2026-12-16T16:00:00Z', deltaInTransit: 2, bizType: 'PURCHASE_SHIP' },
      { lotId: 'a', skuId: '01', occurredAt: '2026-12-17T16:00:00Z', deltaInTransit: 0 },
      { lotId: 'b', skuId: '01', occurredAt: '2026-12-17T00:00:00Z', deltaInTransit: -1 },
    ],
    activities: [
      { no: 'FP1', status: 'INVOICE' },
      { no: 'CK1', status: 'PENDING', skuId: '01', taskLine: { reservedQty: 6, shortageQty: 1 } },
      { no: 'CK2', status: 'PENDING', skuId: '010', taskLine: { reservedQty: 0, shortageQty: 2 } },
    ],
    transfers: [],
  })
  const list = useWarehouseList(data, ref('W1'))
  list.switchView('库存明细')
  return { data, ...list }
}

test('首次进入按规格找货，全部占用也可用名称和规格组合检索', () => {
  const data = shallowRef({
    skus: [
      { id: 'a', productName: '台球桌刷', skuCode: 'K04', specSummary: '长柄' },
      { id: 'b', productName: '台球桌刷', skuCode: 'K05', specSummary: '短柄' },
    ],
    balances: [
      { skuId: 'a', availableQty: 3, reservedQty: 0 },
      { skuId: 'b', availableQty: 0, reservedQty: 2 },
    ],
    lots: [], activities: [], transfers: [],
  })
  const { view, filters, balances, total } = useWarehouseList(data, ref('W1'))
  assert.equal(view.value, '库存汇总')
  assert.equal(total.value, 2)
  filters.keyword = '桌刷 短柄'
  assert.deepEqual(balances.value.map(b => b.skuId), ['b'])
  filters.balance = 'available'
  assert.equal(total.value, 0)
  filters.keyword = 'k04'
  assert.equal(total.value, 1)
})

test('汇总到批次只查该规格，含无可用批次，往返两层保留条件、页码及条数，清除勾选', () => {
  const { view, filters, page, size, total, go, back, switchView, selected, current, stock } = setup()
  switchView('库存汇总')
  filters.balance = 'reserved'
  size.value = 10
  page.value = 2
  assert.equal(total.value, 23)
  go('入库批次', { skuId: '01' })
  assert.deepEqual(current(stock.value).map(r => r.lot.id), ['a', 'b'])
  filters.remainder = 'zero'
  selected.value = ['a']
  go('库存流水', { lotId: 'b' })
  assert.equal(total.value, 1)
  assert.deepEqual(selected.value, [])
  back()
  assert.equal(filters.remainder, 'zero')
  assert.equal(total.value, 1)
  switchView('库存汇总')
  assert.equal(view.value, '库存汇总')
  assert.equal(filters.balance, 'reserved')
  assert.equal(filters.skuId, '')
  assert.equal(size.value, 10)
  assert.equal(page.value, 2)
})

test('上海日期含全天边界，在途包含采购，流水与导出参数同步，重置不串到其他页', () => {
  const { filters, go, switchView, total, ledgerQuery, reset } = setup()
  go('库存流水', { skuId: '01', transitOnly: true })
  filters.from = filters.to = '2026-12-17'
  assert.equal(total.value, 2)
  filters.bizType = 'PURCHASE_SHIP'
  assert.equal(total.value, 1)
  assert.equal(ledgerQuery.value.transitOnly, true)
  assert.equal(ledgerQuery.value.skuId, '01')
  assert.equal(ledgerQuery.value.from, '2026-12-17')
  reset()
  assert.equal(total.value, 3)
  switchView('入库批次')
  assert.equal(total.value, 3)
})

test('明细缺货、占用以本仓任务行为准，旧发票单据不再进入仓库', () => {
  const { filters, go, total, count, tab, selected, size, page } = setup()
  assert.ok(!tabs.includes('申请发票'))
  assert.equal(count('全部'), 4)
  filters.keyword = 'FP1'
  assert.equal(total.value, 0)
  filters.keyword = ''
  filters.phase = 'shortage'
  assert.equal(count('待出库'), 2)
  assert.equal(total.value, 2)
  go('库存明细', { skuId: '01', phase: 'reserved' })
  assert.equal(count('待出库'), 1)
  filters.category = 'C'
  tab.value = '待出库'
  assert.equal(total.value, 1)
  selected.value = ['a']
  page.value = 2
  assert.deepEqual(selected.value, [])
  size.value = 50
  assert.equal(page.value, 1)
})

test('调拨按对仓、方向和状态共同过滤，保留全部命中行且待收只取本仓', () => {
  const { data, switchView, filters, transfers, incoming } = setup()
  const item = { skuId: '01', shippedQty: 6, qualifiedQty: 1, rejectedQty: 0, damagedQty: 0, shortQty: 0 }
  const row = { fromWarehouseId: 'W2', toWarehouseId: 'W1', status: 'PARTIAL_RECEIVED', items: [item, item] }
  data.value = { ...data.value, transfers: [
    row, { ...row, fromWarehouseId: 'W1', toWarehouseId: 'W2' }, { ...row, fromWarehouseId: 'W3' },
  ] }
  assert.equal(incoming.value.length, 4)
  switchView('调拨记录')
  Object.assign(filters, { direction: 'in', counterpart: 'W2', status: 'PARTIAL_RECEIVED', keyword: '毛巾' })
  assert.equal(transfers.value.length, 1)
  assert.equal(transfers.value[0].items.length, 2)
  filters.status = 'RECEIVED'
  assert.equal(transfers.value.length, 0)
})

test('导出按当前仓和已筛流水查询，不带翻页信息，服务端拒绝时不下载', async t => {
  const { go, ledgerQuery } = setup()
  go('库存流水', { skuId: '01', category: 'C', keyword: '运&单', transitOnly: true })
  t.mock.method(globalThis, 'fetch', async url => {
    const { pathname, searchParams } = new URL(url, 'http://localhost')
    assert.equal(pathname, '/api/admin/v1/supply/warehouses/W1/ledger/export')
    assert.deepEqual(Object.fromEntries(searchParams), { skuId: '01', category: 'C', keyword: '运&单', transitOnly: 'true' })
    return Response.json({}, { status: 403 })
  })
  await assert.rejects(exportLedger('W1', ledgerQuery.value), error => error.status === 403)
})

test('同仓撤销释放后历史占用流水不再指向不可访问的任务，其他任务保持可用', () => {
  const { data, relatedTask } = setup()
  const reserve = { bizNo: 'CK11', bizType: 'ORDER_RESERVE' }
  const release = { ...reserve, bizType: 'ORDER_RELEASE' }
  data.value = { ...data.value, ledger: [reserve] }
  assert.deepEqual(relatedTask(reserve), { taskNo: 'CK11' })
  data.value = { ...data.value, ledger: [release, reserve] }
  assert.equal(relatedTask(reserve), undefined)
  assert.deepEqual(relatedTask({ ...reserve, bizNo: 'CK1' }), { taskNo: 'CK1' })
  assert.deepEqual(relatedTask({ bizNo: 'PS1', bizType: 'ORDER_DEDUCT' }), { shipmentNo: 'PS1' })
})

test('各状态徽标预告点击后的实际行数，保留定位规格，排除不适用的阶段', () => {
  for (const name of ['在库', '待入库', '待出库', '全部']) {
    const { data, tab, count, total, filters } = setup()
    const item = { skuId: '01', shippedQty: 3, qualifiedQty: 0, rejectedQty: 0, damagedQty: 0, shortQty: 0 }
    data.value = { ...data.value, transfers: [{ toWarehouseId: 'W1', items: [item] }] }
    Object.assign(filters, { category: 'C', skuId: '01', phase: 'PENDING' })
    const expected = count(name)
    tab.value = name
    assert.equal(total.value, 1, name)
    assert.equal(expected, total.value, name)
  }
})

test('明细搜唯一已签收单号，所有状态共用关键词，换标签修改和刷新后数字与列表仍一致', () => {
  const { data, tab, filters, total, count, stock, reset } = setup()
  data.value = { ...data.value, activities: [
    ...data.value.activities,
    { no: 'PS1', skuId: '01', status: 'SIGNED', signedQty: 1, qty: 1 },
    { no: 'PS2', skuId: '01', status: 'SIGNED', signedQty: 1, qty: 1 },
    { no: 'PS3', skuId: '01', status: 'SHIPPED' },
    { no: 'SH1', skuId: '01', status: 'AFTERSALE' },
    { no: 'SH2', skuId: '01', status: 'RETURNED' },
  ] }
  filters.keyword = 'PS1'
  assert.deepEqual(tabs.map(count), [1, 0, 0, 0, 0, 1, 0, 0])
  for (const name of tabs) {
    const expected = count(name)
    tab.value = name
    assert.equal(filters.keyword, 'PS1')
    assert.equal(total.value, expected, name)
    if (expected) assert.equal(stock.value[0].activity.no, 'PS1')
  }
  filters.keyword = 'CK1'
  data.value = { ...data.value }
  assert.deepEqual(tabs.map(count), [1, 0, 0, 1, 0, 0, 0, 0])
  tab.value = '待出库'
  assert.equal(filters.keyword, 'CK1')
  assert.equal(stock.value[0].activity.no, 'CK1')
  filters.keyword = '查无此单'
  assert.deepEqual(tabs.map(count), Array(8).fill(0))
  tab.value = '待售后'
  reset()
  assert.deepEqual(tabs.map(count), [9, 2, 0, 2, 1, 2, 1, 1])
  tab.value = '全部'
  assert.equal(filters.keyword, '')
})

test('待入库按转出日单列，品类、供应商和日期与其他明细共用，顶部待收入口清空旧筛选', () => {
  const { data, filters, tab, count, incoming, total, switchView } = setup()
  const time = '2026-12-17T16:00:00Z'
  const old = '2026-12-17T15:59:59Z'
  const skus = [
    { id: '1', categoryCode: 'C', supplierCode: 'V' },
    { id: '2', categoryCode: 'C', supplierCode: 'W' },
    { id: '3', categoryCode: 'D', supplierCode: 'V' },
  ]
  const items = ['1', '2', '3', '1'].map((skuId, i) => ({
    skuId, lotId: 'L' + i, shippedQty: 1, qualifiedQty: 0, rejectedQty: 0, damagedQty: 0, shortQty: 0,
  }))
  data.value = { ...data.value, skus, activities: [],
    lots: items.map((item, i) => ({ ...item, id: item.lotId, remainingQty: 1, receivedAt: i === 3 ? old : time })),
    transfers: items.map((item, i) => ({ toWarehouseId: 'W1', items: [item], dispatchedAt: i === 0 ? old : time })),
  }
  filters.category = 'C'
  assert.deepEqual(tabs.map(count), [3, 3, 3, 0, 0, 0, 0, 0])
  tab.value = '待入库'
  filters.supplier = 'V'
  assert.deepEqual(tabs.map(count), [2, 2, 2, 0, 0, 0, 0, 0])
  tab.value = '在库'
  filters.from = '2026-12-18'
  filters.to = '2026-12-18'
  assert.deepEqual(tabs.map(count), [1, 1, 1, 0, 0, 0, 0, 0])
  tab.value = '待入库'
  assert.deepEqual(incoming.value.map(r => r.item.lotId), ['L3'])
  switchView('库存明细', {}, '待入库')
  assert.equal(total.value, 4)
  assert.equal(count('全部'), 4)
})

test('重置清除其他标签的出库及售后条件，当前标签本来为空也要刷新数字', () => {
  const { data, filters, tab, count, reset } = setup()
  data.value = { ...data.value, activities: [
    ...data.value.activities,
    { no: 'SH1', status: 'AFTERSALE', afterSale: { type: 'EXCHANGE', status: 'RETURNING' } },
  ] }
  tab.value = '待出库'
  filters.phase = 'reserved'
  tab.value = '待售后'
  filters.saleType = 'EXCHANGE'
  filters.saleStatus = 'RESEND'
  tab.value = '在库'
  assert.deepEqual(tabs.map(count), [5, 2, 0, 1, 0, 0, 0, 0])
  reset()
  assert.deepEqual(tabs.map(count), [5, 2, 0, 2, 0, 0, 1, 0])
  tab.value = '待出库'
  assert.equal(filters.phase, '')
  tab.value = '待售后'
  assert.deepEqual([filters.saleType, filters.saleStatus], ['', ''])
})

test('动态仓库各标签共用条件，独立记页，精确跳转、返回和缩页不串状态', () => {
  const first = setup()
  const lots = Array.from({ length: 65 }, (_, i) => ({ id: 'L' + i, skuId: '01', remainingQty: 1 }))
  first.data.value = { ...first.data.value, lots }
  assert.equal(first.size.value, 20)
  first.filters.keyword = '毛巾'
  first.size.value = 10
  first.page.value = 6
  first.selected.value = ['L50']
  first.tab.value = '待出库'
  assert.deepEqual(first.selected.value, [])
  assert.equal(first.filters.keyword, '毛巾')
  first.size.value = 50
  assert.equal(first.count('全部'), 67)
  first.tab.value = '全部'
  assert.equal(first.page.value, 6)
  assert.equal(first.size.value, 10)
  first.tab.value = '待出库'
  first.filters.keyword = '毛'
  first.tab.value = '全部'
  assert.equal(first.total.value, 67)
  assert.equal(first.page.value, 1)
  first.tab.value = '待出库'
  first.filters.keyword = 'CK1'
  assert.equal(first.count('全部'), 1)
  first.tab.value = '全部'
  assert.equal(first.filters.keyword, 'CK1')
  assert.equal(first.page.value, 1)
  first.filters.keyword = '毛巾'
  first.page.value = 6
  first.switchView('库存流水')
  first.filters.keyword = '旧关键字'
  first.switchView('库存明细')
  first.go('库存流水', { lotId: 'a' })
  assert.equal(first.filters.keyword, '')
  assert.equal(first.total.value, 2)
  const next = setup()
  next.data.value = { ...next.data.value, lots: lots.slice(0, 20) }
  next.resume(first.snapshot())
  next.back()
  assert.equal(next.page.value, 3)
  assert.equal(next.filters.keyword, '毛巾')
  next.tab.value = '待出库'
  assert.equal(next.filters.keyword, '毛巾')
  assert.equal(next.size.value, 50)
  next.switchView('库存流水')
  assert.equal(next.filters.keyword, '旧关键字')
})

test('完整快照的末页、清空和恢复覆盖全部流水，跳页不缩小撤销判断', () => {
  const { data, page, size, total, current, entries, switchView, relatedTask, filters } = setup()
  const ledger = Array.from({ length: 30001 }, (_, index) => ({ bizNo: '流水' + index, skuId: '01' }))
  ledger[0] = { ...ledger[0], bizType: 'ORDER_RELEASE' }
  ledger[30000] = { ...ledger[0], bizType: 'ORDER_RESERVE' }
  data.value = { ...data.value, ledger }
  switchView('库存流水')
  size.value = 100
  page.value = 301
  assert.equal(total.value, 30001)
  assert.deepEqual(current(entries.value), [ledger[30000]])
  assert.equal(relatedTask(ledger[30000]), undefined)
  filters.keyword = '不存在'
  assert.equal(page.value, 1)
  assert.equal(total.value, 0)
  filters.keyword = ''
  assert.equal(current(entries.value).length, 100)
})

test('规格追溯中各状态独立记页，跨路由恢复和徽标不读取普通标签的旧查询', () => {
  const first = setup()
  first.data.value = { ...first.data.value, lots: [
    ...first.data.value.lots,
    ...Array.from({ length: 15 }, (_, i) => ({ id: 'L' + i, skuId: '01', remainingQty: 1 })),
  ] }
  first.filters.keyword = '普通标签'
  first.tab.value = '在库'
  first.filters.keyword = '旧批次'
  first.tab.value = '全部'
  first.switchView('库存汇总')
  first.go('库存明细', { skuId: '01', phase: 'reserved' })
  assert.equal(first.count('在库'), 16)
  first.tab.value = '在库'
  first.size.value = 10
  first.page.value = 2
  assert.equal(first.count('全部'), 1)
  first.tab.value = '已签收'
  assert.equal(first.filters.skuId, '01')
  assert.equal(first.count('待出库'), 1)
  const next = setup()
  next.data.value = first.data.value
  next.resume(first.snapshot())
  next.tab.value = '全部'
  assert.equal(next.filters.skuId, '01')
  assert.equal(next.filters.phase, 'reserved')
  next.tab.value = '在库'
  assert.deepEqual([next.page.value, next.size.value, next.total.value], [2, 10, 16])
  next.reset()
  next.tab.value = '待出库'
  assert.deepEqual([next.filters.skuId, next.filters.phase, next.total.value], ['', '', 2])
  next.back()
  next.switchView('库存明细')
  assert.equal(next.filters.keyword, '旧批次')
  next.tab.value = '在库'
  assert.equal(next.filters.keyword, '旧批次')
})

test('待出库不含配送，待签收可筛未核实行，有实签依据的配送只计入已签收', () => {
  const { data, tab, stock, filters, count, verificationCount } = setup()
  data.value = { ...data.value, lots: [], activities: [
    { no: 'CK', status: 'PENDING' },
    { no: 'PS1', status: 'SHIPPED' },
    { no: 'PS2', status: 'UNVERIFIED' },
    { no: 'PS3', status: 'SIGNED', signedQty: 1, qty: 1 },
  ] }
  assert.deepEqual(tabs.map(count), [4, 0, 0, 1, 2, 1, 0, 0])
  filters.phase = 'SHIPPED'
  tab.value = '待出库'
  assert.deepEqual(stock.value.map(r => r.activity.no), ['CK'])
  tab.value = '待签收'
  assert.deepEqual(stock.value.map(r => r.activity.no), ['PS1', 'PS2'])
  assert.equal(verificationCount.value, 1)
  filters.phase = 'SHIPPED'
  assert.equal(verificationCount.value, 0)
  filters.phase = 'unverified'
  assert.equal(verificationCount.value, 1)
  assert.equal(count('待签收'), 1)
  assert.equal(stock.value[0].activity.no, 'PS2')
  tab.value = '已签收'
  assert.equal(stock.value[0].activity.no, 'PS3')
  tab.value = '待签收'
  assert.equal(filters.phase, 'unverified')
})

test('库存明细按业务时间合排后分页，同一时刻按长整型行号倒序，无时间置后', () => {
  const { data, size, page, current, stock, switchView } = setup()
  const time = '2026-12-17T00:00:00.123456Z'
  data.value = {
    ...data.value,
    lots: [
      { id: '9007199254740992', receivedAt: time, remainingQty: 1 },
      { id: '12', receivedAt: '2026-12-17T00:00:00Z', remainingQty: 1 },
    ],
    activities: [
      { no: 'CK1', status: 'PENDING', lineId: '9007199254740993', occurredAt: time },
      { no: 'CK2', status: 'PENDING', lineId: '1', occurredAt: '2026-12-17T00:00:00.123457Z' },
      { no: 'CK3', status: 'PENDING', occurredAt: null },
    ],
  }
  size.value = 2
  const ids = () => current(stock.value).map(row => row.lot?.id ?? row.activity.no)
  assert.deepEqual(ids(), ['CK2', 'CK1'])
  page.value = 2
  assert.deepEqual(ids(), ['9007199254740992', '12'])
  page.value = 3
  assert.deepEqual(ids(), ['CK3'])
  switchView('入库批次')
  assert.deepEqual(ids(), ['9007199254740992', '12'])
})
