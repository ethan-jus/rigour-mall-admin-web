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
  error: string
  notice: string
}>()
const emit = defineEmits<{ search: [filters: LedgerFilters]; download: [] }>()
const incoming = props.kind === 'receivables'
const draft = ref<LedgerFilters>({})
watch(() => props.applied, value => { draft.value = { ...value } })
const cards = computed(() => {
  const s = props.summary
  return [
    { name: incoming ? '应收总额' : '应付总额', value: money(s?.totalAmount), color: 'violet', icon: '¥', foot: incoming ? '全部应收' : '全部采购应付' },
    { name: incoming ? '已收款' : '已付款', value: money(s?.paidAmount), color: 'green', icon: '✓', foot: incoming ? '已确认到账' : '已确认付款' },
    { name: incoming ? '未收款（账期）' : '待付款', value: money(s?.unpaidAmount), color: 'orange', icon: '○', foot: incoming ? '账期订单全额确认' : '按账期排期' },
    incoming ? { name: '逾期订单', value: s?.overdueCount, color: 'red', icon: '⚠', unit: '单', foot: '建议催缴' }
      : { name: '待开票', value: s?.pendingInvoiceCount, color: 'cyan', icon: '◈', unit: '单', foot: '进项发票' },
  ]
})
</script>

<template>
  <PageTitle :eyebrow="incoming ? 'MODULE 14 · RECEIVABLES' : 'MODULE 15 · PAYABLES'" />
  <div class="stat-grid">
    <article v-for="card in cards" :key="card.color" :class="['stat-card', 'tone-' + card.color]">
      <div class="stat-head">
        <span class="stat-label">{{ card.name }}</span><span class="stat-icon" aria-hidden="true">{{ card.icon }}</span>
      </div>
      <div class="stat-value">{{ card.value ?? '—' }}<small v-if="card.unit" class="unit">{{ card.unit }}</small></div>
      <div class="stat-foot">{{ card.foot }}</div>
    </article>
  </div>
  <section v-if="can(kind + '.export') || can(incoming ? 'receivables.batchConfirm' : 'payables.confirm')" class="panel ledger-toolbar">
    <span class="eyebrow">OPERATIONS · 操作区</span>
    <button v-if="can(kind + '.export')" class="btn" type="button" :disabled="busy || exporting || !summary" @click="emit('download')">
      {{ exporting ? '导出中…' : incoming ? '⇩ 导出账款台账' : '⇩ 导出付款台账' }}
    </button>
    <slot />
  </section>
  <p v-if="error" role="alert">{{ error }}</p>
  <p v-if="notice" role="status">{{ notice }}</p>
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
.stat-value { overflow-wrap: anywhere; }
[role=alert] { color: var(--danger); }
[role=status] { color: var(--success); }
</style>
