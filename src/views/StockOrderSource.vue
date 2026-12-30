<script setup lang="ts">
import { computed } from 'vue'
import type { Plan, PlanItem } from '../api/stockPlans'
import { orderSource, shortageLabel } from './stockPlan'

const { plan, item, expanded, openable, disabled } = defineProps<{
  plan: Plan
  item?: PlanItem
  expanded?: boolean
  openable?: boolean
  disabled?: boolean
}>()
defineEmits<{ open: [] }>()
const kind = computed(() => plan.sourceItemKind === 'GIFT' ? '赠品' : plan.sourceItemKind === 'SALE' ? '实购商品' : '来源类型待核实')
const tone = computed(() => plan.sourceCancelled || plan.sourceShortageQty == null ? 'muted'
  : plan.sourceShortageQty === 0 ? 'success' : 'danger')
</script>

<template>
  <div v-if="plan.sourceOrderNo" class="source" :class="{ expanded }">
    <div>
      <span class="chip" :class="'chip-' + tone" :title="orderSource(plan)">订单加急 · {{ kind }}</span>
      <span class="order">原单
        <button v-if="openable" type="button" class="link-btn" :disabled="disabled" @click="$emit('open')">
          {{ plan.sourceOrderNo }} ↗
        </button>
        <b v-else>{{ plan.sourceOrderNo }}</b>
      </span>
    </div>
    <div v-if="expanded">
      <strong>{{ item?.productName || plan.productName }}</strong>
      {{ item?.specSummary }} · {{ item?.receivingWarehouseName || plan.receivingWarehouseName || '收货仓待核实' }}
    </div>
    <div>{{ expanded ? '订单放行时本仓现货不足，原申请' : '缺货申请' }} {{ plan.requestedQty ?? '—' }} 件</div>
    <strong :class="tone">{{ shortageLabel(plan) }}{{ expanded && tone === 'success' ? ' · 当前缺口 0 件' : '' }}</strong>
    <template v-if="expanded && plan.status === 'APPROVED'">
      <span>采购待验 <b>{{ plan.pendingQty ?? '—' }} 件</b></span>
      <span>可继续采购发货 <b>{{ plan.remainingQty ?? '—' }} 件</b></span>
    </template>
  </div>
</template>

<style scoped>
.source { display: grid; gap: 3px; margin-top: 5px; font-size: 11.5px; color: var(--text-2); }
.chip { cursor: help; }
.order { display: block; margin-top: 4px; }
.order button { font-weight: 700; }
.source:not(.expanded) .order { display: grid; justify-items: start; gap: 2px; }
.source:not(.expanded) .order :is(button, b) { white-space: nowrap; font-variant-numeric: tabular-nums; }
.expanded { display: flex; align-items: center; flex-wrap: wrap; gap: 9px 18px; margin: 0 0 12px;
  padding: 13px 16px; border: 1px solid var(--line-strong); background: var(--surface-2); border-radius: 11px; font-size: 12px; }
.expanded .order { display: inline; margin-left: 10px; }
.expanded .order button { font-size: 13px; }
.success { color: var(--success); }
.danger { color: var(--danger); }
</style>
