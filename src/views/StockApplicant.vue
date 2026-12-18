<script setup lang="ts">
import type { Plan } from '../api/stockPlans'

defineProps<{ plan: Plan }>()
</script>

<template>
  <span class="applicant">
    <span v-if="plan.status !== 'DRAFT' && plan.sourceOrderNo && !plan.applicantId" class="chip chip-info">系统自动提报</span>
    <template v-else>
      <span v-if="plan.status === 'DRAFT'" class="chip chip-muted">草稿</span>
      <span v-else-if="plan.applicantId && !plan.sourceOrderNo" class="chip chip-cyan">手动提报</span>
      <span>{{ plan.applicantName?.trim() || '—' }}</span>
    </template>
  </span>
</template>

<style scoped>
.applicant { display: inline-flex; max-width: 100%; flex-wrap: wrap; align-items: center; gap: 3px 6px; overflow-wrap: anywhere; vertical-align: middle; }
.chip-info { color: color-mix(in srgb, var(--info) 70%, var(--text-1)); }
.chip-cyan { color: color-mix(in srgb, var(--accent) 50%, var(--text-1)); }
.chip-muted { color: var(--text-2); }
</style>
