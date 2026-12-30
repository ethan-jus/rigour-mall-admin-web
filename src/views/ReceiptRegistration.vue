<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { FulfillmentTask } from '../api/inventory'
import type { RowLocator } from '../api/rowError'
import BusinessDate from '../components/BusinessDate.vue'
import CopyNumber from '../components/CopyNumber.vue'
import EditorDialog from '../components/EditorDialog.vue'
import EvidencePhotos from '../components/EvidencePhotos.vue'
import SupplyPages from '../components/SupplyPages.vue'
import TrackingButton from '../components/TrackingButton.vue'
import { hasGlobalPermission } from '../router'
import { acceptAll, acceptanceDraft, acceptanceStep, acceptanceTimeError } from './customerAcceptance'
import { timestamp, today } from './stockPlan'

const { task, warehouse, locked, uncertain, precise, uploading } = defineProps<{
  task: FulfillmentTask
  warehouse: string
  locked: boolean
  uncertain: boolean
  precise: boolean
  uploading: boolean
}>()
const emit = defineEmits<{
  close: []
  order: []
  busy: [boolean]
  submit: [FulfillmentTask, ReturnType<typeof acceptanceDraft>, RowLocator?]
}>()
const form = ref<HTMLFormElement>()
const locator = ref<RowLocator>()
const mode = ref<'all' | 'manual'>()
const draft = ref(acceptanceDraft(task))
// 全签只切换当前批次的数量，逐行草稿、签收时间和凭证始终保留。
const manual = draft.value.quantities
const frozen = computed(() => locked || uncertain)
const validationNow = ref(Date.now())
const step = computed(() => acceptanceStep(task, draft.value, mode.value, validationNow.value))
const timeError = computed(() =>
  draft.value.localTime && acceptanceTimeError(task.shippedAt, draft.value.localTime, validationNow.value))
const shipped = computed(() => task.lines.reduce((total, row) => total + row.shippedQty, 0))
const rejected = computed(() => draft.value.quantities.reduce((total, row) => total + Number(row.rejectedQty), 0))

// 选择器最晚可选今天。到达所选时刻时同步更新行内和底部提示，保留原输入。
watch(() => draft.value.localTime, (value, _, onCleanup) => {
  validationNow.value = Date.now()
  const delay = Date.parse(value + '+08:00') - validationNow.value
  if (!(delay > 0) || delay > 86_400_000) return
  const timer = window.setTimeout(() => {
    validationNow.value = Date.now()
  }, delay + 1)
  onCleanup(() => window.clearTimeout(timer))
})

function choose(next: 'all' | 'manual') {
  if (frozen.value || mode.value === next) return
  if (next === 'all') {
    if (manual.some(row => row.acceptedQty !== '' || row.rejectedQty !== '') &&
        !window.confirm('已填写逐行数量。改为全部签收后，本批所有商品和赠品都将按实发数量签收。切回逐行登记可恢复原输入。确认切换？')) return
    const all = acceptanceDraft(task)
    acceptAll(task, all)
    draft.value.quantities = all.quantities
  } else {
    draft.value.quantities = manual
  }
  mode.value = next
}

async function locate() {
  const target = step.value
  if (!target || frozen.value) return
  let selector = '.choices button'
  if (target.index != null) {
    locator.value?.reveal(target.index)
    await nextTick()
    const row = draft.value.quantities[target.index]
    const field = row.acceptedQty !== '' && row.rejectedQty === '' ? 'rejectedQty' : 'acceptedQty'
    selector = '[data-quantity="' + target.index + '-' + field + '"]'
  } else if (target.field === 'time') {
    selector = '.business-date input'
  } else if (target.field === 'proof') {
    selector = 'input[type=file]'
  }
  const control = form.value?.querySelector<HTMLElement>(selector)
  control?.scrollIntoView({ block: 'center' })
  control?.focus()
}

function submit() {
  if (locked) return
  if (step.value) return locate()
  emit('submit', task, draft.value, locator.value)
}
</script>

