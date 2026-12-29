<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { loadTrace, states, trackingPath, type Progress, type Trace, type TrackingSource } from '../api/tracking'
import { stockTime } from '../api/inventory'
import EditorDialog from './EditorDialog.vue'
import CopyNumber from './CopyNumber.vue'

const props = defineProps<TrackingSource & {
  trackingNo?: string | null
  carrier?: string | null
  progress?: Progress[]
  fromName?: string | null
  toName?: string | null
  address?: string | null
  canTrack: boolean
  signedQty?: number
  unverified?: boolean
}>()
defineEmits<{ close: [] }>()
const path = computed(() => trackingPath(props))
const busy = ref(false)
const error = ref('')
const trace = ref<Trace>()
const expanded = ref(false)
const tail = ref('')
let current: AbortController | undefined
const labels = { CUSTOMER: '配送批次', TRANSFER: '调拨单', PURCHASE: '采购发货单', RETURN_SHIP: '退货单', EXCHANGE_SHIP: '换货单' }
const steps = computed(() => {
  const data = trace.value
  const rows = [...(props.progress || [])]
  if (props.kind !== 'CUSTOMER') return rows
  if (!rows.length && data?.shippedAt) rows.push({ label: '仓库已发货', time: data.shippedAt })
  if (data?.needsCheck || (!data?.acceptedAt && props.unverified)) {
    rows.push({ label: '签收待核实', time: data?.acceptedAt })
  } else if (data?.acceptedAt || props.signedQty) {
    const label = props.signedQty ? '本商品实签 ' + props.signedQty + ' 件' : '客户已收货'
    rows.push({ label, time: data?.acceptedAt })
  }
  if (data?.completedAt) rows.push({ label: '整单已完成', time: data.completedAt })
  return rows
})
const nodes = computed(() => trace.value?.nodes || [])
const days = computed(() => {
  const grouped = new Map<string, { time: string; context: string }[]>()
  for (const node of expanded.value ? nodes.value : nodes.value.slice(0, 5)) {
    const [day, time] = stockTime(node.time).split(' ')
    if (!grouped.has(day)) grouped.set(day, [])
    grouped.get(day)!.push({ time, context: node.context })
  }
  return grouped
})
const needsPhone = computed(() => trace.value?.canCorrectPhone)
const refreshable = computed(() => trace.value && !['CLOSED', 'UNAVAILABLE'].includes(trace.value.subscription))
const trackable = computed(() => props.canTrack && !!props.trackingNo)
function displayTime(value: string) {
  return value.length === 10 ? value : stockTime(value)
}

watch([path, () => props.trackingNo, trackable], () => {
  current?.abort()
  busy.value = false
  expanded.value = false
  tail.value = ''
  error.value = ''
  trace.value = undefined
  if (trackable.value && typeof window !== 'undefined') void show()
}, { immediate: true })
onBeforeUnmount(() => current?.abort())

async function show(refresh = false) {
  if (busy.value) return
  const controller = new AbortController()
  current = controller
  busy.value = true
  error.value = ''
  try {
    const data = await loadTrace(path.value, refresh, controller.signal, needsPhone.value ? tail.value : undefined)
    if (!controller.signal.aborted) {
      trace.value = data
      tail.value = ''
    }
  } catch (e) {
    if (!controller.signal.aborted) error.value = e instanceof Error ? e.message : '物流查询失败，请重试'
  } finally {
    if (current === controller) busy.value = false
  }
}
</script>

