import { computed, reactive, ref, watch, type Ref } from 'vue'
import {
  inventoryRows, pendingLines, stockTime, visibleStock, type Balance, type Entry, type Inventory,
} from '../api/inventory.ts'
import { saleStage } from '../api/afterSale.ts'

export const views = ['库存明细', '库存汇总', '入库批次', '调拨记录', '库存流水'] as const
export const tabs = ['全部', '待入库', '待出库', '待核实', '申请发票', '待售后', '已售后', '在库'] as const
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
  const tab = ref<Tab>('全部')
  const filters = reactive({ ...empty })
  const page = ref(1)
  const size = ref(8)
  const selected = ref<string[]>([])
  const trail = ref<Location[]>([])
  const previous = computed(() => trail.value.at(-1)?.view)
  const skus = computed(() => new Map(data.value.skus.map(s => [s.id, s])))
  const sku = (id: string | null) => id ? skus.value.get(id) : undefined

  function keywordMatches(...values: (string | null | undefined)[]) {
    if (!filters.keyword) return true
    const term = filters.keyword.toLowerCase()
    return values.some(text => text?.toLowerCase().includes(term))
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
  const incoming = computed(() => pendingRows.value.filter(({ transfer: t, item: i }) =>
    during(t.dispatchedAt) && matches(i.skuId, i.lotId, t.transferNo, t.trackingNo, t.fromName)))
  const rows = computed(() => inventoryRows(data.value))
  const matched = computed(() => rows.value.filter(({ skuId, lot, activity: a }) =>
    during(lot?.receivedAt || a?.occurredAt) && matches(skuId, lot?.id, lot?.sourceNo, a?.no, a?.trackingNo,
      a?.orderNo, a?.afterSale?.productName, a?.afterSale?.spec, a?.taskLine?.productName, a?.taskLine?.skuCode)))
  // 其他标签切入时会清除售后专属条件，预告数量也只对售后标签使用这两个条件。
  const saleRows = computed(() => matched.value.filter(({ activity }) => {
    const sale = activity?.afterSale
    return (!filters.saleType || filters.saleType === sale?.type) &&
      (!filters.saleStatus || filters.saleStatus === (sale ? saleStage(sale) : 'UNKNOWN'))
  }))
  const visible = computed(() => visibleStock(matched.value, filters.phase))
  // 计数预告目标标签的结果。发票按单据查，切入时清除品类、供应商和规格。
  const invoices = computed(() => rows.value.filter(({ activity }) => activity?.status === 'INVOICE' &&
    during(activity.occurredAt) && keywordMatches(activity.no, activity.orderNo, activity.trackingNo)))
  function count(name: Tab) {
    if (name === '待入库') return incoming.value.length
    if (name === '全部') return visible.value.length
    if (name === '申请发票') return invoices.value.length
    if (name === '待售后' || name === '已售后') return saleRows.value.filter(r => r.status === name).length
    const list = name === '待出库' ? visible.value : matched.value
    return list.filter(r => r.status === name).length
  }
  const inboundTab = computed(() => view.value === '库存明细' && tab.value === '待入库')
  const stock = computed(() => {
    if (view.value === '入库批次') {
      return matched.value.filter(({ lot }) => lot && (!filters.source || filters.source === lot.sourceType) &&
        (!filters.remainder || (filters.remainder === 'zero' ? lot.remainingQty === 0 : lot.remainingQty > 0)))
    }
    if (tab.value === '申请发票') return invoices.value
    if (tab.value === '待售后' || tab.value === '已售后') return saleRows.value.filter(r => r.status === tab.value)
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
  watch(tab, name => {
    if (name !== '全部' && name !== '待出库') filters.phase = ''
    if (name !== '待售后' && name !== '已售后') filters.saleType = filters.saleStatus = ''
    if (name === '申请发票') filters.category = filters.supplier = filters.skuId = ''
    firstPage()
  }, { flush: 'sync' })
  function reset() {
    Object.assign(filters, empty)
    tab.value = '全部'
    firstPage()
  }
  function show(name: View, values: Partial<Filters> = {}) {
    reset()
    view.value = name
    size.value = name === '库存明细' ? 8 : 20
    Object.assign(filters, values)
  }
  function go(name: View, values: Partial<Filters>) {
    trail.value.push({ view: view.value, tab: tab.value, page: page.value, size: size.value, filters: { ...filters } })
    show(name, values)
  }
  function clampPage() {
    page.value = Math.max(1, Math.min(page.value, Math.ceil(total.value / size.value)))
  }
  function back() {
    const source = trail.value.pop()
    if (!source) return
    show(source.view, source.filters)
    tab.value = source.tab
    size.value = source.size
    page.value = source.page
    clampPage()
  }
  function switchView(name: View, values?: Partial<Filters>) {
    if (!values && name === view.value) return
    const index = values ? -1 : trail.value.map(item => item.view).lastIndexOf(name)
    if (index >= 0) {
      trail.value.length = index + 1
      back()
    } else {
      trail.value = []
      show(name, values)
    }
  }
  return {
    view, tab, filters, page, size, selected, previous, skus, sku, balances, entries, ledgerQuery, transfers,
    released, relatedTask, pendingRows, incoming, count, inboundTab, stock, total, offset, current, reset, go, back, switchView, clampPage,
  }
}
