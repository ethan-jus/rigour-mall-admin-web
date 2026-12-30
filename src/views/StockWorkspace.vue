<script setup lang="ts">
import DateRange from '../components/DateRange.vue'
import BusinessDate from '../components/BusinessDate.vue'
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { loadOrderLabels, type OrderLabels } from '../api/orderDisplay'
import {
  deleteDraft, exportPlans, getPlan, getPlanSummary, listPlans, type Plan, type PlanDetail, type PlanSummary, type PlanView,
} from '../api/stockPlans'
import { listWarehouseOptions, type WarehouseOption } from '../api/supply'
import type { Page } from '../api/system'
import { can, hasGlobalPermission } from '../router'
import { useSupplyMemory, type PagePositions } from './supplyMemory'
import { useTask } from '../task'
import { toast } from '../toast'
import EditorDialog from '../components/EditorDialog.vue'
import CopyNumber from '../components/CopyNumber.vue'
import PageTitle from '../components/PageTitle.vue'
import Pager from '../components/Pager.vue'
import StatStrip from '../components/StatStrip.vue'
import OrderDetailDialog from './OrderDetailDialog.vue'
import StockApplicant from './StockApplicant.vue'
import StockOrderSource from './StockOrderSource.vue'
import StockPlanEditor from './StockPlanEditor.vue'
import StockPlanDetail from './StockPlanDetail.vue'
import { useLinkedDetail } from './urgentPlan'
import {
  arrivalLabel, completion, detailView, progress, purchaseAction, saveIfCurrent, statuses, timestamp, today, type PlanMode,
} from './stockPlan'

const { view } = defineProps<{ view: PlanView }>()
const arrivals = view === 'arrivals'
const { busy, error, run } = useTask()
const arrivalFilters = { progress: '', pendingOnly: '', remainingOnly: '', shippedFrom: '', shippedTo: '', inspectedFrom: '', inspectedTo: '' }
const initial = { keyword: '', planMonth: '', warehouseId: '', status: '', source: '', applicant: '', ...arrivalFilters }
const filters = reactive({ ...initial }), applied = ref({ ...initial })
const filtersChanged = computed(() => (Object.keys(initial) as (keyof typeof initial)[])
  .some(key => filters[key] !== applied.value[key]))
