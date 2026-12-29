<script setup lang="ts">
import { ref } from 'vue'
import type { Progress, TrackingSource } from '../api/tracking'
import LogisticsDialog from './LogisticsDialog.vue'

defineProps<TrackingSource & {
  trackingNo: string
  carrier?: string | null
  progress?: Progress[]
  fromName?: string | null
  toName?: string | null
}>()
const open = ref(false)
</script>

<template>
  <button type="button" class="op-btn" aria-haspopup="dialog" @click.stop="open = true">查看轨迹</button>
  <Teleport to="body">
    <LogisticsDialog v-if="open" v-bind="$props" can-track @close="open = false" />
  </Teleport>
</template>
