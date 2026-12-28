<script setup lang="ts">
import TrackingButton from '../components/TrackingButton.vue'
import { computed, onMounted, ref, shallowRef } from 'vue'
import { checkRows, type RowLocator } from '../api/rowError'
import { ApiError } from '../api/http'
import { acceptTask, listFulfillmentTasks, shipTask, stockTime, type FulfillmentTask, type TaskTarget } from '../api/inventory'
import { listCarriers, newRequestKey } from '../api/supply'
import type { Page } from '../api/system'
import type { Warehouse } from '../api/warehouses'
import SupplyPages from '../components/SupplyPages.vue'
import EditorDialog from '../components/EditorDialog.vue'
import EvidencePhotos from '../components/EvidencePhotos.vue'
import CopyNumber from '../components/CopyNumber.vue'
import Pager from '../components/Pager.vue'
import { hasGlobalPermission } from '../router'
import StockOrder from './StockOrder.vue'
import { useSupplyMemory } from './supplyMemory'
import { useTask } from '../task'
import { acceptAll, acceptanceBody, acceptanceDraft, canDispatch, canRegister, taskAction } from './customerAcceptance'
import { timestamp } from './stockPlan'

const { warehouse, initial, inventoryBusy } = defineProps<{ warehouse: Warehouse; initial: TaskTarget; inventoryBusy: boolean }>()
const emit = defineEmits<{ close: []; refresh: [message?: string] }>()
const { busy, run } = useTask()
const orderNo = ref('')
const keyword = ref('')
const stage = ref('')
const mayShip = (task: FulfillmentTask) => canDispatch(task, warehouse.actions)
const size = ref(10)
const locator = ref<RowLocator>()
const data = shallowRef<Page<FulfillmentTask>>()
const selected = shallowRef<FulfillmentTask>()
const draft = ref<ReturnType<typeof acceptanceDraft>>()
const manualAcceptance = ref(false)
const filled = computed(() => draft.value?.quantities.some(row => row.acceptedQty !== '' || row.rejectedQty !== ''))
const uploading = ref(false)
const mayAccept = computed(() => warehouse.actions.includes('warehouseDetail.accept'))
const locked = computed(() => busy.value || uploading.value || inventoryBusy)
const carriers = ref<string[]>([])
const carrierName = ref('')
const trackingNo = ref('')
const uncertain = ref(false)
const stages = { WAITING_STOCK: '等待备货', READY_TO_SHIP: '已备齐', SHIPPED: '已出库' }
let applied = { keyword: '', stage: '' }
let requestKey = ''

function preciseTime(value: string | null) {
  return timestamp(value) + (value?.match(/\.\d+/)?.[0] ?? '')
}
const precise = !!(initial.shipmentNo || initial.taskNo)
const position = useSupplyMemory('tasks:' + warehouse.id, () => !precise && data.value ? {
  page: data.value.page, size: size.value, ...applied,
} : undefined)

async function load(page: number, count = size.value, query = applied) {
  const result = await listFulfillmentTasks(warehouse.id, page, query.keyword, {
    ...initial, stage: query.stage, size: count,
  })
  const last = Math.max(1, Math.ceil(result.total / result.size))
  if (page > last) {
    await load(last, count, query)
    return
  }
  size.value = result.size
  data.value = result
  applied = query
}
function search(reset = false) {
  void run(async () => {
    const query = reset ? { keyword: '', stage: '' } : { keyword: keyword.value, stage: stage.value }
    await load(1, size.value, query)
    if (reset) keyword.value = stage.value = ''
  })
}
onMounted(async () => {
  if (!precise && position) {
    keyword.value = position.keyword
    stage.value = position.stage
    await run(() => load(position.page, position.size, { keyword: keyword.value, stage: stage.value }))
    return
  }
  await loadInitial()
})

async function loadInitial() {
  await run(() => load(1))
  if (precise && data.value?.items.length === 1) open(data.value.items[0])
}

