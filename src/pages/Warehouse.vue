<script setup lang="ts">
import DateRange from '../components/DateRange.vue'
import TrackingButton from '../components/TrackingButton.vue'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ApiError } from '../api/http'
import {
  activityLabel, applicable, currentPrice, downloadReceiptTemplate, exportInventory, exportLedger, getInventory, hasReceipt,
  inventoryTotals, ledgerLabel, listFulfillmentTasks, needsVerification, pending, pendingTaskCount, pendingTotal,
  quantityLabel, receiptSummary, sourceNames, stockTime, taskTarget, transferDifference, transferStatus,
  type Entry, type Inventory, type Lot, type StockActivity, type TaskTarget, type Transfer,
} from '../api/inventory'
import { listRegions, locationText, warehouseByUnit, type Region, type Warehouse } from '../api/warehouses'
import { can as hasPage, hasGlobalPermission, staff } from '../router'
import StockOrder from '../views/StockOrder.vue'
import StockSourcePlan from '../views/StockSourcePlan.vue'
import { sourcePlanViews } from '../views/stockPlan'
import { useSupplyMemory } from '../views/supplyMemory'
import { taskLink } from '../views/customerAcceptance'
import { useTask } from '../task'
import { balanceTests, tabs, useWarehouseList, views } from '../views/warehouseList'
import SupplyPages from '../components/SupplyPages.vue'
import CopyNumber from '../components/CopyNumber.vue'
import PageTitle from '../components/PageTitle.vue'
import StatStrip from '../components/StatStrip.vue'
import Pager from '../components/Pager.vue'
import EditorDialog from '../components/EditorDialog.vue'
import ProductPhoto from '../components/ProductPhoto.vue'
import WarehouseFacts from '../views/WarehouseFacts.vue'
import StockSku from '../views/StockSku.vue'
import StockReceipt from '../views/StockReceipt.vue'
import StockLotAction from '../views/StockLotAction.vue'
import StockInsights from '../views/StockInsights.vue'
import type { InsightTarget } from '../views/stockInsights'
import StockLotDetail from '../views/StockLotDetail.vue'
import StockTransfer from '../views/StockTransfer.vue'
import StockChecklist from '../views/StockChecklist.vue'
import StockLogistics from '../views/StockLogistics.vue'
import AfterSaleDialog from '../views/AfterSaleDialog.vue'
import {
  actionLabels, handledStages, matchesSaleStage, pendingStages, saleStage, saleStatuses, saleTypes, type Action, type SaleTarget,
} from '../api/afterSale'
import { permittedOperations } from '../views/orderAfterSales'
import FulfillmentTasks from '../views/FulfillmentTasks.vue'

const unitId = String(useRoute().meta.resourceId)
const { run, error, busy } = useTask()
const warehouse = shallowRef<Warehouse>()
const regions = shallowRef(new Map<string, Region>())
const emptyInventory = (): Inventory => ({ skus: [], balances: [], ledger: [], lots: [], transfers: [], activities: [] })
const data = shallowRef<Inventory>(emptyInventory())
const can = (action: string) => warehouse.value?.actions.includes('warehouseDetail.' + action)
const {
  snapshot, resume, rows, verificationCount, view, tab, filters, page, size, selected, previous, skus, sku, balances, entries, ledgerQuery, transfers,
  released, relatedTask, pendingRows, incoming, count, inboundTab, stock, total, offset, current, reset, back, switchView, clampPage,
} = useWarehouseList(data, computed(() => warehouse.value?.id ?? ''))
let position = useSupplyMemory('warehouse:' + unitId, () => warehouse.value && ({
  id: warehouse.value.id, list: snapshot(),
}))
const receipts = computed(() => receiptSummary(data.value.activities))
const sums = computed(() => inventoryTotals(data.value, receipts.value))
const cards = computed(() => {
  const all = data.value.balances
  const show = (balance: keyof typeof balanceTests) => () => switchView('库存汇总', { balance })
  const sum = (key: 'availableQty' | 'reservedQty' | 'inTransitQty') => all.reduce((n, b) => n + b[key], 0)
  return [
    { label: '在库规格', value: all.filter(balanceTests.stored.test).length, unit: '种', tone: 'violet',
      icon: '▣', foot: '按规格查看库存', onClick: show('stored') },
    { label: '在库总量', value: sums.value.stored, unit: '件', tone: 'cyan',
      icon: '◈', foot: '可用 + 占用', onClick: show('stored') },
    { label: '可用库存', value: sum('availableQty'), unit: '件', tone: 'green',
      icon: '↗', foot: '已扣除库存预占', onClick: show('available') },
    { label: '预占库存', value: sum('reservedQty'), unit: '件', tone: 'violet',
      icon: '✓', foot: '订单及换货预占', onClick: show('reserved') },
    { label: '在途库存', value: sum('inTransitQty'), unit: '件', tone: 'blue',
      icon: '⇣', foot: '采购及调拨在途', onClick: show('transit') },
    { label: '低库存规格', value: all.filter(balanceTests.low.test).length, unit: '种', tone: 'orange',
      icon: '⚠', foot: '可用低于安全库存', onClick: show('low') },
  ]
})
const salesTab = computed(() => view.value === '库存明细' && ['待售后', '已售后'].includes(tab.value))
const sale = shallowRef<SaleTarget>()
const permissions = computed(() => permittedOperations(hasGlobalPermission, hasPage, true))
const canApply = (row: StockActivity) => applicable(row) && permissions.value.includes('DETAIL') &&
  ['orders', 'orders.afterSale', 'orders.afterSaleApply'].every(hasGlobalPermission)
function saleActions(row: StockActivity) {
  if (!row.no || !row.orderNo || !row.lineId || !Array.isArray(row.afterSale?.allowedActions)) return []
  return permissions.value.filter(op => !['EXCHANGE_RECEIPT', 'SETTLE', 'CLOSE'].includes(op) &&
    row.afterSale?.allowedActions?.includes(op))
}
function proceedSale(action: Action) {
  if (sale.value?.action === 'DETAIL' && permissions.value.some(op => op === action)) {
    sale.value = { ...sale.value, action }
  }
}
function openSale(row: StockActivity, action: Action) {
  if (!row.orderNo || !row.lineId || !warehouse.value || busy.value || sale.value) return
  if (!data.value.activities.includes(row)) return
  if (action === 'APPLY' ? !canApply(row) : !saleActions(row).some(op => op === action)) return
  const context = { action, orderNo: row.orderNo, warehouseId: warehouse.value.id }
  sale.value = action === 'APPLY' ? { ...context, shipmentItemId: row.lineId } :
    { ...context, afterSaleNo: row.no, itemId: row.lineId }
}
function saleSaved(no: string) {
  if (!sale.value || sale.value.action === 'DETAIL' || (sale.value.afterSaleNo && sale.value.afterSaleNo !== no)) return
  sale.value = undefined
  load('售后单 ' + no + ' 已更新')
}
const searchHint = computed(() => ({
  库存明细: salesTab.value ? '售后单号、订单号、商品或规格' : inboundTab.value ? '商品、来源批次、调出仓、调拨或运单号' : '商品、规格、批次、订单或运单号',
  库存汇总: '商品名称、规格、商品编码或 SKU，可用空格组合',
  入库批次: '商品、规格、批次或来源单号',
  调拨记录: '商品、仓库、批次、调拨或运单号',
  库存流水: '商品、批次、业务单号或经办人',
})[view.value])
const counterparties = computed(() => new Map(data.value.transfers.map(t => t.toWarehouseId === warehouse.value?.id
  ? [t.fromWarehouseId, t.fromName] as const : [t.toWarehouseId, t.toName] as const)))