const nonApproved = computed(() => !!filters.status && filters.status !== 'APPROVED')
const dateFilters = ref(false)
const data = ref<Page<Plan>>({ items: [], page: 1, size: 20, total: 0 })
const warehouses = ref<WarehouseOption[]>([])
const detail = ref<PlanDetail>(), editor = ref<PlanDetail | 'new'>(), deleting = ref<Plan>()
// 仅保存本次详情的分页。办理后自动重读沿用，手动打开任意详情均从首页开始。
const detailPages: PagePositions = new Map()
const mode = ref<PlanMode>('view')
const canViewOrder = computed(() => hasGlobalPermission('orders'))
const { current: order, open: readOrder, close: closeOrder } = useLinkedDetail<{ no: string; source: Plan; labels: OrderLabels }>()
watch([busy, detail, editor, deleting], closeOrder)
watch(canViewOrder, allowed => {
  if (!allowed && order.value) toast('订单查看权限已变更，请重新核对', 'error')
  closeOrder()
})
const canExport = computed(() => can(arrivals ? 'arrivals.export' : 'stockPlans.listExport'))
const month = today().slice(0, 7)
const summary = ref<PlanSummary>()
function shortcut(count: number | undefined, patch: Partial<typeof initial>) {
  if (!count || busy.value || filtersChanged.value) return
  return () => {
    Object.assign(filters, patch)
    search()
  }
}
const cards = computed(() => {
  const metrics = summary.value
  const plans = { label: arrivals ? '跟踪计划数' : '备货计划数', value: data.value.total,
    unit: '条', tone: 'violet', icon: '◇', foot: '符合当前筛选条件' }
  return arrivals ? [
    plans,
    { label: '含待验商品', value: metrics?.awaitingCount, unit: '条', tone: 'orange',
      icon: '○', foot: '含部分到货后仍需验收的计划', onClick: shortcut(metrics?.awaitingCount, { pendingOnly: 'true' }) },
    { label: '已到齐', value: metrics?.completedCount, unit: '条', tone: 'green',
      icon: '✓', foot: '全部合格入库的计划', onClick: shortcut(metrics?.completedCount, { progress: 'COMPLETED' }) },
    { label: '到货完成率', value: metrics && completion(metrics.qualifiedQty, metrics.approvedQty), unit: '%', tone: 'cyan',
      icon: '↗', foot: '合格件数 ÷ 批准件数' },
  ] : [
    plans,
    { label: '本月普通计划', value: metrics?.monthCount, unit: '条', tone: 'cyan',
      icon: '▤', foot: month + ' · 不含订单加急', onClick: shortcut(metrics?.monthCount, { planMonth: month, source: 'MONTHLY' }) },
    { label: '待审批', value: metrics?.pendingCount, unit: '条', tone: 'orange',
      icon: '○', foot: '已提交的待审计划', onClick: shortcut(metrics?.pendingCount, { status: 'PENDING_REVIEW', ...arrivalFilters }) },
    { label: '计划商品总量', value: metrics?.requestedQty, unit: '件', tone: 'green', icon: '▣',
      foot: '按折合件数汇总' },
  ]
})
async function load(page = data.value.page, params = applied.value, size = data.value.size) {
  if (params.shippedTo && params.shippedFrom > params.shippedTo) throw new Error('发货开始日不能晚于结束日')
  if (params.inspectedTo && params.inspectedFrom > params.inspectedTo) throw new Error('验收开始日不能晚于结束日')
  const [result, metrics, options] = await Promise.all([
    listPlans(view, { ...params, page, size }),
    getPlanSummary(view, params),
    listWarehouseOptions(arrivals ? 'ARRIVAL' : 'PLAN'),
  ])
  const last = Math.max(1, Math.ceil(result.total / result.size))
  if (page > last) {
    await load(last, params, size)
    return
  }
  applied.value = params
  data.value = result
  summary.value = metrics
  warehouses.value = options
}
function search(reset = false) {
  if (busy.value) return
  if (reset) {
    Object.assign(filters, initial)
    dateFilters.value = false
  }
  const params = { ...filters }
  void run(() => load(1, params))
}
function resize(size: number) {
  void run(() => load(1, applied.value, size))
}
function download() {
  void run(() => exportPlans(view, applied.value), arrivals ? '到货情况已导出' : '备货计划已导出')
}
function showOrder(source: Plan) {
  const no = source.sourceOrderNo
  if (!no || !canViewOrder.value) return
  void readOrder(async signal => ({ no, source, labels: await loadOrderLabels(signal) }))
}
function open(row: Plan, next: PlanMode | 'edit') {
  void run(async () => {
    detail.value = undefined
    detailPages.clear()
    const record = await getPlan(detailView(next, view), row.id)
    if (next === 'edit') {
      if (!record.plan.actions.includes('stockPlans.submit')) throw new Error('当前计划不可编辑，请刷新列表')
      editor.value = record
    } else {
      if (next === 'review' && !record.plan.actions.includes('stockPlans.review')) throw new Error('当前计划不可审批，请刷新列表')
      if (next === 'purchase' && !record.plan.actions.includes('stockPlans.purchase')) throw new Error('当前计划不可采购，请刷新列表')
      mode.value = next
      detail.value = record
    }
  })
}
function saved(message: string) {
  const page = editor.value === 'new' ? 1 : data.value.page
  const reopen = detail.value && (mode.value === 'purchase' || mode.value === 'arrival') ? detail.value.plan.id : null
  editor.value = undefined
  detail.value = undefined
  void run(async () => {
    await load(page)
    if (reopen) detail.value = await getPlan(detailView(mode.value, view), reopen)
  }, message)
}
function invalidate(message: string) {
  editor.value = undefined
  detail.value = undefined
  void run(async () => {
    error.value = message
    await load()
  })
}
function remove(row: Plan) {
  void run(async () => {
    const removed = await saveIfCurrent(deleteDraft(row), message => { error.value = message })
    deleting.value = undefined
    await load(removed && data.value.items.length === 1 ? Math.max(1, data.value.page - 1) : data.value.page)
    if (!removed) throw new Error(error.value)
  }, '已删除草稿')
}
const position = useSupplyMemory(view, () => summary.value && ({
  filters: { ...applied.value }, page: data.value.page, size: data.value.size, dates: dateFilters.value,
}))
onMounted(() => {
  if (position) {
    Object.assign(filters, position.filters)
    dateFilters.value = position.dates
  }
  void run(() => load(position?.page, { ...filters }, position?.size))
})
</script>

