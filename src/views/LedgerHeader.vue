<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { choices, type DictMap } from '../api/dicts'
import { statusGroup, type Ledger, type LedgerFilters, type LedgerSummary } from '../api/ledgers'
import { formatOrderAmount as money } from '../api/orderDisplay'
import { hasGlobalPermission as can } from '../router'
import PageTitle from '../components/PageTitle.vue'

const props = defineProps<{
  kind: Ledger
  labels: DictMap
  summary?: LedgerSummary
  applied: LedgerFilters
  busy: boolean
  exporting: boolean
}>()
const emit = defineEmits<{ search: [filters: LedgerFilters]; download: [] }>()
const incoming = props.kind === 'receivables'
const draft = ref<LedgerFilters>({})
watch(() => props.applied, value => { draft.value = { ...value } })
const invoiceStates = computed(() => choices(props.labels, 'finance_invoice_status')
  .filter(item => item.code === 'PENDING' || item.code === 'ISSUED'))

function showPendingInvoices() {
  if (incoming || props.busy || !props.summary || !can('payables')) return
  // 卡片涵盖全部付款状态，沿用已查询的关键词和结算方式，不能带上尚未提交的表单。
  emit('search', { ...props.applied, status: undefined, invoiceStatus: 'PENDING' })
}

const cards = computed(() => {
  const s = props.summary
  return [
    { name: incoming ? '应收总额' : '应付总额', value: money(s?.totalAmount), color: 'violet', icon: '¥', foot: incoming ? '全部应收' : '全部采购应付' },
    { name: incoming ? '已收款' : '已付款', value: money(s?.paidAmount), color: 'green', icon: '✓', foot: incoming ? '已确认到账' : '已确认付款' },
    { name: incoming ? '未收款（账期）' : '待付款', value: money(s?.unpaidAmount), color: 'orange', icon: '○', foot: incoming ? '账期订单全额确认' : '按账期排期' },
    incoming ? { name: '逾期订单', value: s?.overdueCount, color: 'red', icon: '⚠', unit: '单', foot: '建议催缴' }
      : { name: '未收进项票', value: s?.pendingInvoiceCount, color: 'cyan', icon: '◈', unit: '单',
        foot: '查看应付单（含已关闭） ›', pending: true },
  ]
})
</script>

<template>
  <PageTitle :eyebrow="incoming ? 'MODULE 14 · RECEIVABLES' : 'MODULE 15 · PAYABLES'" />
  <div class="stat-grid">
    <component v-for="card in cards" :is="card.pending ? 'button' : 'article'" :key="card.color"
      :type="card.pending ? 'button' : undefined" :disabled="card.pending ? busy || !summary : undefined"
      :class="['stat-card', 'tone-' + card.color, { 'is-clickable': card.pending }]"
      @click="card.pending && showPendingInvoices()">
      <span class="stat-head">
        <span class="stat-label">{{ card.name }}</span><span class="stat-icon" aria-hidden="true">{{ card.icon }}</span>
      </span>
      <span class="stat-value">{{ card.value ?? '—' }}<small v-if="card.unit" class="unit">{{ card.unit }}</small></span>
      <span class="stat-foot">{{ card.foot }}</span>
    </component>
  </div>
  <section v-if="can(kind + '.export') || can(incoming ? 'receivables.batchConfirm' : 'payables.confirm')" class="panel ledger-toolbar">
    <span class="eyebrow">OPERATIONS · 操作区</span>
    <button v-if="can(kind + '.export')" class="btn" type="button" :disabled="busy || exporting || !summary" @click="emit('download')">
      {{ exporting ? '导出中…' : incoming ? '⇩ 导出账款台账' : '⇩ 导出付款台账' }}
    </button>
    <slot />
  </section>
  <section class="panel">
    <form class="filter-panel filter-row" @submit.prevent="emit('search', draft)">
      <label class="field">
        <span>{{ incoming ? '订单号 / 俱乐部' : '供应商 / 采购单号' }}</span>
        <input v-model.trim="draft.keyword" type="search" :placeholder="incoming ? '请输入订单号或俱乐部' : '请输入供应商或单号'" maxlength="100" />
      </label>
      <label v-if="incoming" class="field">
        <span>支付方式</span>
        <select v-model="draft.payMode">
          <option :value="undefined">全部方式</option>
          <option v-for="item in choices(labels, 'trade_order_pay_mode')" :key="item.code" :value="item.code">{{ item.label }}</option>
        </select>
      </label>
      <label class="field">
        <span>{{ incoming ? '收款状态' : '付款状态' }}</span>
        <select v-model="draft.status">
          <option :value="undefined">全部状态</option>
          <option v-for="item in choices(labels, statusGroup[kind])" :key="item.code" :value="item.code">{{ item.label }}</option>
        </select>
      </label>
      <label v-if="!incoming" class="field">
        <span>结算方式</span>
        <select v-model="draft.settlementMode">
          <option :value="undefined">全部方式</option>
          <option v-for="item in choices(labels, 'settlement_mode')" :key="item.code" :value="item.code">{{ item.label }}</option>
        </select>
      </label>
      <label v-if="!incoming" class="field">
        <span>进项票状态</span>
        <select v-model="draft.invoiceStatus">
          <option :value="undefined">全部状态</option>
          <option v-for="item in invoiceStates" :key="item.code" :value="item.code">
            {{ item.label }}（{{ item.code === 'PENDING' ? '未收进项票' : '已收进项票' }}）
          </option>
        </select>
      </label>
      <div class="filter-actions">
        <button class="btn btn-primary" type="submit" :disabled="busy">查询</button>
        <button class="btn" type="button" :disabled="busy" @click="emit('search', {})">重置</button>
      </div>
    </form>
  </section>
</template>

<style scoped>
.ledger-toolbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 12px 16px; background: var(--surface-2); }
.ledger-toolbar .eyebrow { margin-right: auto; color: var(--text-3); }
.stat-value { display: block; overflow-wrap: anywhere; color: var(--text-1); }
.is-clickable .stat-foot { color: var(--brand); }
</style>