const sources = computed(() => new Set(data.value.lots.map(lot => lot.sourceType)))
const types = computed(() => new Set(data.value.ledger.map(e => e.bizType)))
const operators = computed(() => new Set(data.value.ledger.flatMap(e => e.operatorName ? [e.operatorName] : [])))
const reversed = computed(() => filters.from && filters.to && filters.from > filters.to)

function options(field: 'category' | 'supplier') {
  const labels = new Map<string, string>()
  for (const product of data.value.skus) {
    const name = product[`${field}Name`]
    const code = product[`${field}Code`]
    const key = code || name
    if (key) labels.set(key, name || key)
  }
  const counts = new Map<string, number>()
  for (const name of labels.values()) counts.set(name, (counts.get(name) ?? 0) + 1)
  return Array.from(labels, ([key, name]) => ({ key, label: counts.get(name) === 1 ? name : name + ' · ' + key }))
}
const categories = computed(() => options('category'))
const suppliers = computed(() => options('supplier'))
const available = computed(() => new Map(data.value.balances.map((b) => [b.skuId, b.availableQty])))
const byReceipt = computed(() => new Map(data.value.transfers.flatMap(t =>
  t.receipts.map(receipt => [receipt.receiptNo, t] as const))))
const byTransfer = computed(() => new Map(data.value.transfers.map(t => [t.transferNo, t])))
const byLot = computed(() => new Map(data.value.lots.map(lot => [lot.id, lot])))
function relatedTransfer(entry: Entry) {
  if (entry.bizType === 'TRANSFER_IN') return byReceipt.value.get(entry.bizNo)
  if (entry.bizType === 'TRANSFER_OUT' || entry.bizType === 'TRANSFER_TRANSIT') return byTransfer.value.get(entry.bizNo)
}
const taskCount = computed(() => pendingTaskCount(stock.value))
const movable = (lot: Lot) => lot.remainingQty > 0 && (available.value.get(lot.skuId) ?? 0) > 0
const selectable = computed(() => current(stock.value).flatMap((r) => r.lot && movable(r.lot) ? [r.lot] : []))
const showTransfer = computed(() => can('transfer') && selectable.value.length > 0 &&
  (view.value === '入库批次' || (view.value === '库存明细' && ['全部', '在库'].includes(tab.value))))
const chosen = computed(() => selectable.value.filter((item) => selected.value.includes(item.id)))

const details = ref(false), checklist = ref(false), logistics = ref(false)
const receipt = ref<'manual' | 'bulk'>()
const action = shallowRef<{ adjust: boolean; lots: Lot[] }>()
const insight = shallowRef<InsightTarget>()
const trace = shallowRef<Lot>()
const activity = shallowRef<StockActivity>()
const orderNo = ref('')
const planNo = ref('')
const mayViewPlan = computed(() => sourcePlanViews(hasPage).length > 0)
const taskSearch = ref<TaskTarget>()
const matchedTransfer = shallowRef<{ transferNo: string; items: Transfer['items'] }>()
const transfer = shallowRef<{ transfer: Transfer; itemId?: string; sign?: boolean }>()

// 同一仓库菜单可跨会话刷新复用。仅看操作列表，无法区分销售查看、代申请及仓库范围变化。
const saleAccessCodes = [
  'warehouseDetail.afterSale', 'warehouseDetail.afterSaleCheck', 'warehouseDetail.afterSaleShip',
  'orders', 'orders.afterSale', 'orders.afterSaleApply', 'orders.afterSaleReview', 'orders.afterSaleReturn', 'orders.afterSaleClose',
]
const tasks = shallowRef<Awaited<ReturnType<typeof listFulfillmentTasks>>>()
const taskWarning = ref(false)
const taskLabel = (target: TaskTarget, context: 'inventory' | 'detail' = 'detail') =>
  taskLink(target, tasks.value, warehouse.value?.actions ?? [], context)

function transferLabel(t: Transfer) {
  if (t.toWarehouseId !== warehouse.value?.id || !pendingTotal(t)) return '查看详情'
  if (can('sign')) return '办理收货'
  return can('shortage') ? '处理短少' : '查看详情'
}

// 只预取一页用于按钮提示，点击时仍按单号重查办理条件。
async function loadTasks(id: string, inventory: Inventory, version: number) {
  tasks.value = undefined
  taskWarning.value = false
  if (!inventory.activities.some(taskTarget)) return
  try {
    const result = await listFulfillmentTasks(id, 1, '', { size: 100 })
    if (version === accessVersion && data.value === inventory) tasks.value = result
  } catch {
    if (version === accessVersion && data.value === inventory) taskWarning.value = true
  }
}

let accessVersion = 0
let reloadPending = false
watch([() => staff.value?.username, () => staff.value?.permissions.warehouseDetail,
  ...saleAccessCodes.map(code => () => staff.value?.permissions[code])],
  ([user, warehouseScope], [previousUser, previousScope]) => {
    accessVersion++
    insight.value = undefined
    tasks.value = undefined
    sale.value = undefined
    if (user !== previousUser || warehouseScope !== previousScope) {
      warehouse.value = undefined
      data.value = emptyInventory()
      activity.value = taskSearch.value = matchedTransfer.value = undefined
      receipt.value = action.value = trace.value = transfer.value = undefined
      details.value = checklist.value = logistics.value = false
      orderNo.value = planNo.value = ''
      if (user !== previousUser) {
        position = undefined
        switchView('库存汇总', {})
        snapshot().positions.clear()
      }
    } else {
      if (activity.value?.afterSale || activity.value?.signedQty != null) {
        activity.value = undefined
        logistics.value = false
      }
      data.value = { ...data.value, activities: [] }
    }
    reloadPending = !!warehouseScope && busy.value
    if (warehouseScope && !busy.value) load()
  }, { flush: 'sync' })

// useTask 忙时会拒绝新任务。旧请求失效后，合并等待中的刷新，按最新范围重查。
watch(busy, working => {
  if (!working && reloadPending) {
    reloadPending = false
    load()
  }
}, { flush: 'sync' })
onBeforeUnmount(() => { accessVersion++ })

