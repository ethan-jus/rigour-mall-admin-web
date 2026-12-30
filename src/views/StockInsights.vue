<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { ledgerLabel, sourceNames, stockTime, type Inventory, type Lot, type StockActivity, type StockRow, type Transfer } from '../api/inventory'
import type { Sku } from '../api/supply'
import type { Warehouse } from '../api/warehouses'
import { loadTrace, states, trackingPath, type Trace } from '../api/tracking'
import CopyNumber from '../components/CopyNumber.vue'
import EditorDialog from '../components/EditorDialog.vue'
import SupplyPages from '../components/SupplyPages.vue'
import StockSku from './StockSku.vue'
import { filterLedger, reservations, sections, transitRows, type InsightTarget, type TransitRow } from './stockInsights'
import { useLinkedDetail } from './urgentPlan'
import type { PagePositions } from './supplyMemory'

const props = defineProps<{
  target: InsightTarget
  warehouse: Warehouse
  data: Inventory
  rows: StockRow[]
  sku?: Sku
  hidden: boolean
  canViewOrder: boolean
  canViewPlan: boolean
  canViewSale: (row: StockActivity) => boolean
}>()
defineEmits<{
  close: []; order: [no: string]; sale: [row: StockActivity]; lot: [row: Lot]; plan: [no: string]; transfer: [target: { transfer: Transfer; itemId: string }]
}>()
const { skuId, lotId } = props.target
const tab = ref(props.target.tab)
const balance = computed(() => props.data.balances.find(b => b.skuId === skuId))
const occupied = computed(() => reservations(props.rows, skuId))
const transit = computed(() => transitRows(props.data, props.warehouse.id, skuId))
const visibleQty = computed(() => tab.value === '占用明细'
  ? occupied.value.reduce((sum, row) => sum + row.qty, 0)
  : transit.value.reduce((sum, row) => sum + row.pending, 0))
const expected = computed(() => tab.value === '占用明细' ? balance.value?.reservedQty :
  tab.value === '在途记录' ? balance.value?.inTransitQty : undefined)
const availableOnly = ref(false)
const lots = computed(() => props.data.lots.filter(lot => lot.skuId === skuId && (!availableOnly.value || lot.remainingQty > 0)))
const entries = computed(() => props.data.ledger.filter(e => e.skuId === skuId && (!lotId || e.lotId === lotId)))
const types = computed(() => new Set(entries.value.map(e => e.bizType)))
const type = ref('')
const from = ref('')
const to = ref('')
const ledger = computed(() => filterLedger(entries.value, type.value, from.value, to.value))
const positions: PagePositions = new Map()
const pageKey = ref(0)
watch([availableOnly, type, from, to], () => {
  positions.delete(tab.value)
  pageKey.value++
})

const parcel = shallowRef<TransitRow>()
const { current: trace, open, close } = useLinkedDetail<Trace>()
const loading = ref(false)
function track(row: TransitRow) {
  parcel.value = row
  loading.value = true
  void open(async signal => {
    try {
      return await loadTrace(trackingPath(row), false, signal)
    } finally {
      if (!signal.aborted) loading.value = false
    }
  })
}
function back() {
  close()
  parcel.value = undefined
}
</script>

