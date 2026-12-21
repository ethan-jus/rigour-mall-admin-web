import { computed, reactive, ref, watch, type Ref } from 'vue'
import {
  inventoryRows, pendingLines, stockTime, visibleStock, type Balance, type Entry, type Inventory,
} from '../api/inventory.ts'
import { saleStage } from '../api/afterSale.ts'

export const views = ['库存明细', '库存汇总', '入库批次', '调拨记录', '库存流水'] as const
export const tabs = ['全部', '待入库', '待出库', '已实签', '待核实', '申请发票', '待售后', '已售后', '在库'] as const
type View = typeof views[number]
type Tab = typeof tabs[number]

export const balanceTests = {
  stored: { label: '有在库', test: (b: Balance) => b.availableQty + b.reservedQty > 0 },
  available: { label: '有可用', test: (b: Balance) => b.availableQty > 0 },
  zero: { label: '零可用', test: (b: Balance) => b.availableQty === 0 },
  reserved: { label: '有占用', test: (b: Balance) => b.reservedQty > 0 },
  transit: { label: '有在途', test: (b: Balance) => b.inTransitQty > 0 },
  low: { label: '低于安全库存', test: (b: Balance) => b.availableQty < b.safetyStockQty },
}

const empty = {
  keyword: '', category: '', supplier: '', skuId: '', lotId: '', phase: '',
  balance: '' as keyof typeof balanceTests | '', source: '', remainder: '',
  direction: '', counterpart: '', status: '', from: '', to: '',
  saleType: '', saleStatus: '',
  bizType: '', operatorName: '', transitOnly: false,
}

type Filters = typeof empty
type Location = { view: View; tab: Tab; page: number; size: number; filters: Filters }