<template>
  <EditorDialog class="logistics" title="物流详情" size="lg" @close="$emit('close')">
    <section class="waybill">
      <div class="line">
        <strong>{{ carrier || '承运商未登记' }} · <CopyNumber :value="trackingNo" /></strong>
        <span v-if="trace?.state" class="badge" :class="{ signed: trace.state === 'SIGNED' }">
          {{ states[trace.state] || '状态待核实' }}
        </span>
      </div>
      <div class="facts-row">
        <span>{{ labels[kind] }}　<CopyNumber :value="no" /></span>
        <span v-if="fromName">{{ kind === 'TRANSFER' ? '调出仓库' : '发货仓库' }}　{{ fromName }}</span>
        <span v-if="toName">收货仓库　{{ toName }}</span>
        <span v-if="address">收货地址　{{ address }}</span>
      </div>
      <div v-if="trace?.signedAt" class="signed-time">快递签收时间　{{ stockTime(trace.signedAt) }}</div>
    </section>
    <section v-if="steps.length">
      <h3>业务进度</h3>
      <ol class="steps">
        <li v-for="(step, i) in steps" :key="i">
          <strong>{{ step.label }}</strong>
          <small v-if="step.time">{{ displayTime(step.time) }}</small>
        </li>
      </ol>
    </section>
    <section v-if="trackable">
      <div class="line">
        <h3>物流轨迹<span v-if="nodes.length">（{{ nodes.length }}）</span></h3>
        <small v-if="trace?.syncedAt">最后同步 {{ stockTime(trace.syncedAt) }}</small>
        <button v-if="refreshable || (!trace && error)" class="op-btn" type="button" :disabled="busy"
          @click="show(!!trace)">{{ trace ? '刷新物流' : '重新加载' }}</button>
      </div>
      <p v-if="busy" role="status">正在获取物流信息…</p>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-if="trace?.message" role="status">{{ trace.message }}</p>
      <p v-else-if="trace && !nodes.length">{{ trace.subscription === 'PENDING' ? '等待订阅' : '等待承运商回传' }}</p>
      <div v-if="needsPhone" class="line correction">
        <label>面单电话后四位 <input v-model="tail" inputmode="numeric" maxlength="4" autocomplete="off" :disabled="busy" /></label>
        <button type="button" class="btn btn-primary" :disabled="busy || !/^[0-9]{4}$/.test(tail)" @click="show(true)">重新查询</button>
      </div>
      <div v-for="[day, rows] in days" :key="day" class="day">
        <b>{{ day }}</b>
        <ol>
          <li v-for="(row, i) in rows" :key="i"><time>{{ row.time }}</time><span>{{ row.context }}</span></li>
        </ol>
      </div>
      <button v-if="nodes.length > 5" class="op-btn more" type="button" :aria-expanded="expanded" @click="expanded = !expanded">
        {{ expanded ? '收起早期轨迹' : '展开更早轨迹（' + (nodes.length - 5) + '）' }}
      </button>
    </section>
    <p v-else>{{ trackingNo ? '暂无可查询的配送批次' : '未登记运单号' }}</p>
  </EditorDialog>
</template>

<style scoped>
dialog.logistics.reference-dialog { width: 760px; text-align: left; white-space: normal; overflow-wrap: anywhere; font-size: 14px; line-height: 1.6; }
section + section { margin-top: 18px; border-top: 1px solid var(--line); padding-top: 15px; }
.line, .facts-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 18px; }
.line strong { font-size: 17px; }
.badge { margin-left: auto; padding: 3px 12px; border-radius: 20px; background: var(--brand-soft); color: var(--brand-ink); font-weight: 700; }
.signed { background: var(--success-soft); color: var(--success); }
.facts-row, .signed-time { margin-top: 8px; font-size: 13px; }
small, time, .facts-row { color: var(--text-2); }
small { display: block; font-size: 12px; }
h3 { margin: 0 auto 0 0; font-size: 15px; }
ol { margin: 12px 0 0; padding: 0; list-style: none; }
.steps { display: flex; flex-wrap: wrap; gap: 12px; }
.steps li { flex: 1 1 145px; padding-left: 12px; border-left: 3px solid var(--brand); }
.day { margin-top: 16px; font-size: 13px; }
.day ol { margin-left: 6px; }
.day li { position: relative; display: grid; grid-template-columns: 52px 1fr; padding: 0 0 14px 17px; border-left: 1px solid var(--line); }
.day li:last-child { padding-bottom: 0; border-color: transparent; }
.day li::before { position: absolute; content: ''; left: -5px; top: 6px; width: 9px; height: 9px; border-radius: 50%; background: var(--line-strong); }
.day:not(.day ~ .day) li:first-child::before { background: var(--brand); }
.day:not(.day ~ .day) li:first-child { color: var(--brand-ink); font-weight: 600; }
.more { display: block; margin: 14px auto 0; }
.correction input { width: 85px; padding: 6px; letter-spacing: 4px; }
[role="alert"] { color: var(--danger); }
</style>