<template>
  <PageTitle
    :eyebrow="arrivals ? 'MODULE 09 · ARRIVAL TRACKING' : 'MODULE 08 · STOCK PLAN'"
    :description="arrivals
      ? '按发货批次验收。合格件优先补占订单缺口，拒收后按剩余可发件数补发。'
      : '普通备货按月提报，订单缺货自动提交加急计划。审批通过后可登记采购发货。'"
  ><slot /></PageTitle>
  <StatStrip :cards="cards" />
  <section v-if="!arrivals && can('stockPlans.submit')" class="panel supply-operations">
    <div class="supply-actions">
      <button class="btn btn-primary" :disabled="busy" @click="editor = 'new'">
        ＋ 提交备货申请
      </button>
    </div>
  </section>
  <section class="panel">
    <form class="filter-panel plan-search" @submit.prevent="search()">
      <label class="field"><span>计划月份</span><BusinessDate v-model="filters.planMonth" type="month" min="1000-01" max="9999-12" /></label>
      <label class="field"><span>计划来源</span>
        <select v-model="filters.source">
          <option value="">全部来源</option>
          <option value="MONTHLY">普通月度</option>
          <option value="URGENT">订单加急</option>
        </select>
      </label>
      <label class="field"><span>申请人</span>
        <input v-model.trim="filters.applicant" maxlength="128" placeholder="申请人姓名" />
      </label>
      <label class="field keyword"><span>关键词</span>
        <input v-model.trim="filters.keyword" maxlength="128" placeholder="订单、计划、商品、品类、批次或运单号" />
      </label>
      <label class="field"><span>收货仓库</span>
        <select v-model="filters.warehouseId">
          <option value="">全部仓库</option>
          <option v-for="w in warehouses" :key="w.id" :value="w.id">{{ w.name }}</option>
        </select>
      </label>
      <label v-if="!arrivals" class="field"><span>审批状态</span>
        <select v-model="filters.status" @change="nonApproved && Object.assign(filters, arrivalFilters)">
          <option value="">全部状态</option>
          <option v-for="(name, key) in statuses" :key="key" :value="key">{{ name }}</option>
        </select>
      </label>
      <label class="field"><span>到货状态</span>
        <select v-model="filters.progress" :disabled="nonApproved">
          <option value="">全部状态</option>
          <option v-for="(name, key) in progress" :key="key" :value="key">{{ key === 'WAITING' ? '待发货（含原单已补齐）' : name }}</option>
        </select>
      </label>
      <div class="conditions">
        <label title="已发货但尚未完成验收的商品">
          <input v-model="filters.pendingOnly" type="checkbox" true-value="true" false-value="" :disabled="nonApproved" />
          含待验商品
        </label>
        <label title="仍可继续发货，包括拒收后可补发的数量">
          <input v-model="filters.remainingOnly" type="checkbox" true-value="true" false-value="" :disabled="nonApproved" />
          有可发量（含补发）
        </label>
        <button type="button" class="btn" :disabled="nonApproved"
          :aria-expanded="dateFilters && !nonApproved" @click="dateFilters = !dateFilters">
          发货 / 验收日期{{ filters.shippedFrom || filters.shippedTo || filters.inspectedFrom || filters.inspectedTo ? ' · 已选' : '' }}
          <span class="date-arrow" aria-hidden="true"></span>
        </button>
        <div class="filter-actions">
          <button class="btn btn-primary" :disabled="busy">查询</button>
          <button type="button" class="btn" :disabled="busy" @click="search(true)">重置</button>
        </div>
      </div>
      <div v-if="dateFilters && !nonApproved" class="date-fields">
        <DateRange v-model:from="filters.shippedFrom" v-model:to="filters.shippedTo" label="发货日期" />
        <DateRange v-model:from="filters.inspectedFrom" v-model:to="filters.inspectedTo" label="验收日期" />
      </div>
    </form>
    <p v-if="filtersChanged && !busy" class="filter-note" role="status">
      条件已变更，请点击查询。<template v-if="summary">列表、统计和导出仍沿用上次成功查询的条件。</template>
    </p>
  </section>
  <section class="panel" :aria-busy="busy">
    <div class="panel-heading supply-heading">
      <div>
        <h2>{{ arrivals ? '到货跟踪' : '备货计划清单' }}</h2>
        <p>{{ applied.warehouseId ? '展示所选仓的匹配商品，发货和验收仅限该仓。' : '展示首项匹配商品和收货仓。' }}数量、进度和最新记录按整张计划的全部已授权明细汇总。</p>
      </div>
      <div class="right">
        <span class="count-badge">共 {{ data.total }} 条</span>
        <button v-if="canExport" class="btn btn-sm" :disabled="busy || !summary" @click="download">
          {{ arrivals ? '导出到货情况' : '导出备货计划' }}
        </button>
        <button class="btn btn-sm" :disabled="busy" @click="run(() => load())">刷新</button>
      </div>
    </div>
    <div class="table-wrap supply-table">
      <table class="data-table">
        <thead>
          <tr>
            <th>序号</th><th>{{ arrivals ? '关联备货计划' : '计划编号' }}</th>
            <th>备货商品 / 品类</th><th>{{ arrivals ? '收货仓库' : '收货仓库 / 地址' }}</th>
            <template v-if="arrivals">
              <th>合格 / 批准（件）</th><th>完成率</th><th>待验 / 拒收（件）</th>
            </template>
            <template v-else>
              <th>备货数量</th><th>申请人 / 申请时间</th>
            </template>
            <th>{{ arrivals ? '到货状态' : '审批 / 到货状态' }}</th>
            <th>期望到货日<span v-if="arrivals" class="cell-sub">最近验收日</span></th>
            <th>最新物流信息</th>
            <th class="op-cell">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(r, index) in data.items" :key="r.id">
            <td class="idx">{{ (data.page - 1) * data.size + index + 1 }}</td>
            <td class="plan-ref">
              <b class="plan-number"><CopyNumber :value="r.planNo" /></b>
              <StockOrderSource v-if="r.sourceOrderNo" :plan="r" :openable="canViewOrder"
                :disabled="busy" @open="showOrder(r)" />
              <span v-else class="cell-sub">{{ r.planMonth }} 月度计划</span>
              <span v-if="arrivals" class="cell-sub">申请人 <StockApplicant :plan="r" /></span>
            </td>
            <td class="wrap-cell">
              <button class="link-btn" :disabled="busy" @click="open(r, 'items')">{{ r.productName }}</button>
              <span class="cell-sub">{{ r.categoryName?.trim() || '未记录品类' }}{{ r.categoryCount > 1 ? '等 ' + r.categoryCount + ' 类' : '' }} · 共 {{ r.itemCount }} 项</span>
            </td>
            <td class="wrap-cell">
              {{ r.receivingWarehouseName || r.warehouseName || '—' }}
              <span v-if="!arrivals" class="cell-sub">{{ r.receivingAddress || r.deliveryAddress }}</span>
              <span v-if="r.warehouseCount > 1" class="cell-sub">共 {{ r.warehouseCount }} 个仓</span>
            </td>
            <template v-if="arrivals">
              <td><b>{{ r.qualifiedQty }}</b> / {{ r.approvedQty }}</td>
              <td>
                <div v-if="r.approvedQty" class="bar-cell">
                  <div class="bar-track"><div class="bar-fill" :style="{ width: completion(r.qualifiedQty, r.approvedQty) + '%' }" /></div>
                  {{ completion(r.qualifiedQty, r.approvedQty) }}%
                </div>
                <span v-else>待核</span>
              </td>
              <td>{{ r.pendingQty }} / {{ r.rejectedQty }}</td>
            </template>
            <template v-else>
              <td><b>{{ r.requestedQty }}</b> 件</td>
              <td class="wrap-cell">
                <StockApplicant :plan="r" />
                <span class="cell-sub">{{ timestamp(r.submittedAt) }}</span>
              </td>
            </template>
            <td class="plan-progress">
              <div v-if="!arrivals">
                <span :class="['chip', { APPROVED: 'chip-success', REJECTED: 'chip-danger', DRAFT: 'chip-muted', PENDING_REVIEW: 'chip-warn', CLOSED: 'chip-muted' }[r.status]]">
                  {{ statuses[r.status] }}
                </span>
              </div>
              <span v-if="r.status === 'APPROVED'" :class="['chip', { WAITING: 'chip-muted', SHIPPED: 'chip-warn', PARTIAL: 'chip-info', COMPLETED: 'chip-success' }[r.progress]]">
                {{ arrivalLabel(r) }}
              </span>
              <span v-if="r.pendingQty > 0 && !arrivals" class="cell-sub">待验 {{ r.pendingQty }} 件</span>
              <span v-if="r.remainingQty > 0" class="cell-sub">可发 {{ r.remainingQty }} 件</span>
            </td>
            <td>
              {{ r.expectedFrom || '—' }}<span v-if="r.expectedTo && r.expectedTo !== r.expectedFrom" class="cell-sub">至 {{ r.expectedTo }}</span>
              <span v-if="arrivals" class="cell-sub" :title="timestamp(r.inspectedAt)">
                {{ r.inspectedAt ? '验收 ' + timestamp(r.inspectedAt).slice(0, 10) : '—' }}
              </span>
            </td>
            <td class="tracking">
              <template v-if="r.trackingNo || r.deliveryNo || r.carrierName">
                <div>物流单号　<CopyNumber :value="r.trackingNo" /></div>
                <span class="cell-sub">承运商　{{ r.carrierName || '—' }}</span>
                <span class="cell-sub">发货批次　<CopyNumber :value="r.deliveryNo" /></span>
              </template>
              <template v-else>—</template>
            </td>
            <td class="op-cell">
              <div class="op-group">
                <button class="op-btn" :disabled="busy" @click="open(r, 'view')">{{ arrivals ? '查看收货单' : '查看明细' }}</button>
                <button v-if="!arrivals && r.actions.includes('stockPlans.review')" class="op-btn" :disabled="busy" @click="open(r, 'review')">审批</button>
                <button v-if="purchaseAction(r)" class="op-btn" :disabled="busy" @click="open(r, 'purchase')">{{ purchaseAction(r) }}</button>
                <button v-if="r.pendingQty > 0 && r.actions.includes('arrivals.receive')" class="op-btn" :disabled="busy" @click="open(r, 'arrival')">分批验收</button>
                <template v-if="!arrivals && r.actions.includes('stockPlans.submit')">
                  <button class="op-btn" :disabled="busy" @click="open(r, 'edit')">{{ r.status === 'REJECTED' ? '修改重提' : '编辑' }}</button>
                  <button v-if="r.status === 'DRAFT'" class="op-btn danger" :disabled="busy" @click="error = ''; deleting = r">删除</button>
                </template>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="!data.items.length && !busy && !error" class="empty-state">
      {{ arrivals ? '暂无符合条件的已批准计划' : '暂无符合条件的备货计划' }}
    </p>
    <Pager supply v-bind="data" selectable :busy="busy" @change="p => run(() => load(p))" @resize="resize" />
  </section>
  <StockPlanEditor v-if="editor" :original="editor === 'new' ? undefined : editor" @close="editor = undefined" @saved="saved" @invalidate="invalidate" />
  <StockPlanDetail v-if="detail" :positions="detailPages" :detail="detail" :mode="mode"
    :warehouse-id="applied.warehouseId" :arrivals="detailView(mode, view) === 'arrivals'"
    :can-view-order="canViewOrder" @order="showOrder" @cancel-order="closeOrder"
    @close="detail = undefined" @saved="saved" @invalidate="invalidate" @open="open" />
  <OrderDetailDialog v-if="order && canViewOrder" supply :order-no="order.no" :source="order.source" :labels="order.labels"
    @close="closeOrder" />
  <EditorDialog v-if="deleting" class="supply-dialog" eyebrow="STOCK PLAN · 草稿" title="删除备货草稿" @close="!busy && (deleting = undefined)">
    <p>确认删除草稿「{{ deleting.planNo }}」及其全部明细？</p>
    <div class="form-actions">
      <button class="btn" :disabled="busy" @click="deleting = undefined">取消</button>
      <button class="btn btn-danger" :disabled="busy" @click="remove(deleting)">确认删除</button>
    </div>
  </EditorDialog>
