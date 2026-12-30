<script setup lang="ts">
import { computed, onMounted, reactive, ref, shallowRef } from 'vue'
import { getPlan, listArrivalBatches, listPlans, type PlanDetail, type PlanItem, type PlanView } from '../api/stockPlans'
import { listWarehouseOptions, type WarehouseOption } from '../api/supply'
import { can, hasGlobalPermission, linkFor } from '../router'
import { useTask } from '../task'
import PageTitle from '../components/PageTitle.vue'
import Pager from '../components/Pager.vue'
import StockApplicant from './StockApplicant.vue'
import StockOrder from './StockOrder.vue'
import StockBatchForm from './StockBatchForm.vue'
import StockPlanDetail from './StockPlanDetail.vue'
import StockPlanEditor from './StockPlanEditor.vue'
import StockFocus from './StockFocus.vue'
import { useSupplyMemory } from './supplyMemory'
import { type BatchDetails } from './stockPlan'
import { canDispatch, canInspect, deskDetail, deskRow, linkedRow, listParams, type DeskDetail, type DeskQuery, type DeskRow } from './stockDesk'

const { view, initial } = defineProps<{
  view: PlanView
  initial?: { id: string; keyword: string; warehouseId: string }
}>()
const emit = defineEmits<{ consume: []; jump: [id: string, keyword: string, warehouseId: string] }>()
const arrivals = view === 'arrivals'
const { run, busy, error } = useTask()
const warehouses = ref<WarehouseOption[]>()
const emptyQuery: DeskQuery = { keyword: '', warehouseId: '', filter: '', source: '' }
const query = reactive({ ...emptyQuery })
const applied = ref<DeskQuery>()
let lastRequest: { query: DeskQuery; page: number } | undefined
const page = ref(1)
const total = ref(0)
const rows = shallowRef<DeskRow[]>([])
const selected = ref('')
const detail = shallowRef<DeskDetail>()
const editor = shallowRef<PlanDetail | 'new'>()
const reviewing = ref(false)
const canViewOrder = computed(() => hasGlobalPermission('orders'))
const showOrder = ref(false)
const operation = shallowRef<{ ship: PlanItem } | { receive: BatchDetails }>()
const feedback = ref('')
const receivedBatch = ref('')
const target = shallowRef(initial)
const size = 10
const saved = useSupplyMemory('desk-' + view, () => applied.value && ({
  query: applied.value, page: page.value, id: selected.value, target: target.value,
}))
if (!initial && saved) target.value = saved.target
const filters = computed(() => arrivals
  ? [['', '全部'], ['PENDING', '待验收'], ['COMPLETED', '已验完']]
  : [['', '全部'], ['SHIP', '可发货'], ['RECEIVE', '有待验'], ['PENDING_REVIEW', '待审批']])
function matchesQuery(params: DeskQuery) {
  return query.keyword === params.keyword && query.source === params.source &&
    query.warehouseId === params.warehouseId && query.filter === params.filter
}
const changed = computed(() => applied.value && !matchesQuery(applied.value))

async function select(row: DeskRow) {
  showOrder.value = false
  selected.value = row.id
  detail.value = undefined
  const record = await getPlan(view, row.planId)
  detail.value = deskDetail(view, row, record, applied.value!.warehouseId)
}

async function load(params: DeskQuery, next: number, prefer = '') {
  lastRequest = { query: params, page: next }
  detail.value = undefined
  if (!warehouses.value) warehouses.value = await listWarehouseOptions(arrivals ? 'ARRIVAL' : 'PLAN')
  const request = { ...listParams(view, params), page: next, size }
  const result = arrivals ? await listArrivalBatches(request) : await listPlans(view, request)
  const last = Math.max(1, Math.ceil(result.total / size))
  if (next > last) return load(params, last, prefer)
  page.value = result.page
  total.value = result.total
  rows.value = result.items.map(row => deskRow(row, params.warehouseId))
  applied.value = params
  selected.value = ''
  // 验收结果属于刚办理的批次。批次已移出当前页时等仓管主动选择下一批。
  const choice = target.value ? linkedRow(rows.value, target.value)
    : rows.value.find(r => r.id === (receivedBatch.value || prefer)) ?? (receivedBatch.value ? undefined : rows.value[0])
  if (choice) await select(choice)
}

