<script setup lang="ts">
import { computed } from 'vue'
import LogisticsDialog from '../components/LogisticsDialog.vue'
import type { Progress } from '../api/tracking'

const props = defineProps<{
  no: string
  carrierName?: string | null
  trackingNo?: string | null
  dispatchedAt?: string | null
  shippedOn?: string | null
  customer?: boolean
  signedQty?: number
  unverified?: boolean
  statusLabel?: string
  shipmentNo?: string
  purchase?: boolean
  fromName?: string | null
  toName?: string | null
  address?: string | null
  receipts?: { receiptNo?: string | null; receivedAt: string }[]
}>()
defineEmits<{ close: [] }>()

const progress = computed(() => {
  const rows: Progress[] = []
  if (props.customer && props.shipmentNo !== props.no) return rows
  if (props.dispatchedAt || props.shippedOn) {
    rows.push({ label: props.customer ? '仓库已发货' : '已发出', time: props.dispatchedAt || props.shippedOn })
  }
  if (!props.customer) {
    for (const receipt of props.receipts || []) {
      rows.push({ label: '收货登记 · ' + (receipt.receiptNo || props.no), time: receipt.receivedAt })
    }
    if (props.statusLabel) rows.push({ label: props.statusLabel })
  }
  return rows
})
</script>

<template>
  <LogisticsDialog :kind="customer ? 'CUSTOMER' : purchase ? 'PURCHASE' : 'TRANSFER'"
    :no="no" :carrier="carrierName" :tracking-no="trackingNo" :can-track="!customer || shipmentNo === no"
    :from-name="fromName" :to-name="toName" :address="address" :progress="progress"
    :signed-qty="signedQty" :unverified="unverified" @close="$emit('close')" />
</template>
