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
  <section class="panel" :aria-busy="busy">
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
      <div class="table-wrap"><table class="data-table" :class="kind"><slot /></table></div>
      <Pager numbered :busy="busy" :page="table.page" :size="table.size" :total="table.total" @change="emit('page', $event)" />
    </template>
  </section>
</template>

<style scoped>
.data-table :deep(td .empty-state) { position: sticky; left: 0; width: fit-content; }
.data-table :deep(td small) { display: block; margin-top: 4px; max-width: 220px; white-space: normal; overflow-wrap: anywhere; color: var(--text-3); }
.data-table { --pin-right: 168px; }
.data-table.payables { --pin-right: 280px; }
.data-table :deep(.op-cell) { width: var(--pin-right); min-width: var(--pin-right); max-width: var(--pin-right); white-space: normal; }
@media (max-width: 800px) {
  .data-table :deep(.state-cell) { position: static; box-shadow: none; }
}
.data-table :deep(.link-btn + .link-btn) { margin-left: 8px; }
.data-table :deep(.wrap-cell) { min-width: 120px; max-width: 220px; overflow-wrap: anywhere; white-space: normal; }
</style>
