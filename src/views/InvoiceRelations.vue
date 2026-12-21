<script setup lang="ts">
import { computed } from 'vue'
import type { Invoice } from '../api/invoices'
import { hasGlobalPermission as can } from '../router'

const props = defineProps<{ row: Invoice; openingOrder: string; detail?: boolean }>()
// 旧记录可能缺项或重复，保留票据原值，每个有编号的目标只提供一次跳转。
const numbers = computed(() => [...new Set((props.row.orderNos ?? []).filter(no => typeof no === 'string' && no.trim()))])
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
    <div v-if="row.payableNo && canRead('payables')" class="detail-actions">
      <button :data-payable="row.payableNo" type="button" class="btn btn-primary"
        @click="emit('payable', row.payableNo, $event.currentTarget as HTMLElement)">查看关联账款完整详情 →</button>
    </div>
    <div v-else-if="!row.payableNo && numbers.length && canRead('orders')" class="detail-actions">
      <button v-for="no in numbers" :key="no" class="btn btn-primary" type="button"
        :aria-busy="openingOrder === no" :aria-disabled="!!openingOrder"
        @click="!openingOrder && emit('order', no, $event.currentTarget as HTMLElement)">
        {{ openingOrder === no ? '正在打开…' : '查看关联订单完整详情' }}{{ numbers.length > 1 ? ' · ' + no : '' }} →
      </button>
    </div>
  </template>
  <div v-else-if="row.payableNo" class="related">
    <small>应付单号</small>
    <button v-if="canRead('payables')" :data-payable="row.payableNo" type="button" class="link-btn"
      @click="emit('payable', row.payableNo, $event.currentTarget as HTMLElement)">{{ row.payableNo }}</button>
    <span v-else>{{ row.payableNo }}</span>
  </div>
  <div v-else-if="numbers.length" class="related">
    <template v-for="no in numbers" :key="no">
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
.detail-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
.detail-actions .btn { white-space: normal; height: auto; min-height: 34px; max-width: 100%; overflow-wrap: anywhere; }
.related { display: grid; gap: 5px; justify-items: start; }
.link-btn { max-width: 100%; text-align: left; overflow-wrap: anywhere; }
.link-btn[aria-busy="true"] { cursor: wait; }
small { font-size: 12px; color: var(--text-3); }
</style>
