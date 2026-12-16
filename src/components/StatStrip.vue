<script setup lang="ts">
defineProps<{
  cards: { key?: string; label: string; value?: number; unit: string; tone: string; icon: string; foot: string }[]
}>()
</script>
<template>
  <div class="stat-grid">
    <article v-for="c in cards" :key="c.key ?? c.label" :class="['stat-card', 'tone-' + c.tone]">
      <div class="stat-head">
        <span class="stat-label">{{ c.label }}</span
        ><span class="stat-icon" aria-hidden="true">{{ c.icon }}</span>
      </div>
      <div class="stat-value">
        {{ c.value ?? '—' }}<small class="unit">{{ c.unit }}</small>
      </div>
      <div class="stat-foot">{{ c.foot }}</div>
    </article>
  </div>
</template>
