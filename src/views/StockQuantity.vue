<script setup lang="ts">
import { boxSummary } from './stockPlan'

defineProps<{ qty: number; pack?: number }>()
</script>

<template>
  <b>{{ qty }} 件</b>
  <small v-if="pack && pack > 1" class="cell-sub">{{ boxSummary(qty, pack) }}</small>
</template>

<style scoped>
small { max-width: 110px; white-space: normal; line-height: 1.5; text-wrap: balance; word-break: keep-all; }
</style>