function open(task: FulfillmentTask) {
  selected.value = task
  manualAcceptance.value = false
  draft.value = mayAccept.value && canRegister(task) ? acceptanceDraft(task) : undefined
  carrierName.value = trackingNo.value = ''
  uncertain.value = false
  if (draft.value || mayShip(task)) requestKey = newRequestKey()
  if (mayShip(task) && !carriers.value.length) void run(async () => {
    try {
      carriers.value = await listCarriers()
    } catch {
      throw new Error('承运商列表加载失败，可手动填写')
    }
  })
}

async function refresh(message = '') {
  if (precise) {
    emit('refresh', message)
    emit('close')
    return
  }
  selected.value = undefined
  const page = data.value?.page ?? 1
  data.value = undefined
  try {
    await load(page)
  } catch (cause) {
    emit('refresh')
    if (message) throw new Error(message + '。任务刷新失败，请刷新列表核对，勿重复提交。')
    throw cause
  }
  // 父页面刷新库存后统一提示，避免两个弹窗重复反馈。
  emit('refresh', message)
}
function closeDetail() {
  if (busy.value || uploading.value) return
  if (uncertain.value) void run(() => refresh())
  else if (precise) emit('close')
  else selected.value = undefined
}

function submit(task: FulfillmentTask) {
  if (locked.value || (!mayShip(task) && !(draft.value && mayAccept.value))) return
  void run(async () => {
    const acceptance = draft.value && checkRows(locator.value, () => acceptanceBody(task, draft.value!, requestKey))
    let message
    try {
      if (acceptance) {
        const saved = await acceptTask(warehouse.id, task.taskNo, acceptance)
        message = '已登记客户签收，登记单号 ' + saved.acceptanceNo
      } else {
        const shipment = await shipTask(warehouse.id, task, requestKey, carrierName.value, trackingNo.value)
        message = '已出库，配送批次 ' + shipment.shipmentNo
      }
    } catch (cause) {
      if (cause instanceof ApiError && [403, 404, 409].includes(cause.status)) {
        await refresh()
      } else if (!(cause instanceof ApiError) || cause.status >= 500) {
        // 响应丢失时可能已提交。保留原参数和请求键，只允许原样重试或刷新核对。
        uncertain.value = true
        throw new Error((acceptance ? '签收登记' : '出库') + '结果未确认，请原样重试或返回列表核对配送批次。')
      }
      throw cause
    }
    await refresh(message)
  })
}
</script>

