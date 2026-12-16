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
      {{ error }} <button type="button" class="btn btn-sm" @click="emit('retry')">重试</button>
    </p>
    <template v-else-if="table?.items.length">
      <div class="table-wrap"><table class="data-table"><slot /></table></div>
      <Pager :page="table.page" :size="table.size" :total="table.total" @change="emit('page', $event)" />
    </template>
    <p v-else class="empty-state">暂无符合条件的账款</p>
  </section>
</template>

<style scoped>
.data-table :deep(td small) { display: block; margin-top: 4px; max-width: 220px; white-space: normal; overflow-wrap: anywhere; color: var(--text-3); }
.data-table :deep(.op-cell) { width: 1%; }
.data-table :deep(.link-btn + .link-btn) { margin-left: 8px; }
.data-table :deep(.wrap-cell) { min-width: 120px; max-width: 220px; overflow-wrap: anywhere; white-space: normal; }
</style>
