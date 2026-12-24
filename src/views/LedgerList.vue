<script setup lang="ts">
import type { Ledger, LedgerPage, Payable, Receivable } from '../api/ledgers'
import Pager from '../components/Pager.vue'
import { hasGlobalPermission as can } from '../router'

defineProps<{
  kind: Ledger
  table?: LedgerPage<Payable | Receivable>
  busy: boolean
  error: string
  exporting: boolean
}>()
const emit = defineEmits<{ retry: []; page: [value: number]; download: [] }>()
</script>

<template>
  <section class="panel ledger-panel" :aria-busy="busy">
    <slot name="tabs" />
    <div class="panel-heading">
      <div><span class="eyebrow">DATA LIST</span><h2>{{ kind === 'receivables' ? '订单账款' : '供应商账款' }}清单</h2></div>
      <div class="right">
        <span class="count-badge">共 {{ table?.total ?? '—' }} 条</span>
        <button v-if="can(kind + '.export')" class="btn btn-sm" type="button" :disabled="busy || exporting || !table" @click="emit('download')">导出列表</button>
      </div>
    </div>
    <p v-if="busy" class="empty-state" role="status">正在加载账款…</p>
    <p v-else-if="error" class="empty-state error" role="alert">
      <button type="button" class="btn btn-sm" @click="emit('retry')">重试</button>
    </p>
    <template v-else-if="table">
      <p v-if="table.items.length" class="scroll-hint">左右滚动查看全部列</p>
      <div class="table-wrap" tabindex="0" role="region" :aria-label="kind === 'receivables' ? '订单账款清单' : '供应商账款清单'"><table class="data-table" :class="kind"><slot /></table></div>
      <Pager numbered :busy="busy" :page="table.page" :size="table.size" :total="table.total" @change="emit('page', $event)" />
    </template>
  </section>
</template>

<style scoped>
.data-table :deep(td .empty-state) { position: sticky; left: 0; width: fit-content; }
.data-table :deep(td small) { display: block; margin-top: 4px; font-size: 10.5px; color: var(--text-3); }
.ledger-panel { container-type: inline-size; }
.scroll-hint { display: none; font-size: 12px; color: var(--text-2); margin: 0 16px 8px; }
@container (width < 950px) {
  .scroll-hint { display: block; }
}
.data-table :deep(.op-group) { flex-wrap: wrap; gap: 3px; }
.data-table.receivables :deep(.op-cell) { width: 228px; min-width: 228px; }
.data-table.payables { --pin-right: 280px; }
.data-table.payables :deep(.op-cell) { width: var(--pin-right); min-width: var(--pin-right); }
.data-table :deep(.confirmed-at) { width: 172px; }
@media (max-width: 800px) {
  .data-table :deep(.state-cell) { position: static; box-shadow: none; }
}
</style>