<template>
  <EditorDialog size="lg" title="登记客户签收" :description="warehouse + ' · 订单 ' + task.orderNo + ' · 配送批次 ' + task.shipmentNo"
    @close="emit('close')">
    <form ref="form" id="customer-acceptance" @submit.prevent="submit">
      <div class="heading">
        <h3><b>1</b>确认签收结果 <i>*</i></h3>
        <span>本批实发 {{ shipped }} 件</span>
      </div>
      <div class="choices" role="group" aria-label="签收结果">
        <button type="button" :disabled="frozen" :aria-pressed="mode === 'all'"
          aria-label="全部签收（含赠品）" @click="choose('all')">
          全部签收（含赠品）<small>所有商品按本批实发件数签收</small>
        </button>
        <button type="button" :disabled="frozen" :aria-pressed="mode === 'manual'"
          aria-label="有拒收，逐行登记" @click="choose('manual')">
          有拒收，逐行登记<small>实签和拒收都要填，没有的填 0</small>
        </button>
      </div>
      <SupplyPages ref="locator" :rows="task.lines" :busy="locked" :disabled="task.lines.length <= 10" v-slot="{ part, offset }">
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>序号</th><th>商品 / SKU</th><th>类型</th><th>实发</th><th>实签</th><th>拒收</th></tr></thead>
            <tbody>
              <tr v-for="(line, index) in part" :key="line.itemKind + ':' + line.lineId">
                <td class="idx">{{ offset + index + 1 }}</td>
                <td class="product">{{ line.productName }}<span class="cell-sub">{{ line.skuCode }}</span></td>
                <td>{{ line.itemKind === 'GIFT' ? '赠品' : '实购' }}</td>
                <td>{{ line.shippedQty }}</td>
                <td v-for="field in (['acceptedQty', 'rejectedQty'] as const)" :key="field">
                  <label v-if="mode === 'manual'" class="field quantity">
                    <input v-model.number="draft.quantities[offset + index][field]" type="number" required
                      min="0" :max="line.shippedQty" step="1" :disabled="frozen" :data-quantity="(offset + index) + '-' + field"
                      :aria-label="'第 ' + (offset + index + 1) + ' 行' + (field === 'acceptedQty' ? '实签件数' : '拒收件数')" />
                  </label>
                  <template v-else-if="mode === 'all'">{{ draft.quantities[offset + index][field] }}</template>
                  <span v-else class="muted">待确认</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </SupplyPages>
      <p v-if="task.blockedReason || task.acceptanceBlockedReason" class="inline-note">
        {{ task.blockedReason || task.acceptanceBlockedReason }}
      </p>
      <h3><b>2</b>核对时间与凭证</h3>
      <div class="form-grid">
        <div class="field">
          <span>实际签收时间（北京时间） <i>*</i></span>
          <BusinessDate v-model="draft.localTime" type="datetime" required precise aria-label="实际签收时间（北京时间）"
            :min="timestamp(task.shippedAt).slice(0, 10)" :max="today()" :disabled="frozen" />
          <small v-if="timeError" class="time-error" role="alert">{{ timeError }}</small>
          <small>出库时间　{{ timestamp(task.shippedAt) }}{{ task.shippedAt?.match(/\.\d+/)?.[0] }}</small>
          <div v-if="task.shipmentNo && task.trackingNo">
            {{ task.carrierName }}　<CopyNumber :value="task.trackingNo" />
            <TrackingButton kind="CUSTOMER" :no="task.shipmentNo" :carrier="task.carrierName" :tracking-no="task.trackingNo" />
          </div>
        </div>
        <fieldset :disabled="locked">
          <legend>签收单或有效物流回单 <i>*</i></legend>
          <EvidencePhotos v-model="draft.proofKeys" inline-preview required :readonly="uncertain" @busy="emit('busy', $event)" />
        </fieldset>
      </div>
    </form>
    <template #footer>
      <div class="next" aria-live="polite">
        <strong v-if="uncertain">提交结果未确认，请原样重试或返回核对</strong>
        <strong v-else-if="uploading">正在上传凭证…</strong>
        <button v-else-if="step" type="button" :disabled="locked" @click="locate">{{ step.message }} →</button>
        <strong v-else class="ready">本批实签 {{ shipped - rejected }} 件 · 拒收 {{ rejected }} 件</strong>
        <small>每批只能登记一次，短少未核清请暂缓。</small>
      </div>
      <button class="btn" :disabled="locked" @click="emit('close')">{{ precise ? '关闭' : '返回列表' }}</button>
      <button v-if="task.orderNo && hasGlobalPermission('orders')" class="btn" :disabled="locked" @click="emit('order')">查看关联订单</button>
      <button class="btn btn-primary" form="customer-acceptance" :disabled="locked || !!step">
        {{ uncertain ? '原样重试' : '确认登记签收' }}
      </button>
    </template>
  </EditorDialog>
</template>

<style scoped>
form { display: grid; gap: 13px; color: var(--text-2); font-size: 12px; }
form > * { min-width: 0; }
.heading, h3 { display: flex; align-items: center; gap: 8px; }
.heading { justify-content: space-between; }
h3 { margin: 0; color: var(--text-1); font-size: 14px; }
h3 b { border-radius: 50%; background: var(--brand-soft); color: var(--brand-ink); text-align: center; width: 22px; line-height: 22px; }
i, .time-error { color: var(--danger); font-style: normal; }
.choices { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.choices button {
  position: relative; text-align: left; padding: 11px 12px 11px 40px; color: var(--text-1);
  background: var(--surface); border: 1px solid var(--line); border-radius: 10px; font-size: 13px; font-weight: 700;
}
.choices button::before {
  content: ''; box-sizing: border-box; position: absolute; left: 14px; top: 13px; width: 16px; height: 16px; border-radius: 50%;
  border: 1px solid var(--line-strong);
}
.choices button:hover, .choices [aria-pressed=true] { border-color: var(--brand); background: var(--brand-soft); }
.choices [aria-pressed=true]::before { border: 5px solid var(--brand); }
small { display: block; font-weight: 400; color: var(--text-2); font-size: 11px; }
.choices small { margin-top: 4px; }
.data-table { min-width: 0; }
.data-table td { padding-block: 8px; }
.product { white-space: normal; overflow-wrap: anywhere; min-width: 120px; }
.quantity { min-width: 72px; max-width: 104px; }
.form-grid { align-items: start; }
fieldset { min-width: 0; padding: 0; margin: 0; border: 0; }
legend { padding: 0; margin-bottom: 6px; }
.next { margin-right: auto; display: grid; gap: 4px; color: var(--warn); font-size: 12px; }
.next button { text-align: left; padding: 0; font-weight: 700; color: var(--brand-ink); background: none; border: 0; }
.next button:hover { text-decoration: underline; }
.ready { color: var(--success); }
@media (max-width: 720px) {
  .choices, .form-grid { grid-template-columns: 1fr; }
  .next { width: 100%; }
}
</style>