<template>
  <EditorDialog v-if="parcel" size="sm" title="物流轨迹" @close="back">
    <strong>{{ parcel.carrierName }} · <CopyNumber :value="parcel.trackingNo" /></strong>
    <p v-if="loading" role="status">正在查询物流…</p>
    <template v-else-if="trace">
      <p v-if="trace.state">{{ states[trace.state] || '状态待核实' }}</p>
      <p v-if="trace.message || !trace.nodes.length">{{ trace.message || '等待承运商回传' }}</p>
      <p v-for="(node, index) in trace.nodes" :key="index">{{ stockTime(node.time) }}　{{ node.context }}</p>
    </template>
    <button v-else class="btn" @click="track(parcel)">重新查询</button>
    <template #footer><button class="btn" @click="back">返回在途记录</button></template>
  </EditorDialog>
  <EditorDialog v-else-if="!hidden" size="xl" :title="warehouse.name + (lotId ? ' · 批次流水' : ' · 商品库存详情')"
    class="insights" @close="$emit('close')">
    <div class="overview">
      <StockSku :id="skuId" :sku="sku" photo detail />
      <span v-if="lotId">入库批次　<CopyNumber :value="lotId" /></span>
      <template v-else-if="balance">
        <span>在库 <b>{{ balance.availableQty + balance.reservedQty }}</b> 件</span>
        <span>可用 <b>{{ balance.availableQty }}</b> 件</span>
        <span>占用 <b>{{ balance.reservedQty }}</b> 件</span>
        <span>在途 <b>{{ balance.inTransitQty }}</b> 件</span>
      </template>
    </div>
    <nav v-if="!lotId" class="tabs" aria-label="商品库存详情">
      <button v-for="name in sections" :key="name" :aria-pressed="tab === name"
        :class="['tab', { 'is-active': tab === name }]" @click="tab = name">{{ name }}</button>
    </nav>
    <p v-if="expected != null && visibleQty !== expected" class="inline-note" role="status">
      当前可核对 {{ visibleQty }} 件，库存汇总 {{ expected }} 件，请结合库存流水核对。
    </p>
    <template v-if="tab === '占用明细'">
      <SupplyPages :rows="occupied" :positions="positions" :list-key="tab" v-slot="{ part }">
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>占用来源</th><th>业务单号</th><th>占用（件）</th><th>记录时间</th><th>关联单据</th></tr></thead>
            <tbody>
              <tr v-for="({ activity: row, qty }, i) in part" :key="i">
                <td>{{ row.status === 'PENDING' ? '销售订单' : '换货预占' }}</td>
                <td><CopyNumber :value="row.no" /><span v-if="row.orderNo" class="cell-sub">订单　<CopyNumber :value="row.orderNo" /></span></td>
                <td>{{ qty }}</td><td>{{ stockTime(row.occurredAt || '') }}</td>
                <td>
                  <button v-if="row.status === 'AFTERSALE' && canViewSale(row)" class="op-btn" @click="$emit('sale', row)">查看售后</button>
                  <button v-if="row.orderNo && canViewOrder" class="op-btn" @click="$emit('order', row.orderNo)">查看订单</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </SupplyPages>
      <p v-if="!occupied.length" class="empty-state">暂无可查看的占用明细</p>
    </template>
    <template v-else-if="tab === '在途记录'">
      <p class="muted">仅显示本仓待收商品。已核数量包含拒收、破损及最终短少，只有合格件入库。</p>
      <SupplyPages :rows="transit" :positions="positions" :list-key="tab" v-slot="{ part }">
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>来源 / 单号</th><th>发货日期</th><th>承运商 / 物流单号</th><th>发出</th><th>已核</th><th>在途（件）</th><th>操作</th></tr></thead>
            <tbody>
              <tr v-for="(row, i) in part" :key="i">
                <td>{{ row.target ? '调拨 · ' + row.target.transfer.fromName : '采购备货' }}
                  <span class="cell-sub">{{ row.target ? '调拨单号' : '发货批次' }}　<CopyNumber :value="row.no" /></span>
                  <span v-if="row.target" class="cell-sub">来源批次　<CopyNumber :value="row.lotId" /></span>
                  <span v-if="row.planNo" class="cell-sub">备货计划　<CopyNumber :value="row.planNo" /></span>
                </td>
                <td>{{ row.sent }}</td>
                <td>{{ row.carrierName || '—' }}<span class="cell-sub"><CopyNumber :value="row.trackingNo" /></span></td>
                <td>{{ row.shipped }}</td><td>{{ row.checked }}</td><td><b>{{ row.pending }}</b></td>
                <td>
                  <button v-if="row.trackingNo" class="op-btn" @click="track(row)">查看轨迹</button>
                  <button v-if="row.target" class="op-btn" @click="$emit('transfer', row.target)">调拨详情</button>
                  <button v-if="row.planNo && canViewPlan" class="op-btn" @click="$emit('plan', row.planNo)">来源计划</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </SupplyPages>
      <p v-if="!transit.length" class="empty-state">暂无可查看的在途记录</p>
    </template>
    <template v-else-if="tab === '入库批次'">
      <label class="filters"><input v-model="availableOnly" type="checkbox" /> 只看有可用余量的批次</label>
      <SupplyPages :key="pageKey" :rows="lots" :positions="positions" :list-key="tab" v-slot="{ part }">
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>入库批次</th><th>来源 / 单号</th><th>原入库（件）</th><th>当前可用（件）</th><th>入库时间</th><th>操作</th></tr></thead>
            <tbody>
              <tr v-for="lot in part" :key="lot.id">
                <td><CopyNumber :value="lot.id" /></td>
                <td>{{ sourceNames[lot.sourceType] || lot.sourceType }}<span class="cell-sub"><CopyNumber :value="lot.sourceNo" /></span></td>
                <td>{{ lot.originalQty }}</td><td>{{ lot.remainingQty }}</td><td>{{ stockTime(lot.receivedAt) }}</td>
                <td><button class="op-btn" @click="$emit('lot', lot)">查看批次</button></td>
              </tr>
            </tbody>
          </table>
        </div>
      </SupplyPages>
      <p v-if="!lots.length" class="empty-state">暂无符合条件的入库批次</p>
    </template>
    <template v-else>
      <div class="filters">
        <label class="field">业务类型
          <select v-model="type">
            <option value="">全部类型</option>
            <option v-for="code in types" :key="code" :value="code">{{ sourceNames[code] || code }}</option>
          </select>
        </label>
        <label class="field">起始日期<input v-model="from" type="date" :max="to" /></label>
        <label class="field">结束日期<input v-model="to" type="date" :min="from" /></label>
        <button class="btn btn-sm" @click="type = from = to = ''">重置</button>
      </div>
      <p v-if="from && to && from > to" role="alert">结束日期不能早于起始日期</p>
      <SupplyPages v-else :key="pageKey" :rows="ledger" :positions="positions" :list-key="tab" v-slot="{ part }">
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>时间 / 类型</th><th>业务单号 / 批次</th><th>可用变动</th><th>占用变动</th><th>在途变动</th><th>经办人 / 说明</th></tr></thead>
            <tbody>
              <tr v-for="(row, i) in part" :key="i">
                <td>{{ ledgerLabel(row) }}<span class="cell-sub">{{ stockTime(row.occurredAt) }}</span></td>
                <td><CopyNumber :value="row.bizNo" /><span v-if="row.lotId" class="cell-sub"><CopyNumber :value="row.lotId" /></span></td>
                <td>{{ row.deltaAvailable }}</td><td>{{ row.deltaReserved }}</td><td>{{ row.deltaInTransit }}</td>
                <td>{{ row.operatorName || '—' }}<span class="cell-sub">{{ row.reason }}</span></td>
              </tr>
            </tbody>
          </table>
          <p v-if="!ledger.length" class="empty-state">暂无符合条件的流水</p>
        </div>
      </SupplyPages>
    </template>
    <template #footer><button class="btn" @click="$emit('close')">关闭</button></template>
  </EditorDialog>
</template>

<style scoped>
.overview, .filters { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 20px; padding-block: 14px; }
.overview { background: var(--surface-2); padding-inline: 16px; border-radius: 12px; }
.overview > :first-child { flex: 1 1 230px; }
.overview b { color: var(--brand-ink); font-size: 17px; }
.filters { align-items: end; gap: 10px; }
.tabs { margin: 12px 0; }
.data-table td { white-space: normal; overflow-wrap: anywhere; max-width: 240px; }
.data-table { min-width: 720px; }
</style>
