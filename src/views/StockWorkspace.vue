<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { loadOrderLabels, type OrderLabels } from '../api/orderDisplay'
import {
  deleteDraft, exportPlans, getPlan, getPlanSummary, listPlans, type Plan, type PlanDetail, type PlanSummary, type PlanView,
} from '../api/stockPlans'
import { listWarehouseOptions, type WarehouseOption } from '../api/supply'
import type { Page } from '../api/system'
import { can, hasGlobalPermission } from '../router'
import { useTask } from '../task'
import { toast } from '../toast'
import EditorDialog from '../components/EditorDialog.vue'
import PageTitle from '../components/PageTitle.vue'
import Pager from '../components/Pager.vue'
import StatStrip from '../components/StatStrip.vue'
import OrderDetailDialog from './OrderDetailDialog.vue'
import StockOrderSource from './StockOrderSource.vue'
import StockPlanEditor from './StockPlanEditor.vue'
import StockPlanDetail from './StockPlanDetail.vue'
import { useLinkedDetail } from './urgentPlan'
import {
  completion, detailView, progress, saveIfCurrent, statuses, timestamp, today, type PlanMode,
} from './stockPlan'

const { view } = defineProps<{ view: PlanView }>()
const arrivals = view === 'arrivals'
const { busy, error, run } = useTask()
const initial = { keyword: '', planMonth: '', warehouseId: '', status: '', progress: '' }
const filters = reactive({ ...initial }), applied = ref({ ...initial })
const data = ref<Page<Plan>>({ items: [], page: 1, size: 20, total: 0 })
const warehouses = ref<WarehouseOption[]>([])
const detail = ref<PlanDetail>(), editor = ref<PlanDetail | 'new'>(), deleting = ref<Plan>()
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
const cards = computed(() => {
  const metrics = summary.value
  const plans = { label: arrivals ? '跟踪计划数' : '备货计划数', value: data.value.total,
    unit: '条', tone: 'violet', icon: '◇', foot: '符合当前筛选条件' }
  return arrivals ? [
    plans,
    { label: '含待验商品', value: metrics?.awaitingCount, unit: '条', tone: 'orange',
      icon: '○', foot: '含部分到货后仍需验收的计划' },
    { label: '已到齐', value: metrics?.completedCount, unit: '条', tone: 'green',
      icon: '✓', foot: '全部合格入库的计划' },
    { label: '到货完成率', value: metrics && completion(metrics.qualifiedQty, metrics.approvedQty), unit: '%', tone: 'cyan',
      icon: '↗', foot: '合格件数 ÷ 批准件数' },
  ] : [
    plans,
    { label: '本月普通计划', value: metrics?.monthCount, unit: '条', tone: 'cyan',
      icon: '▤', foot: month + ' · 不含订单加急' },
    { label: '待审批', value: metrics?.pendingCount, unit: '条', tone: 'orange',
      icon: '○', foot: '已提交的待审计划' },
    { label: '计划商品总量', value: metrics?.requestedQty, unit: '件', tone: 'green', icon: '▣',
      foot: '按折合件数汇总' },
  ]
})
async function load(page = data.value.page, params = applied.value) {
  const [result, metrics, options] = await Promise.all([
    listPlans(view, { ...params, page, size: data.value.size }),
    getPlanSummary(view, params),
    listWarehouseOptions(arrivals ? 'ARRIVAL' : 'PLAN'),
  ])
  const last = Math.max(1, Math.ceil(result.total / result.size))
  if (page > last) {
    await load(last, params)
    return
  }
  applied.value = params
  data.value = result
  summary.value = metrics
  warehouses.value = options
}
function search(reset = false) {
  if (reset) Object.assign(filters, initial)
  const params = { ...filters }
  void run(() => load(1, params))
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
onMounted(() => search())
</script>

<template>
  <PageTitle
    :eyebrow="arrivals ? 'MODULE 09 · ARRIVAL TRACKING' : 'MODULE 08 · STOCK PLAN'"
    :description="arrivals
      ? '按发货批次验收。合格件优先补占订单缺口，拒收后按剩余可发件数补发。'
      : '普通备货按月提报，订单缺货自动提交加急计划。审批通过后可登记采购发货。'"
  />
  <StatStrip :cards="cards" />
  <section v-if="!arrivals && (canExport || can('stockPlans.submit'))" class="panel supply-operations">
    <div class="supply-actions">
      <button v-if="canExport" class="btn" :disabled="busy || !summary" @click="download">导出备货计划</button>
      <button v-if="can('stockPlans.submit')" class="btn btn-primary" :disabled="busy" @click="editor = 'new'">
        ＋ 提交备货申请
      </button>
    </div>
  </section>
  <section class="panel">
    <form class="filter-panel filter-row" @submit.prevent="search()">
      <label class="field"><span>计划月份</span><input v-model="filters.planMonth" type="month" min="1000-01" max="9999-12" /></label>
      <label class="field"><span>关键词</span>
        <input v-model.trim="filters.keyword" maxlength="128" placeholder="订单号 / 计划编号 / 商品" />
      </label>
      <label class="field"><span>收货仓库</span>
        <select v-model="filters.warehouseId">
          <option value="">全部仓库</option>
          <option v-for="w in warehouses" :key="w.id" :value="w.id">{{ w.name }}</option>
        </select>
      </label>
      <label v-if="arrivals" class="field"><span>到货状态</span>
        <select v-model="filters.progress">
          <option value="">全部状态</option>
          <option v-for="(name, key) in progress" :key="key" :value="key">{{ name }}</option>
        </select>
      </label>
      <label v-else class="field"><span>审批状态</span>
        <select v-model="filters.status">
          <option value="">全部状态</option>
          <option v-for="(name, key) in statuses" :key="key" :value="key">{{ name }}</option>
        </select>
      </label>
      <div class="filter-actions">
        <button class="btn btn-primary" :disabled="busy">查询</button>
        <button type="button" class="btn" :disabled="busy" @click="search(true)">重置</button>
      </div>
    </form>
  </section>
  <section class="panel" :aria-busy="busy">
    <div class="panel-heading supply-heading">
      <div>
        <h2>{{ arrivals ? '到货跟踪' : '备货计划清单' }}</h2>
        <p>列表展示首项商品和收货仓，数量按授权范围内的计划明细汇总。</p>
      </div>
      <div class="right">
        <span class="count-badge">共 {{ data.total }} 条</span>
        <button v-if="canExport" class="btn btn-sm" :disabled="busy || !summary" @click="download">导出列表</button>
        <button class="btn btn-sm" :disabled="busy" @click="run(() => load())">刷新</button>
      </div>
    </div>
    <div class="table-wrap">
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
            <th>期望到货日<span v-if="arrivals" class="cell-sub">实际到货日</span></th>
            <th>最新物流单号</th><th>{{ arrivals ? '到货状态' : '审批 / 到货状态' }}</th><th class="op-cell">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(r, index) in data.items" :key="r.id">
            <td class="idx">{{ (data.page - 1) * data.size + index + 1 }}</td>
            <td class="plan-ref">
              <b>{{ r.planNo }}</b>
              <StockOrderSource v-if="r.sourceOrderNo" :plan="r" :openable="canViewOrder"
                :disabled="busy" @open="showOrder(r)" />
              <span v-else class="cell-sub">{{ r.planMonth }} 月度计划</span>
              <span v-if="arrivals && r.deliveryNo" class="cell-sub" title="最近发货批次">{{ r.deliveryNo }}</span>
            </td>
            <td class="wrap-cell">
              <button class="link-btn" :disabled="busy" @click="open(r, 'items')">{{ r.productName }}</button>
              <span class="cell-sub">{{ r.categoryName }}{{ r.categoryCount > 1 ? '等 ' + r.categoryCount + ' 类' : '' }} · 共 {{ r.itemCount }} 项</span>
            </td>
            <td :class="{ 'wrap-cell': !arrivals }">
              {{ r.receivingWarehouseName || r.warehouseName }}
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
              <td>{{ r.applicantName }}<span class="cell-sub">{{ timestamp(r.submittedAt) }}</span></td>
            </template>
            <td>
              {{ r.expectedFrom || '—' }}<span v-if="r.expectedTo && r.expectedTo !== r.expectedFrom" class="cell-sub">至 {{ r.expectedTo }}</span>
              <span v-if="arrivals" class="cell-sub" title="按最近一次验收时间展示">实际 {{ timestamp(r.inspectedAt).slice(0, 10) }}</span>
            </td>
            <td class="tracking">{{ r.trackingNo || '—' }}<span v-if="r.trackingNo" class="cell-sub">{{ r.carrierName }}</span></td>
            <td>
              <div v-if="!arrivals">
                <span :class="['chip', { APPROVED: 'chip-success', REJECTED: 'chip-danger', DRAFT: 'chip-muted', PENDING_REVIEW: 'chip-warn', CLOSED: 'chip-muted' }[r.status]]">
                  {{ statuses[r.status] }}
                </span>
              </div>
              <span v-if="r.status === 'APPROVED'" :class="['chip', { WAITING: 'chip-muted', SHIPPED: 'chip-warn', PARTIAL: 'chip-info', COMPLETED: 'chip-success' }[r.progress]]">
                {{ progress[r.progress] }}
              </span>
            </td>
            <td class="op-cell">
              <div class="op-group">
                <button class="op-btn" :disabled="busy" @click="open(r, 'view')">查看</button>
                <button v-if="arrivals" class="op-btn" :disabled="busy" @click="open(r, 'arrival')">收货单</button>
                <button v-else class="op-btn" :disabled="busy" @click="open(r, 'items')">查看明细</button>
                <button v-if="!arrivals && r.actions.includes('stockPlans.review')" class="op-btn" :disabled="busy" @click="open(r, 'review')">审批</button>
                <button v-if="r.actions.includes('stockPlans.purchase')" class="op-btn" :disabled="busy" @click="open(r, 'purchase')">{{ arrivals ? '去采购' : '采购' }}</button>
                <button v-if="r.actions.includes('arrivals.receive')" class="op-btn" :disabled="busy" @click="open(r, 'arrival')">分批验收</button>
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
    <Pager v-bind="data" @change="p => run(() => load(p))" />
  </section>
  <StockPlanEditor v-if="editor" :original="editor === 'new' ? undefined : editor" @close="editor = undefined" @saved="saved" @invalidate="invalidate" />
  <StockPlanDetail v-if="detail" :detail="detail" :mode="mode" :arrivals="detailView(mode, view) === 'arrivals'"
    :can-view-order="canViewOrder" @order="showOrder" @cancel-order="closeOrder"
    @close="detail = undefined" @saved="saved" @invalidate="invalidate" @open="open" />
  <OrderDetailDialog v-if="order && canViewOrder" :order-no="order.no" :source="order.source" :labels="order.labels"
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
.data-table th, .data-table td { padding-inline: 8px; }
.plan-ref .cell-sub { max-width: 158px; white-space: normal; overflow-wrap: anywhere; }
.data-table .wrap-cell { min-width: 108px; max-width: 154px; overflow-wrap: anywhere; }
.data-table .tracking { max-width: 112px; white-space: normal; overflow-wrap: anywhere; }
.data-table .bar-cell { min-width: 92px; }
.op-group { max-width: 176px; flex-wrap: wrap; gap: 3px; }
.chip { margin-block: 2px; }
</style>
