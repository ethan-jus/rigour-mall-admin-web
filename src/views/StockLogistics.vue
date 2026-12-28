<script setup lang="ts">
import TrackingButton from '../components/TrackingButton.vue'
import { stockTime } from '../api/inventory'
import SupplyPages from '../components/SupplyPages.vue'
import CopyNumber from '../components/CopyNumber.vue'
import EditorDialog from '../components/EditorDialog.vue'

defineProps<{
  no: string
  carrierName?: string | null
  trackingNo?: string | null
  dispatchedAt?: string | null
  shippedOn?: string | null
  customer?: boolean
  shipmentNo?: string
  purchase?: boolean
  fromName?: string | null
  toName?: string | null
  address?: string | null
  receipts?: { receiptNo?: string | null; receivedAt: string }[]
}>()
defineEmits<{ close: [] }>()
</script>

<template>
  <EditorDialog class="supply-dialog" title="物流详情" eyebrow="LOGISTICS" @close="$emit('close')">
    <dl class="facts">
      <dt>关联单据</dt><dd><CopyNumber :value="no" /></dd>
      <dt>承运商</dt><dd>{{ carrierName || '—' }}</dd>
      <dt>运单号</dt><dd><CopyNumber :value="trackingNo" /></dd>
      <template v-if="fromName"><dt>{{ customer ? '发货仓库' : '调出仓库' }}</dt><dd>{{ fromName }}</dd></template>
      <template v-if="toName"><dt>收货仓库</dt><dd>{{ toName }}</dd></template>
      <template v-if="address"><dt>收货地址</dt><dd>{{ address }}</dd></template>
    </dl>
    <TrackingButton inline v-if="trackingNo && (!customer || shipmentNo === no)" :kind="customer ? 'CUSTOMER' : purchase ? 'PURCHASE' : 'TRANSFER'"
      :no="no" :carrier="carrierName" :tracking-no="trackingNo" />
    <template v-if="dispatchedAt || shippedOn || receipts?.length">
      <h3>系统登记记录</h3>
      <div v-if="dispatchedAt || shippedOn" class="timeline-item done">
        <span class="timeline-dot"></span>
        <div class="timeline-copy">
          <strong>已发出</strong>
          <small>{{ dispatchedAt ? stockTime(dispatchedAt) : shippedOn }}</small>
        </div>
      </div>
      <SupplyPages v-if="receipts?.length" :rows="receipts" v-slot="{ part, offset }">
        <div v-for="(item, i) in part" :key="item.receiptNo || item.receivedAt" class="timeline-item done">
          <span class="timeline-dot"></span>
          <div class="timeline-copy"><strong>{{ offset + i + 1 }}. 收货登记 · {{ item.receiptNo || no }}</strong><small>{{ stockTime(item.receivedAt) }}</small></div>
        </div>
      </SupplyPages>
    </template>
    <div class="form-actions"><button class="btn" @click="$emit('close')">返回详情</button></div>
  </EditorDialog>
</template>
