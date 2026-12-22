<script setup lang="ts">
import { computed } from 'vue'
import { invoiceOrderNo, invoiceOrderText, invoicePayableNo, type Invoice } from '../api/invoices'
import { hasGlobalPermission as can } from '../router'

const props = defineProps<{ row: Invoice; openingOrder: string; detail?: boolean }>()
const orderNo = computed(() => invoiceOrderNo(props.row))
const supplier = computed(() => props.row.businessType === 'SUPPLIER_PAYABLE')
const payableNo = computed(() => invoicePayableNo(props.row))
function canRead(target: 'payables' | 'orders') {
  return can(target) && (props.row.status === 'ISSUED' && can('invoiceDone') ||
    props.row.status === 'PENDING' && can('invoicePending'))
}
const emit = defineEmits<{
  order: [no: string, trigger: HTMLElement]
  payable: [no: string, trigger: HTMLElement]
}>()
</script>

<template>
  <template v-if="detail">
    <div v-if="payableNo && canRead('payables')" class="detail-actions">
      <button :data-payable="payableNo" type="button" class="btn btn-primary"
        @click="emit('payable', payableNo, $event.currentTarget as HTMLElement)">查看关联账款完整详情 →</button>
    </div>
    <div v-else-if="orderNo && canRead('orders')" class="detail-actions">
      <button class="btn btn-primary" type="button"
        :aria-busy="openingOrder === orderNo" :aria-disabled="!!openingOrder"
        @click="!openingOrder && emit('order', orderNo, $event.currentTarget as HTMLElement)">
        {{ openingOrder === orderNo ? '正在打开…' : '查看关联订单完整详情' }} →
      </button>
    </div>
  </template>
  <div v-else-if="supplier" class="related">
    <small>应付单号</small>
    <button v-if="payableNo && canRead('payables')" :data-payable="payableNo" type="button" class="link-btn"
      @click="emit('payable', payableNo, $event.currentTarget as HTMLElement)">{{ payableNo }}</button>
    <span v-else>{{ row.payableNo || '-' }}</span>
    <small v-if="!payableNo" class="warning">账款关联异常</small>
  </div>
  <div v-else class="related">
    <button v-if="orderNo && canRead('orders')" class="link-btn" type="button" :aria-disabled="openingOrder === orderNo"
      :aria-busy="openingOrder === orderNo" @click="openingOrder !== orderNo && emit('order', orderNo, $event.currentTarget as HTMLElement)">
      {{ orderNo }}<span v-if="openingOrder === orderNo" role="status"> · 正在打开…</span>
    </button>
    <span v-else>{{ invoiceOrderText(row.orderNos) }}</span>
    <small v-if="!orderNo" class="warning">历史关联异常</small>
  </div>
</template>

<style scoped>
.detail-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
.detail-actions .btn { white-space: normal; height: auto; min-height: 34px; max-width: 100%; overflow-wrap: anywhere; }
.related { display: grid; gap: 5px; justify-items: start; white-space: normal; overflow-wrap: anywhere; }
.link-btn { max-width: 100%; text-align: left; overflow-wrap: anywhere; }
.link-btn[aria-busy="true"] { cursor: wait; }
small { font-size: 12px; color: var(--text-3); }
.warning { color: var(--danger); }
</style>