function clearFeedback() {
  receivedBatch.value = ''
  feedback.value = ''
}
function search(filter = query.filter) {
  if (busy.value) return
  clearFeedback()
  target.value = undefined
  query.filter = filter
  void run(() => load({ ...query }, 1))
}
function resetQuery() {
  Object.assign(query, emptyQuery)
  search()
}
function refresh(next?: number) {
  if (error.value && lastRequest && next == null) {
    const request = lastRequest
    if (!matchesQuery(request.query)) return search()
    void run(() => load(request.query, request.page, selected.value))
    return
  }
  if (changed.value) return search()
  // 刷新和翻页不代表选中了下一批，保留刚办理的批次和结果。
  if (!receivedBatch.value) feedback.value = ''
  void run(() => load({ ...query }, next ?? page.value, selected.value))
}
function choose(row: DeskRow) {
  target.value = undefined
  clearFeedback()
  void run(() => select(row))
}
function closeForms() {
  showOrder.value = false
  operation.value = undefined
  reviewing.value = false
  editor.value = undefined
}
function completed(message: string) {
  reloadAfterAction(message, editor.value === 'new')
}
function invalidate(message: string) {
  reloadAfterAction(message, false)
}
function reloadAfterAction(message: string, created: boolean) {
  receivedBatch.value = operation.value && 'receive' in operation.value ? operation.value.receive.batch.id : ''
  closeForms()
  feedback.value = message
  void run(() => load({ ...applied.value! }, created ? 1 : page.value, created ? '' : selected.value))
}
function dispatch(item: PlanItem) {
  const record = detail.value
  if (!record || arrivals || !record.items.includes(item) || !canDispatch(record.detail.plan, item)) return
  operation.value = { ship: item }
}
function inspect() {
  if (arrivals && detail.value?.batch && canInspect(detail.value)) operation.value = { receive: detail.value.batch }
}
onMounted(() => {
  const first = initial
  if (first) {
    Object.assign(query, { keyword: first.keyword, warehouseId: first.warehouseId })
    emit('consume')
  } else if (saved) Object.assign(query, saved.query)
  void run(() => load({ ...query }, first ? 1 : saved?.page ?? 1, first ? '' : saved?.id))
})
</script>

<template>
  <PageTitle :eyebrow="arrivals ? 'MODULE 09 · 到货验收' : 'MODULE 08 · 备货计划'"
    :description="arrivals ? '仓管按运单查找批次。实物到仓后再验收，合格件自动入库。' : '普通备货需审批，订单缺货由系统自动提报、免审批。采购登记实际发货后，仓管在到货情况按批验收。'">
    <slot />
  </PageTitle>
  <div class="desk" :aria-busy="busy">
    <aside class="panel">
      <div class="heading">
        <h2>{{ arrivals ? '发货批次' : '计划清单' }}</h2>
        <button v-if="!arrivals && can('stockPlans.submit')" class="btn btn-sm btn-soft"
          :disabled="busy || !applied" @click="editor = 'new'">＋ 提交申请</button>
        <button class="link-btn" :disabled="busy" @click="refresh()">刷新</button>
      </div>
      <form class="search" @submit.prevent="search()">
        <div class="lookup">
          <label class="field">
            <select v-model="query.warehouseId" aria-label="收货仓库" :disabled="busy" @change="search()">
              <option value="">全部收货仓库</option>
              <option v-for="w in warehouses" :key="w.id" :value="w.id">{{ w.name }}</option>
            </select>
          </label>
          <label v-if="!arrivals" class="field origin">
            <select v-model="query.source" aria-label="备货来源" :disabled="busy" @change="search()">
              <option value="">全部来源</option>
              <option value="URGENT">订单加急</option>
              <option value="MONTHLY">普通备货</option>
            </select>
          </label>
        </div>
        <div class="lookup">
          <label class="field">
            <input v-model.trim="query.keyword" :disabled="busy" type="search" maxlength="128" aria-label="搜索"
              :placeholder="arrivals ? '运单号、批次号、计划号或商品' : '商品、计划号或订单号'" />
          </label>
          <button class="btn btn-sm" :disabled="busy">查询</button>
          <button type="button" class="link-btn" :disabled="busy" @click="resetQuery">重置</button>
        </div>
        <div class="filters">
          <button v-for="[key, name] in filters" :key="key" type="button" :aria-pressed="query.filter === key"
            :disabled="busy" @click="search(key)">{{ name }}</button>
        </div>
      </form>
      <p v-if="changed && !error" class="inline-note">筛选已更改，请查询后办理。</p>
      <div class="results">
        <button v-for="row in rows" :key="row.id" class="record" :aria-pressed="selected === row.id"
          :disabled="busy || changed" @click="choose(row)">
          <span class="record-head">
            <b>{{ row.title }}</b>
            <span class="chip" :class="'chip-' + row.tone">{{ row.status }}</span>
          </span>
          <span v-if="row.plan && row.plan.status !== 'DRAFT'" class="origin-tags">
            <span v-if="row.plan.sourceOrderNo" class="chip"
              :class="row.plan.sourceCancelled || row.plan.sourceShortageQty == null ? 'chip-muted'
                : row.plan.sourceShortageQty ? 'chip-danger' : 'chip-success'">
              {{ row.plan.sourceCancelled ? '订单加急 · 原单已撤销' : '订单加急' }}
            </span>
            <StockApplicant :plan="row.plan" />
          </span>
          <small>{{ row.subtitle }}<template v-if="row.amounts"> · {{ row.amounts }}</template></small>
          <small v-if="row.plan?.sourceOrderNo">原单 {{ row.plan.sourceOrderNo }}</small>
          <small v-if="row.plan">{{ row.submitted }}</small>
          <small v-if="row.plan">计划 {{ row.planNo }}</small>
          <small v-else-if="row.batchInfo">{{ row.batchInfo }}</small>
        </button>
        <p v-if="!rows.length && !busy && !error" class="empty-state">暂无匹配的{{ arrivals ? '批次' : '计划' }}</p>
      </div>
      <Pager :page="page" :size="size" :total="total" :busy="busy || changed" @change="refresh" />
    </aside>
    <section class="panel current">
      <div v-if="feedback" class="inline-note" role="status">{{ feedback }}</div>
      <p v-if="busy" class="empty-state">正在读取{{ arrivals ? '到货批次' : '备货计划' }}…</p>
      <p v-else-if="error" class="empty-state" role="alert">
        {{ error }} <button class="link-btn" @click="refresh()">重试本次查询</button>
      </p>
      <p v-else-if="changed" class="empty-state">请先查询，确认本次要办理的收货仓和单据。</p>
      <StockFocus v-else-if="detail" :key="selected" :record="detail" :warehouse-id="applied?.warehouseId" :keyword="applied?.keyword"
        :can-view-order="canViewOrder" @order="showOrder = true"
        :linked="!!linkFor(arrivals ? 'stockPlans' : 'arrivals')" @dispatch="dispatch" @inspect="inspect"
        @edit="editor = detail.detail" @review="reviewing = true" @jump="(id, keyword) => emit('jump', id, keyword, query.warehouseId)" />
      <p v-else-if="target" class="empty-state">当前页没有找到关联单据 {{ target.keyword }}，请翻页或重新查询后核对。</p>
      <div v-else-if="receivedBatch" class="empty-state">
        <template v-if="rows.length">
          本批次已移出当前页。请从清单选择批次，或
          <button class="link-btn" @click="choose(rows[0])">继续处理下一批（{{ rows[0].number }}）</button>
        </template>
        <template v-else>当前筛选下已无其他批次。</template>
      </div>
      <p v-else class="empty-state">暂无可展示的单据</p>
    </section>
  </div>
  <StockBatchForm v-if="detail && operation" guided :detail="detail.detail" :operation="operation"
    @close="closeForms" @saved="completed" @invalidate="invalidate" />
  <StockPlanEditor v-if="editor" :original="editor === 'new' ? undefined : editor"
    @close="closeForms" @saved="completed" @invalidate="invalidate" />
  <StockPlanDetail v-if="reviewing && detail" :detail="detail.detail" mode="review" :arrivals="false"
    :can-view-order="canViewOrder" @order="showOrder = true" @cancel-order="showOrder = false"
    @close="closeForms" @saved="completed" @invalidate="invalidate" />
  <StockOrder v-if="showOrder && detail?.detail.plan.sourceOrderNo" :order-no="detail.detail.plan.sourceOrderNo"
    :source="detail.detail.plan" @close="showOrder = false" />