function load(message = '', refresh = false) {
  if (!hasPage('warehouseDetail')) return
  const version = accessVersion
  void run(async () => {
    const originView = view.value
    const originTab = tab.value
    try {
      const row = await warehouseByUnit(unitId)
      if (version !== accessVersion) return
      const [inventory, areas] = await Promise.all([
        getInventory(row.id), regions.value.size ? undefined : listRegions(),
      ])
      if (version !== accessVersion) return
      if (areas) regions.value = new Map(areas.map((area) => [area.code, area]))
      const initial = !warehouse.value
      warehouse.value = row
      data.value = inventory
      void loadTasks(row.id, inventory, version)
      if (initial && position?.id === row.id) resume(position.list)
      position = undefined
      if (refresh && view.value === originView && tab.value === originTab) page.value = 1
      selected.value = []
      clampPage()
    } catch (cause) {
      if (version !== accessVersion) return
      const unavailable = cause instanceof ApiError && [401, 403, 404].includes(cause.status)
      if (!refresh || unavailable) warehouse.value = undefined
      if (message) throw new Error(message + '。刷新失败，请重新加载，勿重复提交。')
      throw cause
    }
  }, message)
}
function saved(message: string) {
  if (receipt.value) switchView('入库批次', {})
  if (!insight.value && action.value && !action.value.adjust) switchView('调拨记录', {})
  receipt.value = action.value = trace.value = transfer.value = undefined
  load(message)
}
onMounted(() => load())
</script>

