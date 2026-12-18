<script setup lang="ts">
import type { Invoice } from '../api/invoices'
import { hasGlobalPermission as can } from '../router'

const props = defineProps<{ row: Invoice; openingOrder: string }>()
function canRead(target: 'payables' | 'orders') {
  return can(props.row.status === 'ISSUED' ? 'invoiceDone' : 'invoicePending') && can(target)
}
const emit = defineEmits<{
  order: [no: string, trigger: HTMLElement]
  payable: [no: string, trigger: HTMLElement]
}>()
</script>

<template>
  <div v-if="row.payableNo" class="related">
    <small>应付单号</small>
    <button v-if="canRead('payables')" :data-payable="row.payableNo" type="button" class="link-btn"
      @click="emit('payable', row.payableNo, $event.currentTarget as HTMLElement)">{{ row.payableNo }}</button>
    <span v-else>{{ row.payableNo }}</span>
  </div>
  <div v-else-if="row.orderNos?.length" class="related">
    <template v-for="no in row.orderNos" :key="no">
      <button v-if="canRead('orders')" class="link-btn" type="button" :aria-disabled="openingOrder === no"
        :aria-busy="openingOrder === no" @click="emit('order', no, $event.currentTarget as HTMLElement)">
        {{ no }}<span v-if="openingOrder === no" role="status"> · 正在打开…</span>
      </button>
      <span v-else>{{ no }}</span>
    </template>
  </div>
  <span v-else>-</span>
</template>

<style scoped>
.related { display: grid; gap: 5px; justify-items: start; }
.link-btn { max-width: 100%; text-align: left; overflow-wrap: anywhere; }
.link-btn[aria-busy="true"] { cursor: wait; }
small { font-size: 12px; color: var(--text-3); }
</style>