<template>
  <EditorDialog v-if="precise && !selected" size="sm" title="本仓任务" @close="!busy && emit('close')">
    <p v-if="busy" role="status">正在查询 {{ initial.taskNo || initial.shipmentNo }}…</p>
    <p v-else-if="data">未找到 {{ initial.taskNo || initial.shipmentNo }} 对应的本仓任务，请刷新或核对原订单。</p>
    <p v-else>任务查询失败，请重试。</p>
    <template #footer>
      <button class="btn" :disabled="busy" @click="emit('close')">关闭</button>
      <button class="btn btn-primary" :disabled="busy" @click="loadInitial">重新查询</button>
    </template>
  </EditorDialog>
  <EditorDialog v-else-if="!selected" size="xl" eyebrow="WAREHOUSE · ORDER SHIPMENT" :title="warehouse.name + ' · 订单出库与签收'"
    description="仅显示本仓任务。本仓商品和赠品备齐即可出库，无需等待其他仓。" @close="!busy && emit('close')">
    <form class="toolbar" @submit.prevent="search()">
      <label class="field">
        <input v-model.trim="keyword" type="search" aria-label="订单号、任务号、配送批次或运单号" maxlength="128" placeholder="订单 / 任务 / 配送批次 / 运单号" />
      </label>
      <label class="field">
        <select v-model="stage" aria-label="任务阶段">
          <option value="">全部阶段</option>
          <option v-for="(name, key) in stages" :key="key" :value="key">{{ name }}</option>
          <option value="PENDING_ACCEPTANCE">待登记签收</option>
        </select>
      </label>
      <button class="btn btn-primary" :disabled="busy">查询</button>
      <button class="btn" type="button" :disabled="busy" @click="search(true)">重置</button>
      <span class="spacer" />
      <button class="btn" type="button" :disabled="busy" @click="run(() => load(data?.page ?? 1))">刷新</button>
    </form>
    <p v-if="data && !busy && (keyword !== applied.keyword || stage !== applied.stage)" class="muted">
      列表仍沿用上次成功查询的条件。
    </p>
    <div v-if="data" class="table-wrap">
      <table class="data-table">
        <thead><tr>
          <th>序号</th><th>订单号 / 任务号</th><th>本仓商品</th><th>需求 / 预占（件）</th><th>缺货 / 实发（件）</th>
          <th>本仓进度</th><th>配送批次 / 物流</th><th class="op-cell">操作</th>
        </tr></thead>
        <tbody>
          <tr v-for="(task, i) in data.items" :key="task.taskNo">
            <td class="idx">{{ (data.page - 1) * data.size + i + 1 }}</td>
            <td><b><CopyNumber :value="task.orderNo" /></b><span class="cell-sub"><CopyNumber :value="task.taskNo" /></span></td>
            <td class="wrap-cell">
              {{ task.lines[0]?.productName || task.lines[0]?.skuCode }}
              <span class="cell-sub">共 {{ task.lines.length }} 行</span>
            </td>
            <td>{{ task.lines.reduce((n, l) => n + l.quantity, 0) }} / {{ task.lines.reduce((n, l) => n + l.reservedQty, 0) }}</td>
            <td>{{ task.lines.reduce((n, l) => n + l.shortageQty, 0) }} / {{ task.lines.reduce((n, l) => n + l.shippedQty, 0) }}</td>
            <td class="wrap-cell">
              <span :class="['chip', { WAITING_STOCK: 'chip-warn', READY_TO_SHIP: 'chip-brand', SHIPPED: 'chip-success' }[task.stage]]">
                {{ stages[task.stage] }}
              </span>
              <span v-if="task.blockedReason" class="cell-sub">{{ task.blockedReason }}</span>
              <span v-if="task.acceptanceNo" class="cell-sub">已登记签收 · {{ task.acceptanceNo }}</span>
              <span v-else-if="task.acceptanceBlockedReason" class="cell-sub">{{ task.acceptanceBlockedReason }}</span>
            </td>
            <td class="wrap-cell">
              <CopyNumber :value="task.shipmentNo" />
              <span v-if="task.trackingNo" class="cell-sub">{{ task.carrierName }} · <CopyNumber :value="task.trackingNo" /></span>
              <span v-if="task.shippedAt" class="cell-sub">{{ stockTime(task.shippedAt) }}</span>
            </td>
            <td class="op-cell">
              <button :class="mayShip(task) || (mayAccept && canRegister(task)) ? 'btn btn-sm btn-primary' : 'op-btn'"
                :disabled="locked" @click="open(task)">{{ taskAction(task, warehouse.actions) }}</button>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-if="!data.items.length" class="empty-state">暂无符合条件的本仓任务。</p>
    </div>
    <p v-else-if="busy" class="empty-state" role="status">正在加载出库任务…</p>
    <Pager supply v-if="data" v-bind="data" selectable :busy="busy"
      @change="page => run(() => load(page))" @resize="count => run(() => load(1, count))" />
  </EditorDialog>
  <EditorDialog v-if="selected && !orderNo" :size="draft || selected.acceptanceNo ? 'xl' : 'lg'" :title="warehouse.name + ' · ' + selected.orderNo"
    :description="'任务号 ' + selected.taskNo + ' · ' + stages[selected.stage] + ' · 数量单位为件'" @close="closeDetail">
    <div v-if="draft" class="button-row">
      <button class="btn btn-sm btn-soft" type="button" :disabled="locked || uncertain || filled"
        @click="acceptAll(selected, draft)">全部签收（含赠品）</button>
      <button v-if="!manualAcceptance" class="btn btn-sm" type="button" :disabled="locked || uncertain"
        @click="manualAcceptance = true">有拒收，逐行登记</button>
      <span class="muted">全部签收会填入所有页的实发件数，核对后再提交。</span>
    </div>
    <SupplyPages ref="locator" :busy="locked" :rows="selected.lines" v-slot="{ part, offset }">
      <div class="table-wrap">
        <table class="data-table line-table">
          <thead><tr>
            <th>序号</th><th>商品 / SKU</th><th>订单行</th><th>需求</th><th>预占</th><th>缺货</th><th>实发</th><th>加急备货单号</th>
            <th v-if="draft || selected.acceptanceNo">客户实签</th>
            <th v-if="manualAcceptance || selected.acceptanceNo">客户拒收</th>
          </tr></thead>
          <tbody>
            <tr v-for="(line, index) in part" :key="line.itemKind + ':' + line.lineId">
              <td class="idx">{{ offset + index + 1 }}</td>
              <td class="wrap-cell">{{ line.productName }}<span class="cell-sub">{{ line.skuCode }}</span></td>
              <td>{{ line.itemKind === 'GIFT' ? '赠品' : '实购' }}<span class="cell-sub">{{ line.lineId }}</span></td>
              <td>{{ line.quantity }}</td><td>{{ line.reservedQty }}</td>
              <td><b :class="{ shortage: line.shortageQty }">{{ line.shortageQty }}</b></td>
              <td>{{ line.shippedQty }}</td><td>{{ line.urgentPlanNo || '—' }}</td>
              <template v-if="draft && manualAcceptance">
                <td v-for="field in (['acceptedQty', 'rejectedQty'] as const)" :key="field">
                  <label class="field">
                    <input v-model.number="draft.quantities[offset + index][field]" type="number" form="customer-acceptance" required
                      min="0" :max="line.shippedQty" step="1" :disabled="locked || uncertain"
                      :aria-label="'第 ' + (offset + index + 1) + ' 行' + (field === 'acceptedQty' ? '实签件数' : '拒收件数')" />
                  </label>
                </td>
              </template>
              <td v-else-if="draft">{{ draft.quantities[offset + index].acceptedQty === '' ? '待确认' : draft.quantities[offset + index].acceptedQty }}</td>
              <template v-else-if="selected.acceptanceNo">
                <td>{{ line.acceptedQty ?? '—' }}</td><td>{{ line.rejectedQty ?? '—' }}</td>
              </template>
            </tr>
          </tbody>
        </table>
      </div>
    </SupplyPages>
    <p v-if="draft" class="inline-note">
      共 {{ selected.lines.length }} 行 · 全部页实签 {{ draft.quantities.reduce((n, r) => n + Number(r.acceptedQty), 0) }} 件，
      拒收 {{ draft.quantities.reduce((n, r) => n + Number(r.rejectedQty), 0) }} 件。提交时核对整批明细。
    </p>
    <p v-if="selected.blockedReason" class="inline-note">{{ selected.blockedReason }}</p>
    <dl v-if="selected.shipmentNo" class="facts">
      <dt>配送批次</dt><dd><CopyNumber :value="selected.shipmentNo" /></dd>
      <dt>出库时间</dt><dd>{{ preciseTime(selected.shippedAt) }}</dd>
      <dt>物流信息</dt><dd>{{ selected.carrierName }} · <CopyNumber :value="selected.trackingNo" /></dd>
      <template v-if="selected.acceptanceNo">
        <dt>签收登记单号</dt><dd><CopyNumber :value="selected.acceptanceNo" /></dd>
        <dt>签收时间</dt><dd>{{ preciseTime(selected.acceptedAt) }}</dd>
        <template v-if="mayAccept && selected.proofKeys?.length">
          <dt>签收凭证</dt><dd><EvidencePhotos :model-value="selected.proofKeys" readonly /></dd>
        </template>
      </template>
    </dl>
    <p v-if="!selected.acceptanceNo && selected.acceptanceBlockedReason" class="inline-note">{{ selected.acceptanceBlockedReason }}</p>
    <TrackingButton v-if="selected.shipmentNo && selected.trackingNo" kind="CUSTOMER"
      :no="selected.shipmentNo" :carrier="selected.carrierName" :tracking-no="selected.trackingNo" />
    <form v-if="draft" id="customer-acceptance" @submit.prevent="submit(selected)">
      <p class="inline-note">
        请对照客户签收单或有效物流回单核对。逐行登记时，没有的数量填 0。每行实签和拒收合计须等于实发，短少未核清时请暂缓登记。每个配送批次只能确认一次。
      </p>
      <div class="form-grid">
        <label class="field">
          <span>实际签收时间（北京时间）*</span>
          <input v-model="draft.localTime" type="datetime-local" required step="0.001" :disabled="locked || uncertain" />
        </label>
        <fieldset :disabled="busy || uncertain">
          <legend>客户签收单或有效物流回单 *</legend>
          <EvidencePhotos v-model="draft.proofKeys" required :readonly="uncertain" @busy="uploading = $event" />
        </fieldset>
      </div>
    </form>
    <form v-if="mayShip(selected)" id="customer-shipment" @submit.prevent="submit(selected)">
      <p class="inline-note">请核对实际发货。确认后，本仓任务下的全部商品和赠品按预占件数一次出库。</p>
      <div class="form-grid">
        <label class="field">
          <span>承运商 *</span>
          <input v-model.trim="carrierName" required maxlength="100" list="task-carriers"
            placeholder="选择或输入承运商" :disabled="busy || uncertain" />
          <datalist id="task-carriers"><option v-for="name in carriers" :key="name" :value="name" /></datalist>
        </label>
        <label class="field">
          <span>运单号 *</span>
          <input v-model.trim="trackingNo" required maxlength="64" placeholder="填写本批运单号" :disabled="busy || uncertain" />
        </label>
      </div>
    </form>
    <template #footer>
      <button class="btn" :disabled="busy || uploading" @click="closeDetail">{{ precise ? '关闭' : '返回列表' }}</button>
      <button v-if="selected.orderNo && hasGlobalPermission('orders')" class="btn" :disabled="locked"
        @click="orderNo = selected.orderNo">查看关联订单</button>
      <button v-if="draft && mayAccept" class="btn btn-primary" form="customer-acceptance"
        :disabled="locked || (!manualAcceptance && !filled)">{{ uncertain ? '原样重试' : '确认登记签收' }}</button>
      <button v-if="mayShip(selected)" class="btn btn-primary" form="customer-shipment"
        :disabled="locked">{{ uncertain ? '原样重试' : '确认出库' }}</button>
    </template>
  </EditorDialog>
  <StockOrder v-if="orderNo" :order-no="orderNo" @close="orderNo = ''" />
</template>

<style scoped>
.toolbar { border-radius: 10px; margin-bottom: 14px; }
.toolbar .field:first-child { flex: 1 1 220px; }
.data-table .wrap-cell { overflow-wrap: anywhere; min-width: 125px; max-width: 170px; }
.line-table { min-width: 710px; }
.line-table input { width: 106px; }
.form-grid { align-items: start; }
.field :deep(.field-feedback) { color: var(--danger); }
fieldset { min-width: 0; padding-bottom: 18px; border: 1px solid var(--line); border-radius: 9px; }
@media (max-width: 780px) { .form-grid { grid-template-columns: 1fr; } }
.shortage { color: var(--danger); }
</style>
