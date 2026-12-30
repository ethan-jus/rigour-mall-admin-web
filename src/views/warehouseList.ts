import { computed, reactive, ref, shallowReactive, watch, type Ref } from 'vue'
import {
  inventoryRows, needsVerification, pendingLines, stockTime, visibleStock, type Balance, type Entry, type Inventory,
} from '../api/inventory.ts'
import { saleStage } from '../api/afterSale.ts'

export const views = ['库存汇总', '库存明细', '入库批次', '调拨记录', '库存流水'] as const
export const tabs = ['全部', '在库', '待入库', '待出库', '待签收', '已签收', '待售后', '已售后'] as const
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

const sharedFields = ['keyword', 'category', 'supplier', 'skuId', 'from', 'to'] as const
type Filters = typeof empty
type Location = { view: View; tab: Tab; page: number; size: number; filters: Filters }

export function useWarehouseList(data: Ref<Inventory>, warehouseId: Ref<string>) {
  const view = ref<View>('库存汇总')
  const activeTab = ref<Tab>('全部')
  const filters = reactive({ ...empty })
  const page = ref(1)
  const size = ref(20)
  const positions = shallowReactive(new Map<string, Location>())
  const tab = computed({ get: () => activeTab.value, set: selectTab })
  const selected = ref<string[]>([])
  const trail = ref<{ source: Location; tabs: Map<string, Location> }[]>([])
  const trace = computed(() => trail.value.at(-1))
  const previous = computed(() => trace.value?.source.view)
  const tabPositions = computed(() => trace.value?.tabs ?? positions)
  const skus = computed(() => new Map(data.value.skus.map(s => [s.id, s])))
  const sku = (id: string | null) => id ? skus.value.get(id) : undefined

  function keywordMatches(...values: (string | null | undefined)[]) {
    if (!filters.keyword) return true
    const query = filters.keyword.toLowerCase()
    const terms = view.value === '库存汇总' ? query.split(/\s+/) : [query]
    return terms.every(term => values.some(text => text?.toLowerCase().includes(term)))
  }
  function matches(id: string | null, ...other: (string | null | undefined)[]) {
    const product = sku(id)
    if (filters.category && filters.category !== (product?.categoryCode || product?.categoryName)) return false
    if (filters.supplier && filters.supplier !== (product?.supplierCode || product?.supplierName)) return false
    if (filters.skuId && id !== filters.skuId) return false
    return keywordMatches(product?.productName, product?.productCode, product?.skuCode,
      product?.specSummary, product?.categoryName, ...other)
  }
  function during(time?: string | null) {
    if (!filters.from && !filters.to) return true
    if (!time) return false
    const day = stockTime(time).slice(0, 10)
    return (!filters.from || day >= filters.from) && (!filters.to || day <= filters.to)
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
  // 先按明细公共条件筛一次。待收调拨按转出日单列，不计入「全部」。
  const incoming = computed(() => pendingRows.value.filter(({ transfer: t, item: i }) =>
    during(t.dispatchedAt) && matches(i.skuId, i.lotId, t.transferNo, t.trackingNo, t.fromName)))
  const matched = computed(() => rows.value.filter(({ skuId, lot, activity: a }) =>
    during(lot?.receivedAt || a?.occurredAt) && matches(skuId, lot?.id, lot?.sourceNo, a?.no,
      a?.trackingNo, a?.orderNo, a?.afterSale?.productName, a?.afterSale?.spec, a?.taskLine?.productName, a?.taskLine?.skuCode)))
  const visible = computed(() => visibleStock(matched.value, ''))

  function tabFilters(name: Tab) {
    if (name === tab.value) return filters
    const saved = tabPositions.value.get(name)
    if (saved) return saved.filters
    // 首次查看待出库，延续全部明细中的缺货或占用定位。
    const phase = tab.value === '全部' ? filters.phase : tabPositions.value.get('全部')?.filters.phase
    return name === '待出库' && (phase === 'shortage' || phase === 'reserved') ? { ...empty, phase } : empty
  }
  function detailRows(name: Tab) {
    if (name === '待入库') return []
    const { phase, saleType, saleStatus } = tabFilters(name)
    const list = phase ? visibleStock(matched.value, phase) : visible.value
    if (name === '全部') return list
    return list.filter(({ status, activity }) => {
      if (status !== name) return false
      const sale = activity?.afterSale
      return (!saleType || saleType === sale?.type) &&
        (!saleStatus || saleStatus === (sale ? saleStage(sale) : 'UNKNOWN'))
    })
  }
  const byTab = computed(() => new Map(tabs.map(name => [name, detailRows(name)])))
  const count = (name: Tab) => name === '待入库' ? incoming.value.length : byTab.value.get(name)?.length ?? 0
  const inboundTab = computed(() => view.value === '库存明细' && tab.value === '待入库')
  const stock = computed(() => {
    if (view.value === '入库批次') {
      return matched.value.filter(({ lot }) => lot && (!filters.source || filters.source === lot.sourceType) &&
        (!filters.remainder || (filters.remainder === 'zero' ? lot.remainingQty === 0 : lot.remainingQty > 0)))
    }
    return byTab.value.get(tab.value) ?? []
  })
  const verificationCount = computed(() => stock.value.filter(row => row.activity && needsVerification(row.activity)).length)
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
    if (view.value === '库存明细') {
      for (const name of tabs) {
        const saved = tabPositions.value.get(name)
        if (saved) tabPositions.value.set(name, { ...saved, page: 1, filters: { ...empty } })
      }
    }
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
    const { phase, saleType, saleStatus } = tabFilters(name)
    Object.assign(filters, { phase, saleType, saleStatus })
    activeTab.value = name
    size.value = saved?.size ?? 20
    firstPage()
    if (saved && sharedFields.every(key => saved.filters[key] === filters[key])) {
      page.value = saved.page
      clampPage()
    }
  }
  function show(name: View, values: Partial<Filters> = {}, target: Tab = '全部') {
    view.value = name
    activeTab.value = target
    size.value = 20
    reset()
    Object.assign(filters, values)
  }
  function go(name: View, values: Partial<Filters>) {
    trail.value.push({ source: remember(), tabs: new Map() })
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
    snapshot, resume, rows, verificationCount,
    view, tab, filters, page, size, selected, previous, skus, sku, balances, entries, ledgerQuery, transfers,
    released, relatedTask, pendingRows, incoming, count, inboundTab, stock, total, offset, current, reset, go, back, switchView, clampPage,
  }
}