</template>

<style scoped>
.plan-search, .date-fields { display: flex; flex-wrap: wrap; gap: 12px; align-items: end; }
.plan-search { container-type: inline-size; }
.plan-search .field { flex: 1 1 145px; min-width: 0; }
.plan-search input, .plan-search select { min-width: 0; }
@container (min-width: 1244px) {
  .plan-search .keyword { flex: 2 1 302px; }
}
@container (min-width: 616px) and (width < 1244px) {
  .plan-search .field { flex-basis: calc((100% - 36px) / 4); }
}
@container (width < 616px) {
  .plan-search .field { flex-basis: max(145px, calc((100% - 12px) / 2)); }
  .plan-search .keyword { flex-basis: 100%; }
}
.conditions, .date-fields { flex-basis: 100%; }
.conditions, .supply-heading, .supply-heading .right { flex-wrap: wrap; }
.conditions { display: flex; align-items: center; gap: 8px; }
.conditions label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: var(--surface-2);
  color: var(--text-2);
  font-size: 12px;
  cursor: pointer;
}
.conditions input { margin: 0; accent-color: var(--brand); cursor: inherit; }
.conditions label:has(:disabled) { opacity: .45; cursor: not-allowed; }
.conditions label:hover:has(:enabled), .conditions label:has(:checked), .conditions [aria-expanded="true"] {
  border-color: var(--brand);
  background: var(--brand-soft);
  color: var(--brand-ink);
}
.date-arrow { width: 6px; height: 6px; border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: translateY(-1px) rotate(45deg); }
[aria-expanded="true"] .date-arrow { transform: translateY(1px) rotate(225deg); }
.filter-note { margin: 0; padding: 0 18px 14px; font-size: 12px; color: var(--brand-ink); }
.data-table th, .data-table td { padding-inline: 8px; }
@media (max-width: 1500px) {
  .data-table th, .data-table td { padding-inline: 6px; }
}
.data-table .plan-ref { min-width: 176px; white-space: normal; }
.plan-number :deep(.copy-no) { white-space: nowrap; font-variant-numeric: tabular-nums; }
.data-table .wrap-cell { min-width: 108px; max-width: 154px; overflow-wrap: anywhere; }
.data-table .tracking { min-width: 148px; max-width: 205px; white-space: normal; overflow-wrap: anywhere; }
.data-table .bar-cell { min-width: 92px; }
.plan-progress .chip { width: max-content; max-width: 9em; white-space: normal; text-wrap: balance; border-radius: 9px; }
.op-group { max-width: 176px; flex-wrap: wrap; gap: 3px; }
.chip { margin-block: 2px; }
</style>
