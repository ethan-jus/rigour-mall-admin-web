<script setup lang="ts">
import { computed, ref } from 'vue'
import { formatCatalogTime } from '../api/catalogTime'
import { formatOrderAmount as money, formatOrderDiscount, statusText, type OrderLabels } from '../api/orderDisplay'
import type { OrderDetail, OrderPriceAdjustment } from '../api/orders'
import { staff } from '../router'
import { rateKey, salesChange, salesChoices, salesRateText } from './orderSales'

const props = defineProps<{
  labels: OrderLabels
  detail: OrderDetail
  editing: boolean
  writable: boolean
  pending: boolean
}>()
const emit = defineEmits<{ save: [body: OrderPriceAdjustment]; configure: [] }>()
const discount = computed(() => props.detail.salesDiscount)
const choices = computed(() => salesChoices(props.detail))
const current = computed(() => discount.value?.currentRateBps)
const saved = computed(() => !!(discount.value?.savedRuleCode || discount.value?.canRestore))
const history = computed(() => discount.value?.history?.slice(0, 5) ?? [])
const matching = computed(() => choices.value.options.find(option =>
  discount.value?.savedRuleCode && option.ruleCode === discount.value.savedRuleCode && option.rateBps === current.value,
))
const selection = ref(matching.value ? rateKey(matching.value) : 'keep')
const reason = ref('')
const change = computed(() => salesChange(props.detail, selection.value, reason.value))
const enabled = computed(() => props.writable && !props.pending)
const canSubmit = computed(() => props.editing && enabled.value && !!change.value.body)

function rate(value?: number | null) {
  return formatOrderDiscount(value, props.labels.discountSource)
}

function save() {
  if (canSubmit.value && change.value.body) emit('save', change.value.body)
}

defineExpose({ canSubmit })
</script>

<template>
  <section class="sales-panel" aria-label="销售设置折扣">
    <h3>销售设置折扣</h3>
    <div class="sales-meta">
      <span>{{ statusText(labels.payMode, detail.order.settlementMode) }} · 订单原价 <b>{{ money(detail.amounts.goodsAmount) }}</b></span>
      <span>当前应付 <b>{{ money(detail.amounts.payableAmount) }}</b></span>
      <span v-if="choices.options.length">可选折扣 <b>{{ salesRateText(choices.options) }}</b></span>
    </div>
    <div class="sales-current">
      已保存设置
      <b v-if="saved">{{ rate(current) }} · {{ discount?.savedBy || '—' }}</b>
      <b v-else>未单独设置（当前订单 {{ rate(current) }}）</b>
      <small v-if="discount?.savedRuleCode">
        授权快照 {{ discount.savedRuleName || '—' }} · {{ discount.savedRuleCode }} · {{ formatCatalogTime(discount.savedAt) }}。规则变更或停用不会自动改写本单成交金额。
      </small>
    </div>
    <form v-if="editing" id="order-sales-form" class="sales-fields" @submit.prevent="save">
      <label>销售确认人<input :value="staff?.name ?? ''" maxlength="50" readonly /></label>
      <label>
        本单销售折扣
        <select v-model="selection" :disabled="!enabled">
          <option v-if="choices.canRestore" value="restore">恢复原订单折扣</option>
          <option v-if="!matching" value="keep">{{ saved ? '保留已保存的 ' + rate(current) : '保留当前订单折扣' }}</option>
          <option v-for="option in choices.options" :key="rateKey(option)" :value="rateKey(option)">
            {{ rate(option.rateBps) }} · {{ option.ruleName }}
          </option>
        </select>
      </label>
      <div class="sales-preview" aria-live="polite">
        <span>预计应付（保存后生效）</span><b>{{ money(change.payable) }}</b>
      </div>
      <label class="sales-reason">
        调整原因
        <input v-model="reason" maxlength="255" :disabled="!enabled" placeholder="填写业务说明（选填）" />
      </label>
    </form>
    <p v-if="editing && change.body && change.payable != null && detail.amounts.payableAmount != null && change.payable > detail.amounts.payableAmount" role="alert" class="sales-increase">本次调整将增加应付金额 {{ money(change.payable - detail.amounts.payableAmount) }}，请核对后保存。</p>
    <p class="sales-note">商品金额按原价 × 折扣 ÷ 10 计算。<template v-if="detail.amounts.freightAmount">原订单运费 {{ money(detail.amounts.freightAmount) }} 不参与折扣。</template>销售折扣替换原订单优惠，不叠加。规则按北京时间判断，保存时重新校验金额、收款、开票和售后状态。</p>
    <p v-if="choices.rules.length" class="sales-rule">
      当前授权规则
      <template v-for="(option, index) in choices.rules" :key="option.ruleId">
        {{ index ? '、' : '' }}{{ option.ruleName }} · {{ option.ruleCode }}（最低消费 {{ money(option.minOrderAmount) }}）
      </template>
    </p>
    <p v-else class="sales-block" role="status">{{ discount?.reason || '暂无可用于本单的销售折扣规则。' }}</p>
    <button v-if="!editing && writable" class="btn btn-soft" type="button" :disabled="pending" @click="emit('configure')">
      设置销售折扣
    </button>
    <details v-if="history.length" class="sales-history">
      <summary>折扣设置记录（最近{{ history.length }}次）</summary>
      <p v-for="(record, index) in history" :key="index">
        {{ formatCatalogTime(record.occurredAt) }} · {{ record.operator || '—' }} ·
        {{ statusText(labels.priceAction, record.action) }}
        {{ rate(record.beforeRateBps) }} / {{ money(record.beforePayableAmount) }} →
        {{ rate(record.afterRateBps) }} / {{ money(record.afterPayableAmount) }}
      </p>
    </details>
  </section>