</template>

<style scoped>
.desk { display: grid; grid-template-columns: minmax(310px, 30%) minmax(0, 1fr); align-items: start; gap: 16px; }
.desk .panel { margin: 0; padding: 0; min-width: 0; overflow-wrap: anywhere; }
.desk .current { display: grid; gap: 18px; padding: 22px; }
.heading, .lookup, .filters { display: flex; gap: 9px; align-items: center; }
.heading { padding: 17px 16px 0; }
.heading h2 { font-size: 16px; margin: 0 auto 0 0; }
.search { padding: 15px 16px; display: grid; gap: 11px; }
.lookup label { flex: 1; min-width: 0; }
.lookup .origin { flex: 0 0 100px; }
.search :is(input, select) { width: 100%; min-width: 0; }
.filters { gap: 4px; }
.filters button { flex: auto; color: var(--text-2); background: transparent; border: none; padding: 7px 2px; font-size: 12px; border-radius: 7px; }
.filters button[aria-pressed=true] { color: var(--brand-ink); background: var(--brand-soft); font-weight: 700; }
.results { max-height: 560px; overflow: auto; }
.record { display: grid; grid-template-columns: minmax(0, 1fr); width: 100%; text-align: left; gap: 5px;
  color: var(--text-1); background: transparent; border: 0; border-top: 1px solid var(--line); padding: 13px 16px; font-size: 14px; }
.record-head, .origin-tags { display: flex; gap: 5px 8px; align-items: center; }
.record-head { justify-content: space-between; }
.record-head b { min-width: 0; }
.origin-tags { flex-wrap: wrap; font-size: 12px; }
.record small { font-size: 12px; color: var(--text-2); }
.record:hover { background: var(--surface-2); }
.record[aria-pressed=true] { box-shadow: inset 3px 0 var(--brand); background: var(--brand-soft); }
.record .chip { flex-shrink: 0; }
.desk :deep(.pager) { padding: 12px; flex-wrap: wrap; gap: 6px; }
@media (max-width: 930px) {
  .desk { grid-template-columns: 1fr; }
  .results { max-height: 225px; }
}
</style>