export function useWarehouseList(data: Ref<Inventory>, warehouseId: Ref<string>) {
  const view = ref<View>('库存明细')
  const activeTab = ref<Tab>('全部')
  const filters = reactive({ ...empty })
  const page = ref(1)
  const size = ref(20)
  const positions = new Map<string, Location>()
  const tab = computed({ get: () => activeTab.value, set: selectTab })
  const selected = ref<string[]>([])
  const trail = ref<{ source: Location; query: Partial<Filters>; tabs: Map<string, Location> }[]>([])
  const trace = computed(() => trail.value.at(-1))
  const previous = computed(() => trace.value?.source.view)
  const tabPositions = computed(() => trace.value?.tabs ?? positions)
  const skus = computed(() => new Map(data.value.skus.map(s => [s.id, s])))
  const sku = (id: string | null) => id ? skus.value.get(id) : undefined

  function keywordMatches(filters: Filters, ...values: (string | null | undefined)[]) {
    if (!filters.keyword) return true
    const term = filters.keyword.toLowerCase()
    return values.some(text => text?.toLowerCase().includes(term))
  }
  function matchesWith(filters: Filters, id: string | null, ...other: (string | null | undefined)[]) {
    const product = sku(id)
    if (filters.category && filters.category !== (product?.categoryCode || product?.categoryName)) return false
    if (filters.supplier && filters.supplier !== (product?.supplierCode || product?.supplierName)) return false
    if (filters.skuId && id !== filters.skuId) return false
    return keywordMatches(filters, product?.productName, product?.productCode, product?.skuCode,
      product?.specSummary, product?.categoryName, ...other)
  }
  const matches = (id: string | null, ...other: (string | null | undefined)[]) => matchesWith(filters, id, ...other)
  function during(time?: string | null, filtersForDate = filters) {
    if (!filtersForDate.from && !filtersForDate.to) return true
    if (!time) return false
    const day = stockTime(time).slice(0, 10)
    return (!filtersForDate.from || day >= filtersForDate.from) && (!filtersForDate.to || day <= filtersForDate.to)
  }
  const balances = computed(() => data.value.balances.filter(b =>
    matches(b.skuId) && (!filters.balance || balanceTests[filters.balance].test(b))))
  const ledgerQuery = computed(() => {
    const { keyword, category, supplier, skuId, lotId, from, to, bizType, operatorName, transitOnly } = filters
    return { keyword, category, supplier, skuId, lotId, from, to, bizType, operatorName, transitOnly }
  })
  // 整单撤销保留原预占流水，任务列表已不再提供办理入口。始终用全仓流水核对。
  const released = computed(() => new Set(data.value.ledger.flatMap(e => e.bizType === 'ORDER_RELEASE' ? [e.bizNo] : [])))
  function relatedTask(entry: Entry) {
    if (entry.bizType === 'ORDER_RESERVE' && !released.value.has(entry.bizNo)) return { taskNo: entry.bizNo }
    if (entry.bizType === 'ORDER_DEDUCT') return { shipmentNo: entry.bizNo }
  }
  const entries = computed(() => data.value.ledger.filter(e =>
    (!filters.lotId || e.lotId === filters.lotId) && (!filters.bizType || e.bizType === filters.bizType) &&
    (!filters.operatorName || e.operatorName === filters.operatorName) && (!filters.transitOnly || !!e.deltaInTransit) &&
    during(e.occurredAt) && matches(e.skuId, e.bizNo, e.lotId, e.operatorName)))
  const transfers = computed(() => data.value.transfers.flatMap(t => {
    const incoming = t.toWarehouseId === warehouseId.value
    const other = incoming ? t.fromWarehouseId : t.toWarehouseId
    if ((filters.direction && filters.direction !== (incoming ? 'in' : 'out')) ||
        (filters.counterpart && filters.counterpart !== other) || (filters.status && filters.status !== t.status) ||
        !during(t.dispatchedAt)) return []
    const items = t.items.filter(i => matches(i.skuId, i.lotId, t.transferNo, t.trackingNo, t.fromName, t.toName))
    return items.length ? [{ transfer: t, items }] : []
  }))
  const pendingRows = computed(() => pendingLines(data.value.transfers, warehouseId.value))
  const rows = computed(() => inventoryRows(data.value))
  function incomingFor(query: Filters) {
    return pendingRows.value.filter(({ transfer: t, item: i }) =>
      during(t.dispatchedAt, query) && matchesWith(query, i.skuId, i.lotId, t.transferNo, t.trackingNo, t.fromName))
  }
  function matchedFor(query: Filters) {
    return rows.value.filter(({ skuId, lot, activity: a }) =>
      (!query.saleType || query.saleType === a?.afterSale?.type) &&
      (!query.saleStatus || query.saleStatus === (a?.afterSale ? saleStage(a.afterSale) : 'UNKNOWN')) &&
      during(lot?.receivedAt || a?.occurredAt, query) && matchesWith(query, skuId, lot?.id, lot?.sourceNo, a?.no,
        a?.trackingNo, a?.orderNo, a?.afterSale?.productName, a?.afterSale?.spec, a?.taskLine?.productName, a?.taskLine?.skuCode))
  }
  function invoicesFor(query: Filters) {
    return rows.value.filter(({ activity }) => activity?.status === 'INVOICE' &&
      during(activity.occurredAt, query) && keywordMatches(query, activity.no, activity.orderNo, activity.trackingNo))
  }
  const incoming = computed(() => incomingFor(filters))
  const matched = computed(() => matchedFor(filters))
  const visible = computed(() => visibleStock(matched.value, filters.phase))
  const invoices = computed(() => invoicesFor(filters))
  // 普通标签各自查询。由汇总定位规格时，首次切换保留该规格及适用的出库阶段。
  function tabQuery(name: Tab) {
    if (name === tab.value) return filters
    const saved = tabPositions.value.get(name)
    if (saved) return saved.filters
    if (name === '申请发票') return empty
    const { skuId = '', phase = '' } = trace.value?.query ?? filters
    const stage = name === '待出库' || name === '全部' ? phase : ''
    return skuId || stage ? { ...empty, skuId, phase: stage } : empty
  }
  // 徽标与目标标签使用相同筛选。无条件时复用全量行，不随翻页、勾选重新扫描。
  const counts = computed(() => new Map(tabs.map(name => {
    const query = tabQuery(name)
    if (name === '待入库') return [name, query === empty ? pendingRows.value.length : incomingFor(query).length]
    if (name === '申请发票') return [name, invoicesFor(query).length]
    const list = query === filters ? visible.value : visibleStock(query === empty ? rows.value : matchedFor(query), query.phase)
    return [name, name === '全部' ? list.length : list.filter(r => r.status === name).length]
  })))
  const count = (name: Tab) => counts.value.get(name)
  const inboundTab = computed(() => view.value === '库存明细' && tab.value === '待入库')
  const stock = computed(() => {
    if (view.value === '入库批次') {
      return matched.value.filter(({ lot }) => lot && (!filters.source || filters.source === lot.sourceType) &&
        (!filters.remainder || (filters.remainder === 'zero' ? lot.remainingQty === 0 : lot.remainingQty > 0)))
    }
    if (tab.value === '申请发票') return invoices.value
    return tab.value === '全部' ? visible.value : visible.value.filter(r => r.status === tab.value)
  })
  const total = computed(() => {
    switch (view.value) {
      case '库存明细': return inboundTab.value ? incoming.value.length : stock.value.length
      case '入库批次': return stock.value.length
      case '库存汇总': return balances.value.length
      case '调拨记录': return transfers.value.length
      case '库存流水': return entries.value.length
    }
  })
  const offset = computed(() => (page.value - 1) * size.value)
  const current = <T>(list: T[]) => list.slice(offset.value, offset.value + size.value)
  function firstPage() {
    page.value = 1
    selected.value = []
  }
  // 先同步清理无效条件和勾选，再恢复来源页页码，不把异步 watch 带到下一页。
  watch([filters, size], firstPage, { flush: 'sync' })
  watch(page, () => { selected.value = [] }, { flush: 'sync' })
  function reset() {
    Object.assign(filters, empty)
    firstPage()
  }
  function remember() {
    const location = { view: view.value, tab: tab.value, page: page.value, size: size.value, filters: { ...filters } }
    // 追溯中的临时查询只放入返回栈，不覆盖从普通页签进入时保存的条件。
    if (!trace.value) positions.set(view.value, location)
    if (view.value === '库存明细') tabPositions.value.set(tab.value, location)
    return location
  }
  function restore(location: Location) {
    view.value = location.view
    activeTab.value = location.tab
    Object.assign(filters, location.filters)
    size.value = location.size
    page.value = location.page
    selected.value = []
    clampPage()
  }
  function selectTab(name: Tab) {
    if (name === tab.value) return
    remember()
    const saved = tabPositions.value.get(name)
    if (saved) return restore(saved)
    Object.assign(filters, tabQuery(name))
    activeTab.value = name
    size.value = 20
    firstPage()
  }
  function show(name: View, values: Partial<Filters> = {}, target: Tab = '全部') {
    view.value = name
    activeTab.value = target
    size.value = 20
    reset()
    Object.assign(filters, values)
  }
  function go(name: View, values: Partial<Filters>) {
    trail.value.push({ source: remember(), query: values, tabs: new Map() })
    show(name, values)
  }
  function clampPage() {
    page.value = Math.max(1, Math.min(page.value, Math.ceil(total.value / size.value)))
  }
  function back() {
    const source = trail.value.pop()?.source
    if (source) restore(source)
  }
  function switchView(name: View, values?: Partial<Filters>, target?: Tab) {
    if (!values && name === view.value) return
    const index = values ? -1 : trail.value.map(item => item.source.view).lastIndexOf(name)
    if (index >= 0) {
      trail.value.length = index + 1
      back()
    } else {
      remember()
      trail.value = []
      const saved = !values && positions.get(name)
      if (saved) restore(saved)
      else show(name, values, target)
    }
  }
  function snapshot() {
    return { current: remember(), positions, trail: trail.value }
  }
  function resume(saved: ReturnType<typeof snapshot>) {
    saved.positions.forEach((location, key) => positions.set(key, location))
    trail.value = saved.trail
    restore(saved.current)
  }
  return {
    snapshot, resume,
    view, tab, filters, page, size, selected, previous, skus, sku, balances, entries, ledgerQuery, transfers,
    released, relatedTask, pendingRows, incoming, count, inboundTab, stock, total, offset, current, reset, go, back, switchView, clampPage,
  }
}