<template>
  <PageTitle :eyebrow="'WAREHOUSE · ' + (warehouse?.warehouseCode || '')" :title="warehouse && warehouse.name + ' · 库存管理'"
    :description="warehouse && [locationText(warehouse, regions), warehouse.address].join('　')">
    <div v-if="warehouse" class="heading-actions">
      <button class="btn" @click="details = true">仓库资料</button>
      <button v-if="can('export')" class="btn" :disabled="busy" @click="run(() => exportInventory(warehouse!.id), '全仓库存汇总已导出')">导出全仓库存汇总</button>
    </div>
  </PageTitle>
  <button v-if="error && !warehouse" class="btn btn-sm" @click="load()">重试</button>
  <template v-if="warehouse">
    <StatStrip class="cols-6" :cards="cards" />
    <div class="stock-overview">
      <span>以上为全仓统计，点击可重新筛选库存汇总。</span>
      <span>在库品类 {{ warehouse.categoryCount ?? '—' }}</span>
      <span>在库及累计发货 {{ sums.total == null ? '—' : sums.total + ' 件' }}</span>
      <span v-if="receipts.unverified">已核实实签 {{ receipts.verified }} 件 · 待核实 {{ receipts.unverified }} 条</span>
      <span v-else>累计实签 {{ sums.sold }} 件</span>
      <span>售后已办理实收 {{ sums.returned == null ? '—' : sums.returned + ' 件' }}</span>
      <button class="op-btn" @click="switchView('库存明细', {}, '待入库')">
        调拨待收 {{ pendingRows.reduce((n, row) => n + pending(row.item), 0) }} 件
      </button>
    </div>
    <div class="stock-controls">
      <nav class="button-row view-tabs" aria-label="库存管理视图">
        <button class="btn btn-sm" :class="{ 'btn-primary': view === '库存汇总' }" :aria-pressed="view === '库存汇总'"
          @click="switchView('库存汇总')">按商品查库存</button>
        <button class="btn btn-sm btn-soft" :disabled="busy" @click="taskSearch = {}">按订单查履约 · 出库与签收</button>
        <button v-for="name in views.slice(1)" :key="name" :class="['btn btn-sm', { 'btn-primary': view === name }]"
          :aria-pressed="view === name" @click="switchView(name)">{{ name }}</button>
        <button v-if="previous" class="btn btn-sm btn-soft" @click="back">← 返回{{ previous }}</button>
      </nav>
      <div v-if="can('receive')" class="supply-actions">
        <button class="btn btn-sm" :disabled="busy" @click="run(() => downloadReceiptTemplate(warehouse!.id), '入库商品模板已下载')">⇩ 下载入库商品模板</button>
        <button class="btn btn-sm btn-soft" :disabled="busy" @click="receipt = 'bulk'">⇧ 批量导入入库商品</button>
        <button class="btn btn-sm btn-primary" :disabled="busy" @click="receipt = 'manual'">＋ 新增入库商品</button>
      </div>
    </div>
    <form class="panel toolbar" @submit.prevent="load('', true)">
      <label class="field">
        <span>{{ view === '库存汇总' ? '查找商品' : '关键词' }}</span>
        <input v-model.trim="filters.keyword" type="search" :placeholder="searchHint" maxlength="128" />
      </label>
      <label class="field">
        <span>品类</span>
        <select v-model="filters.category">
          <option value="">全部品类</option><option v-for="item in categories" :key="item.key" :value="item.key">{{ item.label }}</option>
        </select>
      </label>
      <label class="field">
        <span>默认供应商</span>
        <select v-model="filters.supplier">
          <option value="">全部供应商</option><option v-for="item in suppliers" :key="item.key" :value="item.key">{{ item.label }}</option>
        </select>
      </label>
      <template v-if="view === '库存明细'">
        <template v-if="salesTab">
          <label class="field">
            <span>售后类型</span>
            <select v-model="filters.saleType">
              <option value="">全部类型</option>
              <option v-for="(label, key) in saleTypes" :key="key" :value="key">{{ label }}</option>
            </select>
          </label>
          <label class="field">
            <span>办理进度</span>
            <select v-model="filters.saleStatus">
              <option value="">全部进度</option>
              <option v-for="key in tab === '已售后' ? handledStages : pendingStages" :key="key" :value="key">
                {{ saleStatuses[key] }}
              </option>
            </select>
          </label>
        </template>
        <label v-if="['全部', '待出库', '待签收'].includes(tab)" class="field">
          <span>{{ tab === '待签收' ? '签收状态' : '出库阶段' }}</span>
          <select v-model="filters.phase">
            <option value="">全部</option>
            <option v-if="tab === '全部'" value="PENDING">待出库</option>
            <template v-if="tab !== '待签收'">
              <option value="shortage">有缺货</option><option value="reserved">有占用</option>
            </template>
            <template v-if="tab !== '待出库'">
              <option value="SHIPPED">已出库待签收</option><option value="unverified">实签待核实</option>
            </template>
          </select>
        </label>
      </template>
      <label v-else-if="view === '库存汇总'" class="field">
        <span>库存情况</span>
        <select v-model="filters.balance">
          <option value="">全部规格</option>
          <option v-for="(item, key) in balanceTests" :key="key" :value="key">{{ item.label }}</option>
        </select>
      </label>
      <template v-else-if="view === '入库批次'">
        <label class="field">
          <span>入库来源</span>
          <select v-model="filters.source">
            <option value="">全部来源</option><option v-for="code in sources" :key="code" :value="code">{{ sourceNames[code] || code }}</option>
          </select>
        </label>
        <label class="field">
          <span>批次可用</span>
          <select v-model="filters.remainder">
            <option value="">全部批次</option><option value="positive">有余量</option><option value="zero">暂无可用</option>
          </select>
        </label>
      </template>
      <template v-else-if="view === '调拨记录'">
        <label class="field">
          <span>调拨方向</span>
          <select v-model="filters.direction">
            <option value="">全部方向</option><option value="in">调入本仓</option><option value="out">本仓转出</option>
          </select>
        </label>
        <label class="field">
          <span>对方仓库</span>
          <select v-model="filters.counterpart">
            <option value="">全部仓库</option><option v-for="[id, name] in counterparties" :key="id" :value="id">{{ name }}</option>
          </select>
        </label>
        <label class="field">
          <span>调拨状态</span>
          <select v-model="filters.status">
            <option value="">全部状态</option><option v-for="(label, key) in transferStatus" :key="key" :value="key">{{ label }}</option>
          </select>
        </label>
      </template>
      <template v-else>
        <label class="field">
          <span>流水类型</span>
          <select v-model="filters.bizType">
            <option value="">全部类型</option>
            <option v-for="code in types" :key="code" :value="code">{{ code === 'TRANSFER_IN' ? '调拨签收及差异' : sourceNames[code] || code }}</option>
          </select>
        </label>
        <label class="field">
          <span>经办人</span>
          <select v-model="filters.operatorName">
            <option value="">全部经办人</option><option v-for="name in operators" :key="name" :value="name">{{ name }}</option>
          </select>
        </label>
        <label><input v-model="filters.transitOnly" type="checkbox" /> 仅在途变动</label>
      </template>
      <template v-if="view !== '库存汇总'">
        <DateRange v-model:from="filters.from" v-model:to="filters.to"
          :label="(inboundTab || view === '调拨记录' ? '转出' : view === '入库批次' ? '入库' : '记录') + '日期（北京时间）'" />
        <span v-if="reversed" role="alert">结束日期不能早于开始日期</span>
      </template>
      <button v-if="filters.skuId" type="button" class="role-chip is-active" @click="filters.skuId = ''">
        规格 {{ sku(filters.skuId)?.skuCode || filters.skuId }} ×
      </button>
      <button v-if="filters.lotId" type="button" class="role-chip is-active" @click="filters.lotId = ''">批次 {{ filters.lotId }} ×</button>
      <button type="submit" class="btn btn-sm btn-primary" :disabled="busy || !!reversed">刷新结果</button>
      <button type="button" class="btn btn-sm" @click="reset">重置</button>
    </form>
    <section class="panel" :aria-busy="busy">
      <div v-if="view === '库存明细'" class="tabs">
        <button v-for="name in tabs" :key="name" :class="['tab', { 'is-active': tab === name }]"
          :aria-pressed="tab === name" @click="tab = name">
          {{ name }}<span class="tab-count">{{ count(name) }}</span>
        </button>
      </div>
      <div class="panel-heading supply-heading">
        <div>
          <h2>{{ warehouse.name }} · {{ view }}清单</h2>
          <p v-if="view === '库存汇总'">每行一个规格。在库包含可用和占用，在途另计。点击占用或在途数量可查看来源。</p>
          <p v-if="taskWarning && (view === '库存明细' || view === '库存流水')">任务状态加载失败，请打开对应任务核对。</p>
          <p v-if="view === '库存明细'">
            <template v-if="inboundTab">仅列调入本仓且仍待收货的调拨商品。到货后按实际数量办理调拨收货。</template>
            <template v-if="tab === '待出库'">本仓实购和赠品全部备齐后才能办理出库。已发货的商品请到「待签收」查看。</template>
            <template v-if="tab === '待签收'">
              当前筛选中，已出库待签收 {{ total - verificationCount }} 条，实签待核实 {{ verificationCount }} 条。
              待核实记录缺少有效实签数量，请先查回单或原订单，能否登记以配送批次为准。
            </template>
            <template v-if="tab === '全部'">按业务时间混排批次、出库、配送和售后。查商品余量请用「按商品查库存」，待收调拨单列在「待入库」。</template>
            <template v-if="tab === '在库'">仅列有可用余量的批次，预占件数见库存汇总。</template>
            <template v-if="tab === '已签收'">按配送明细展示实签数量。申请售后时请核对商品性质和可申请件数。</template>
            <template v-if="tab === '待售后'">退回商品短少或破损时先联系销售，足量合格后再核收。换货缺货时请先备货或调拨入库，再重新预占。</template>
            <template v-if="tab === '已售后'">本仓已办完退货核收或换货补发。换货签收和整单结案由销售确认。</template>
            <template v-if="taskCount">当前结果含 {{ taskCount }} 张待出库任务，按商品分行。需求不计入库存。</template>
          </p>
          <p v-if="filters.phase === 'reserved' && filters.skuId">
            仅列本仓可核对的预占任务行。若有历史差额，请查看该规格的库存流水。
          </p>
          <p v-if="view === '入库批次'">含暂无可用的历史批次。批次可用量已扣除占用。</p>
          <p v-if="view === '库存流水' && filters.transitOnly">含采购与调拨的历史在途增减，当前在途余额见库存汇总。</p>
        </div>
        <span v-if="warehouse.full" class="chip chip-warn">已满仓</span>
        <div class="right">
          <button v-if="view === '库存流水' && can('export')" class="btn btn-sm" :disabled="busy || !total || !!reversed"
            @click="run(() => exportLedger(warehouse!.id, ledgerQuery), '已导出筛选范围内的库存流水')">导出筛选流水</button>
          <span class="count-badge">共 {{ total }} 条</span>
        </div>
      </div>
      <div v-if="showTransfer" class="selection button-row">
        <span>已选 <b>{{ chosen.length }}</b> 批 · 仅限本页可用库存</span>
        <button class="btn btn-sm" :disabled="!chosen.length" @click="selected = []">清空选择</button>
        <button class="btn btn-sm btn-primary" :disabled="busy || !chosen.length"
          @click="action = { adjust: false, lots: chosen }">批量调拨出库（{{ chosen.length }}）</button>
      </div>
      <div v-if="inboundTab && can('export') && pendingRows.length" class="selection button-row">
        <span>清单涵盖本仓全部待收调拨行，不受筛选与分页影响。</span>
        <button class="btn btn-sm btn-soft" :disabled="busy" @click="checklist = true">
          本仓全部核货清单（{{ pendingRows.length }} 项）
        </button>
      </div>
      <div class="table-wrap supply-table">
        <table v-if="inboundTab" class="data-table">
          <thead>
            <tr><th>序号</th><th>效果图</th><th>商品名称 / 编码</th><th>商品类型</th><th>调出仓库</th><th>默认供应商</th>
              <th>调拨数量 / 待收</th><th>承运 / 单号</th><th>调拨时间 / 单号</th><th>入库状态</th><th class="op-cell">操作</th></tr>
          </thead>
          <tbody>
            <tr v-for="({ transfer: t, item }, i) in current(incoming)" :key="t.id + '-' + item.id">
              <td class="idx">{{ offset + i + 1 }}</td>
              <td><ProductPhoto :src="sku(item.skuId)?.imageKey" :name="sku(item.skuId)?.productName || item.skuId" /></td>
              <td class="wrap-cell">
                <StockSku :id="item.skuId" :sku="sku(item.skuId)" />
                <span class="cell-sub">来源批次 {{ item.lotId || '—' }}</span>
              </td>
              <td>{{ sku(item.skuId)?.categoryName || '—' }}</td>
              <td>{{ t.fromName }}</td><td>{{ sku(item.skuId)?.supplierName || sku(item.skuId)?.supplierCode || '—' }}</td>
              <td>{{ item.shippedQty }} 件 / <b>{{ pending(item) }} 件</b><span v-if="item.packQty" class="cell-sub">{{ item.packQty }} 件/箱</span></td>
              <td>{{ t.carrierName }}<span class="cell-sub"><CopyNumber :value="t.trackingNo" /></span>
                <TrackingButton v-if="t.trackingNo" kind="TRANSFER" :no="t.transferNo" :carrier="t.carrierName" :tracking-no="t.trackingNo"
                  :from-name="t.fromName" :to-name="t.toName"
                  :progress="[{ label: '调出仓已发货', time: t.dispatchedAt }, { label: transferStatus[t.status] }]" />
              </td>
              <td>{{ stockTime(t.dispatchedAt) }}<span class="cell-sub"><CopyNumber :value="t.transferNo" /></span></td>
              <td><span class="chip chip-warn">{{ t.status === 'IN_TRANSIT' ? '待入库' : transferStatus[t.status] }}</span></td>
              <td class="op-cell">
                <button class="op-btn" :disabled="busy" @click="transfer = { transfer: t, itemId: item.id }">查看详情</button>
                <button v-if="can('sign')" class="op-btn" :disabled="busy" @click="transfer = { transfer: t, itemId: item.id, sign: true }">调拨收货</button>
              </td>
            </tr>
          </tbody>
        </table>
        <table v-else-if="view === '库存明细' || view === '入库批次'" class="data-table stock-table">
          <thead>
            <tr>
              <th v-if="showTransfer">
                <input type="checkbox" aria-label="选择本页可转出批次" :disabled="!selectable.length"
                  :checked="chosen.length > 0 && chosen.length === selectable.length"
                  :indeterminate="chosen.length > 0 && chosen.length < selectable.length"
                  @change="selected = chosen.length === selectable.length ? [] : selectable.map((i) => i.id)" />
              </th>
              <th>序号</th><th>效果图</th><th>商品名称 / 编码</th><th>商品类型</th><th>默认供应商</th><th>当前售价</th>
              <th>数量单位</th><th>整箱换算</th><th>{{ view === '入库批次' ? '批次可用 / 原入库' : '数量' }}</th>
              <th>商品状态</th><th>批次 / 业务单号</th><th v-if="view === '入库批次'">入库来源 / 单号</th>
              <th class="op-cell">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="({ skuId: id, lot, activity: record, qty, status, exchangeReserved }, i) in current(stock)"
              :key="lot?.id || record?.no + '-' + (record?.lineId || i)">
              <td v-if="showTransfer">
                <input v-if="lot" v-model="selected" type="checkbox" :value="lot.id" :disabled="!movable(lot)" :aria-label="'选择批次 ' + lot.id" />
              </td>
              <td class="idx">{{ offset + i + 1 }}</td>
              <td v-if="record && !id && !record.taskLine && record.qty == null" colspan="8" class="wrap-cell">
                <b>单据级记录</b>
                <span class="cell-sub">暂无可核对的商品明细</span>
              </td>
              <template v-else>
                <td><ProductPhoto v-if="id" :src="sku(id)?.imageKey" :name="sku(id)?.productName || id" /></td>
                <td class="wrap-cell">
                  <template v-if="record?.afterSale">
                    <b>{{ record.afterSale.productName }}</b>
                    <span class="cell-sub">{{ record.afterSale.spec || sku(id)?.specSummary }} · {{ sku(id)?.skuCode }}</span>
                  </template>
                  <StockSku v-else-if="id" :id="id" :sku="sku(id)" :snapshot="record?.taskLine" />
                  <span v-else>暂无商品资料</span>
                  <span v-if="record?.itemKind" class="chip" :class="record.itemKind === 'GIFT' ? 'chip-warn' : 'chip-info'">
                    {{ record.itemKind === 'GIFT' ? '赠品' : '实购' }}
                  </span>
                </td>
                <td class="stock-name">{{ sku(id)?.categoryName || '—' }}</td>
                <td class="stock-name">{{ sku(id)?.supplierName || sku(id)?.supplierCode || '—' }}</td>
                <td>{{ currentPrice(sku(id)) }}</td>
                <td>
                  <span v-if="qty != null" class="chip chip-info">按件</span>
                  <span v-else>—</span>
                  <span v-if="lot" class="cell-sub">原录 {{ lot.inputQty }} {{ lot.inputUnit === 'BOX' ? '箱' : '件' }}</span>
                </td>
                <td>
                  <template v-if="lot">{{ lot.packQty ? '1 箱 = ' + lot.packQty + ' 件' : '—' }}</template>
                  <template v-else-if="sku(id)?.packQty">当前 {{ sku(id)?.packQty }} 件/箱</template>
                  <template v-else>—</template>
                </td>
                <td>
                  <span v-if="record?.status === 'PENDING' && qty == null" class="muted">缺少任务行</span>
                  <b v-else>{{ record ? quantityLabel(record) : '' }} {{ qty == null ? '—' : qty + ' 件' }}</b>
                  <span v-if="record?.afterSale && record.status !== 'RETURNED'" class="cell-sub">实收 {{ record.afterSale.received }} 件</span>
                  <span v-if="record && hasReceipt(record)" class="cell-sub">实签 {{ record.signedQty }} 件</span>
                  <span v-if="record && canApply(record)" class="cell-sub">可申请 {{ record.applicableQty }} 件</span>
                  <span v-if="exchangeReserved && exchangeReserved > 0" class="cell-sub">换货预占 {{ exchangeReserved }} 件</span>
                  <template v-if="record?.taskLine">
                    <span class="cell-sub">预占 {{ record.taskLine.reservedQty }} · 实发 {{ record.taskLine.shippedQty }}</span>
                    <span :class="record.taskLine.shortageQty ? 'chip chip-warn' : 'cell-sub'">缺货 {{ record.taskLine.shortageQty }} 件</span>
                  </template>
                  <span v-if="lot && view === '库存明细'" class="cell-sub">批次可用</span>
                  <span v-if="lot && view === '入库批次'" class="cell-sub">原入库 {{ lot.originalQty }} 件</span>
                </td>
              </template>
              <td>
                <span class="chip" :class="['在库', '已签收'].includes(status) || record?.afterSale?.status === 'COMPLETED' ? 'chip-success' :
                  status === '已出清' ? 'chip-muted' : ['DIFFERENCE', 'WAIT_STOCK'].includes(record?.afterSale?.progress || '') ? 'chip-warn' : 'chip-info'">
                  {{ record?.afterSale ? saleStatuses[saleStage(record.afterSale)] || '进度待核实' :
                    record ? activityLabel(record) : status === '已出清' ? '暂无可用' : status }}
                </span>
                <template v-if="record?.status === 'RETURNED' && matchesSaleStage('OPEN_CASE', record.afterSale)">
                  <span class="chip chip-warn">整单未结</span>
                  <span class="cell-sub">{{ record.afterSale?.type === 'RETURN_REFUND' ? '请联系销售核对清算与结案进度' : '请核对换货签收与结案进度' }}</span>
                </template>
                <span v-if="record?.afterSale?.progress === 'DIFFERENCE'" class="cell-sub">请联系销售核对退回数量和质量</span>
              </td>
              <td>
                <template v-if="record?.afterSale">
                  <span class="cell-sub">{{ saleTypes[record.afterSale.type] }} · {{ record.afterSale.source === 'ADMIN' ? '销售代办' : '买家申请' }}</span>
                  <span class="cell-sub">{{ record.afterSale.reason }}</span>
                </template>
                <span v-else-if="record?.status === 'AFTERSALE' || record?.status === 'RETURNED'" class="cell-sub">
                  仅摘要，关联或权限待核实
                </span>
                <CopyNumber :value="lot?.id || record?.no" />
                <span v-if="record?.orderNo" class="cell-sub">订单 <CopyNumber :value="record.orderNo" /></span>
                <span class="cell-sub">{{ stockTime(lot?.receivedAt || record?.occurredAt || '') }}</span>
              </td>
              <td v-if="view === '入库批次' && lot">{{ sourceNames[lot.sourceType] || lot.sourceType }}<span class="cell-sub"><CopyNumber :value="lot.sourceNo" /></span></td>
              <td class="op-cell">
                <template v-if="lot">
                  <button class="op-btn" :disabled="busy" @click="trace = lot">查看详情</button>
                  <button v-if="view === '入库批次'" class="op-btn" :disabled="busy" @click="insight = { skuId: lot.skuId, lotId: lot.id, tab: '库存流水' }">查看流水</button>
                  <button v-if="can('adjust')" class="op-btn" :disabled="busy" @click="action = { adjust: true, lots: [lot] }">库存更正</button>
                  <button v-if="can('transfer') && movable(lot)" class="op-btn" :disabled="busy" @click="action = { adjust: false, lots: [lot] }">调拨出库</button>
                </template>
                <template v-else-if="record && saleActions(record).length">
                  <button v-for="op in saleActions(record)" :key="op" class="op-btn"
                    :disabled="busy" @click="openSale(record, op)">{{ actionLabels[op] }}</button>
                </template>
                <button v-else-if="record" class="op-btn" :disabled="busy" @click="activity = record">查看详情</button>
                <button v-if="record && canApply(record)" class="op-btn"
                  :disabled="busy" @click="openSale(record, 'APPLY')">申请售后</button>
                <template v-if="record && taskTarget(record)">
                  <button v-if="taskLabel(taskTarget(record)!, 'inventory')" class="op-btn" :disabled="busy"
                    @click="taskSearch = taskTarget(record)">{{ taskLabel(taskTarget(record)!, 'inventory') }}</button>
                </template>
              </td>
            </tr>
          </tbody>
        </table>
        <table v-else-if="view === '库存汇总'" class="data-table">
          <thead>
            <tr><th>序号</th><th>商品 / 规格</th><th>品类</th><th>在库（件）</th><th>可用</th><th>占用</th><th>在途</th><th>安全库存</th><th class="op-cell">操作</th></tr>
          </thead>
          <tbody>
            <tr v-for="(b, i) in current(balances)" :key="b.skuId">
              <td class="idx">{{ offset + i + 1 }}</td>
              <td class="wrap-cell"><StockSku :id="b.skuId" :sku="skus.get(b.skuId)" photo /></td>
              <td>{{ skus.get(b.skuId)?.categoryName || '—' }}</td>
              <td><b>{{ b.availableQty + b.reservedQty }}</b></td>
              <td><strong :class="b.availableQty ? 'available' : 'depleted'">{{ b.availableQty }}</strong></td>
              <td>
                <button v-if="b.reservedQty > 0" class="op-btn quantity-link" :disabled="busy" title="查看占用明细"
                  :aria-label="'查看占用明细，' + b.reservedQty + ' 件'" @click="insight = { skuId: b.skuId, tab: '占用明细' }">{{ b.reservedQty }}</button>
                <template v-else>{{ b.reservedQty }}</template>
              </td>
              <td>
                <button v-if="b.inTransitQty > 0" class="op-btn quantity-link" :disabled="busy" title="查看在途记录"
                  :aria-label="'查看在途记录，' + b.inTransitQty + ' 件'" @click="insight = { skuId: b.skuId, tab: '在途记录' }">{{ b.inTransitQty }}</button>
                <template v-else>{{ b.inTransitQty }}</template>
              </td>
              <td>{{ b.safetyStockQty }} <span v-if="b.availableQty < b.safetyStockQty" class="chip chip-warn">库存偏低</span></td>
              <td class="op-cell">
                <button class="op-btn" :disabled="busy" @click="insight = { skuId: b.skuId, tab: '入库批次' }">库存详情</button>
              </td>
            </tr>
          </tbody>
        </table>
        <table v-else-if="view === '库存流水'" class="data-table">
          <thead>
            <tr><th>序号</th><th>时间 / 类型</th><th>商品 / 规格</th><th>单号 / 批次</th><th>可用变动</th><th>占用变动</th><th>在途变动</th><th>变动后可用 / 占用 / 在途</th><th>经办人 / 说明</th><th class="op-cell">关联单据</th></tr>
          </thead>
          <tbody>
            <tr v-for="(e, i) in current(entries)" :key="i">
              <td class="idx">{{ offset + i + 1 }}</td>
              <td>{{ stockTime(e.occurredAt) }}<span class="cell-sub">{{ ledgerLabel(e) }}</span>
                <span v-if="e.bizType === 'TRANSFER_IN'" class="cell-sub">{{ transferDifference(e, byReceipt.get(e.bizNo)) }}</span>
              </td>
              <td class="wrap-cell"><StockSku :id="e.skuId" :sku="skus.get(e.skuId)" /></td>
              <td class="wrap-cell"><CopyNumber :value="e.bizNo" /><span class="cell-sub"><CopyNumber :value="e.lotId" /></span></td>
              <td>{{ e.deltaAvailable }}</td><td>{{ e.deltaReserved }}</td><td>{{ e.deltaInTransit }}</td>
              <td>{{ e.afterAvailable }} / {{ e.afterReserved ?? '—' }} / {{ e.afterInTransit ?? '—' }}</td>
              <td class="wrap-cell">{{ e.operatorName || '—' }}<span class="cell-sub">{{ e.reason || '—' }}</span></td>
              <td class="op-cell">
                <button v-if="e.lotId && byLot.has(e.lotId)" class="op-btn" :disabled="busy" @click="trace = byLot.get(e.lotId)">查看批次</button>
                <button v-if="relatedTransfer(e)" class="op-btn" :disabled="busy"
                  @click="transfer = { transfer: relatedTransfer(e)! }">调拨详情</button>
                <template v-else-if="relatedTask(e)">
                  <button v-if="taskLabel(relatedTask(e)!)" class="op-btn" :disabled="busy"
                    @click="taskSearch = relatedTask(e)">{{ taskLabel(relatedTask(e)!) }}</button>
                  <span v-else class="cell-sub">无匹配任务，请核对原单</span>
                </template>
                <span v-else-if="e.bizType === 'ORDER_RESERVE' && released.has(e.bizNo)" class="muted">已释放占用</span>
                <button v-else-if="mayViewPlan && e.sourcePlanNo" class="op-btn" :disabled="busy"
                  @click="planNo = e.sourcePlanNo">来源计划</button>
                <span v-else-if="!e.lotId || !byLot.has(e.lotId)" class="muted">—</span>
              </td>
            </tr>
          </tbody>
        </table>
        <table v-else class="data-table">
          <thead>
            <tr><th>序号</th><th>调拨单 / 转出时间</th><th>调出仓 → 转入仓</th><th>商品 / 规格</th><th>承运商 / 运单号</th><th>整单转出件数</th><th>整单待收件数</th><th>状态</th><th class="op-cell">操作</th></tr>
          </thead>
          <tbody>
            <tr v-for="({ transfer: t, items }, i) in current(transfers)" :key="t.id">
              <td class="idx">{{ offset + i + 1 }}</td>
              <td><CopyNumber :value="t.transferNo" /><span class="cell-sub">{{ stockTime(t.dispatchedAt) }}</span></td>
              <td>{{ t.fromName }} → {{ t.toName }}</td>
              <td class="wrap-cell">
                <StockSku :id="items[0].skuId" :sku="sku(items[0].skuId)" />
                <span class="cell-sub">来源批次 {{ items[0].lotId || '—' }} · 命中 {{ items.length }} / 全单 {{ t.items.length }} 项</span>
                <button v-if="items.length > 1" class="op-btn" @click="matchedTransfer = { transferNo: t.transferNo, items }">
                  查看匹配商品（{{ items.length }}）
                </button>
              </td>
              <td>{{ t.carrierName }}<span class="cell-sub"><CopyNumber :value="t.trackingNo" /></span>
                <TrackingButton v-if="t.trackingNo" kind="TRANSFER" :no="t.transferNo" :carrier="t.carrierName" :tracking-no="t.trackingNo"
                  :from-name="t.fromName" :to-name="t.toName"
                  :progress="[{ label: '调出仓已发货', time: t.dispatchedAt }, { label: transferStatus[t.status] }]" />
              </td>
              <td>{{ t.items.reduce((n, i) => n + i.shippedQty, 0) }}</td><td><b>{{ pendingTotal(t) }}</b></td>
              <td><span :class="['chip', pendingTotal(t) ? 'chip-info' : 'chip-success']">{{ transferStatus[t.status] }}</span></td>
              <td class="op-cell">
                <button class="op-btn" :disabled="busy" @click="transfer = { transfer: t }">
                  {{ transferLabel(t) }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="!total && !busy && view === '库存汇总'" class="empty-state">
        未找到符合条件的商品。可清除库存筛选，或
        <button class="op-btn" @click="taskSearch = {}">按订单号或运单号查履约</button>
      </p>
      <p v-else-if="!total && !busy" class="empty-state">暂无符合条件的{{ view === '库存明细' && tab !== '全部' ? tab + '记录' : view }}</p>
      <Pager supply selectable :page="page" :size="size" :total="total" :busy="busy" @change="page = $event" @resize="size = $event" />
    </section>
    <StockInsights v-if="insight" :target="insight" :warehouse="warehouse" :data="data" :rows="rows" :sku="sku(insight.skuId)"
      :can-view-order="hasGlobalPermission('orders')" :can-view-plan="mayViewPlan"
      :hidden="!!(busy || orderNo || planNo || sale || trace || action || transfer)" :can-view-sale="row => saleActions(row).includes('DETAIL')"
      @close="insight = undefined" @order="orderNo = $event" @sale="openSale($event, 'DETAIL')"
      @lot="trace = $event" @plan="planNo = $event" @transfer="transfer = $event" />
    <AfterSaleDialog v-if="sale" :key="sale.action" :target="sale" :skus="data.skus" :permitted="permissions"
      @proceed="proceedSale" @close="sale = undefined" @saved="saleSaved" />
    <EditorDialog v-if="matchedTransfer" class="supply-dialog" :title="'匹配商品 · ' + matchedTransfer.transferNo"
      @close="matchedTransfer = undefined">
      <SupplyPages :rows="matchedTransfer.items" v-slot="{ part, offset: start }">
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>序号</th><th>商品 / 规格</th><th>来源批次</th><th>转出件数</th></tr></thead>
            <tbody>
              <tr v-for="(item, index) in part" :key="item.id">
                <td class="idx">{{ start + index + 1 }}</td>
                <td class="wrap-cell"><StockSku :id="item.skuId" :sku="sku(item.skuId)" /></td>
                <td>{{ item.lotId || '—' }}</td>
                <td>{{ item.shippedQty }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </SupplyPages>
      <div class="form-actions"><button class="btn" @click="matchedTransfer = undefined">返回调拨记录</button></div>
    </EditorDialog>
    <EditorDialog v-if="details" class="supply-dialog" title="仓库资料" eyebrow="WAREHOUSE" @close="details = false">
      <WarehouseFacts :row="warehouse" :regions="regions" />
    </EditorDialog>
    <EditorDialog v-if="activity && !taskSearch && !orderNo && !logistics" class="supply-dialog" eyebrow="DOCUMENT DETAIL" :title="activityLabel(activity) + ' · 单据详情'" @close="activity = undefined">
      <StockSku v-if="activity.skuId" :id="activity.skuId" :sku="sku(activity.skuId)" :snapshot="activity.taskLine" photo detail />
      <dl class="facts">
        <dt>业务单号</dt><dd><CopyNumber :value="activity.no" /></dd>
        <template v-if="activity.status === 'AFTERSALE' || activity.status === 'RETURNED'">
          <dt>售后明细</dt><dd>仅摘要，关联或权限待核实</dd>
        </template>
        <dt>所属仓库</dt><dd>{{ warehouse.name }}</dd>
        <template v-if="activity.orderNo"><dt>原订单号</dt><dd><CopyNumber :value="activity.orderNo" /></dd></template>
        <template v-if="activity.itemKind"><dt>订单行类型</dt><dd>{{ activity.itemKind === 'GIFT' ? '赠品' : '实购' }}</dd></template>
        <template v-if="activity.taskLine">
          <dt>需求 / 预占</dt><dd>{{ activity.taskLine.quantity }} 件 / {{ activity.taskLine.reservedQty }} 件</dd>
          <dt>缺货 / 累计实发</dt><dd>{{ activity.taskLine.shortageQty }} 件 / {{ activity.taskLine.shippedQty }} 件</dd>
        </template>
        <template v-else>
          <dt>{{ quantityLabel(activity) }}</dt><dd>{{ activity.qty == null ? '暂无逐行依据' : activity.qty + ' 件' }}</dd>
        </template>
        <template v-if="needsVerification(activity)"><dt>客户实签</dt><dd>缺少有效实签数量。请按配送批次查履约，若没有匹配任务，请核对原订单和回单，勿重复登记。</dd></template>
        <template v-else-if="hasReceipt(activity)"><dt>客户实签</dt><dd>{{ activity.signedQty }} 件</dd></template>
        <dt>商品状态</dt><dd>{{ activityLabel(activity) }}</dd>
        <dt>记录时间</dt><dd>{{ stockTime(activity.occurredAt || '') }}</dd>
        <template v-if="activity.trackingNo || activity.carrierName || activity.shippedAt">
          <dt>运单号</dt>
          <dd>
            <CopyNumber :value="activity.trackingNo" />
            <button class="op-btn" @click="logistics = true">物流详情</button>
          </dd>
        </template>
      </dl>
      <div class="form-actions">
        <button class="btn" @click="activity = undefined">关闭</button>
        <button v-if="activity.orderNo && hasGlobalPermission('orders')" class="btn" @click="orderNo = activity.orderNo">查看关联订单</button>
        <button v-if="taskTarget(activity) && taskLabel(taskTarget(activity)!)" class="btn btn-primary" :disabled="busy" @click="taskSearch = taskTarget(activity)">
          {{ taskLabel(taskTarget(activity)!) }}
        </button>
        <span v-else-if="taskTarget(activity)" class="cell-sub">无匹配任务，请核对原单</span>
      </div>
    </EditorDialog>
    <StockSourcePlan v-if="planNo" :warehouse-id="warehouse.id" :plan-no="planNo" @close="planNo = ''" />
    <StockOrder v-if="orderNo" :order-no="orderNo" @close="orderNo = ''" />
    <StockLogistics v-if="logistics && activity" customer :shipment-no="taskTarget(activity)?.shipmentNo"
      :no="activity.no" :tracking-no="activity.trackingNo"
      :carrier-name="activity.carrierName" :dispatched-at="activity.shippedAt"
      :signed-qty="hasReceipt(activity) ? activity.signedQty ?? undefined : undefined" :unverified="needsVerification(activity)"
      :from-name="activity.status === 'SHIPPED' || hasReceipt(activity) || needsVerification(activity) ? warehouse.name : undefined" @close="logistics = false" />
    <EditorDialog v-if="checklist" class="supply-dialog checklist" eyebrow="INBOUND CHECKLIST" title="线下核货清单" @close="checklist = false">
      <StockChecklist :warehouse="warehouse" :skus="skus" :transfers="data.transfers" />
      <div class="form-actions"><button class="btn" @click="checklist = false">关闭</button></div>
    </EditorDialog>
    <StockLotDetail v-if="trace && !action && !transfer" :warehouse="warehouse" :lot="trace" :data="data" :movable="movable(trace)"
      @close="trace = undefined" @action="action = { adjust: $event, lots: [trace!] }" @transfer="transfer = { transfer: $event }" />
    <StockReceipt v-if="receipt" :warehouse-id="warehouse.id" :warehouse-name="warehouse.name"
      :bulk="receipt === 'bulk'" :lots="data.lots" @close="receipt = undefined" @saved="saved" />
    <StockLotAction v-if="action" v-bind="action" :warehouse-id="warehouse.id" :warehouse-name="warehouse.name"
      :balances="data.balances" :skus="skus" @close="action = undefined" @saved="saved" />
    <StockTransfer v-if="transfer" v-bind="transfer" :warehouse="warehouse" :transfers="data.transfers" :skus="skus"
      @close="transfer = undefined" @saved="saved" />
    <FulfillmentTasks v-if="taskSearch !== undefined" :warehouse="warehouse" :initial="taskSearch" :inventory-busy="busy"
      @close="taskSearch = undefined" @refresh="activity = undefined; load($event)" />
  </template>
  <p v-else-if="busy" role="status" class="empty-state">正在加载仓库资料和库存…</p>
</template>
<style scoped>
.available { color: var(--success); }
.depleted { color: var(--warn); }
.quantity-link { text-decoration: underline; text-underline-offset: 3px; font-weight: 600; }
.stock-overview { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 18px; color: var(--text-2); font-size: 12px; }
.page-heading { margin-bottom: 10px; }
.page-heading :deep(.eyebrow) { margin-bottom: 3px; }
.page-heading :deep(p) { margin-top: 3px; }
.stat-grid { margin-bottom: 8px; }
.stat-grid :deep(.stat-card) { padding: 9px 13px; }
.stat-grid :deep(.stat-value) { margin-block: 4px; overflow-wrap: anywhere; }
.stock-controls { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; margin-block: 10px; }
.view-tabs, .supply-actions { gap: 8px; padding: 0; }
.supply-actions::before, .supply-heading h2::before { content: none; }
.supply-heading { padding-block: 9px; overflow-wrap: anywhere; }
.supply-heading > div:first-child { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 16px; }
.supply-heading p { margin: 0; }
.tabs { padding-top: 4px; }
.toolbar select { max-width: 100%; }
.toolbar .role-chip { white-space: normal; overflow-wrap: anywhere; }
.data-table .op-cell { position: sticky; right: 0; }
.data-table td:has(.copy-no) { max-width: 180px; }
.selection { background: var(--surface-2); padding: 6px 18px; border-bottom: 1px solid var(--line); font-size: 12px; }
.selection span { margin-right: auto; color: var(--text-2); }
.toolbar { align-items: end; background: var(--surface); border: 1px solid var(--line); padding: 10px 18px; gap: 10px; margin-bottom: 10px; }
.toolbar .field { min-width: 122px; flex: 1 1 134px; }
.toolbar > .field:first-child { flex: 2 1 300px; }
.toolbar :deep(.range-caption) { font-size: 12px; }
.toolbar .btn { min-height: 36px; }
.wrap-cell { overflow-wrap: anywhere; }
.stock-table .stock-name { white-space: normal; overflow-wrap: anywhere; min-width: 6.5em; line-height: 1.5; }
@media (max-width: 1500px) {
  .stock-table th, .stock-table td { padding-inline: 6px; }
}
.panel-heading, .panel-heading .right { flex-wrap: wrap; }
.checklist { width: min(990px, 100% - 24px); }
@media (max-width: 1180px) { .stat-grid.cols-6 { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 680px) { .stat-grid.cols-6 { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