</template>

<style scoped>
.sales-panel { min-width: 0; border: 1px solid var(--brand); border-radius: 12px; padding: 14px 16px; background: var(--brand-soft); font-size: 14px; overflow-wrap: anywhere; }
.sales-panel h3 { color: var(--brand-ink); margin: 0 0 11px; font-size: 16px; }
.sales-meta { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 13px; color: var(--text-3); line-height: 1.8; }
.sales-meta b { margin-left: 4px; color: var(--text-1); }
.sales-current, .sales-preview, .sales-rule, .sales-block { padding: 11px 13px; border-radius: 8px; background: var(--surface); line-height: 1.8; }
.sales-current { margin: 12px 0; }
.sales-current small { display: block; font-size: 12px; color: var(--text-3); }
.sales-fields { display: grid; grid-template-columns: 1fr 1fr 1.2fr; gap: 14px; }
.sales-fields label { display: grid; min-width: 0; gap: 7px; color: var(--text-2); font-size: 13px; }
.sales-fields input, .sales-fields select { min-width: 0; width: 100%; box-sizing: border-box; padding: 10px 12px; border: 1px solid var(--line-strong); border-radius: 8px; font-size: 14px; background: var(--surface); color: var(--text-1); }
.sales-fields input:disabled, .sales-fields select:disabled { opacity: .65; }
.sales-reason { grid-column: 1 / -1; }
.sales-preview { line-height: normal; font-size: 13px; color: var(--text-2); }
.sales-preview b { display: block; margin-top: 7px; color: var(--danger); font-size: 22px; font-variant-numeric: tabular-nums; }
.sales-increase { color: var(--danger); margin-top: 10px; }
.sales-note { margin: 14px 0; font-size: 13px; line-height: 1.9; color: var(--text-2); }
.sales-rule, .sales-block { margin: 0; font-size: 13px; color: var(--success); }
.sales-block { border: 1px solid var(--warn); color: var(--warn); }
.sales-panel .btn, .sales-history { margin-top: 14px; }
.sales-history { border-top: 1px solid var(--line); padding-top: 10px; }
.sales-history summary { cursor: pointer; font-size: 13px; color: var(--text-2); }
.sales-history p { font-size: 12px; line-height: 1.8; color: var(--text-3); }
@media (max-width: 850px) {
  .sales-fields { grid-template-columns: 1fr 1fr; }
  .sales-preview { grid-column: 1 / -1; }
}
@media (max-width: 520px) {
  .sales-fields { grid-template-columns: 1fr; }
}
</style>
