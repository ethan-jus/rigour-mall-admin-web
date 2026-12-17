<script setup lang="ts">
defineProps<{
  onSelect?: () => void
  cards: {
    key?: string
    label: string
    value?: number
    unit: string
    tone: string
    icon: string
    foot: string
    onClick?: () => void
  }[]
}>()
</script>
<template>
  <div class="stat-grid">
    <component
      :is="c.onClick || onSelect ? 'button' : 'article'" v-for="c in cards" :key="c.key ?? c.label"
      :type="c.onClick || onSelect ? 'button' : undefined"
      :class="['stat-card', 'tone-' + c.tone, { 'is-clickable': c.onClick || onSelect }]"
      @click="(c.onClick || onSelect)?.()"
    >
      <div class="stat-head">
        <span class="stat-label">{{ c.label }}</span
        ><span class="stat-icon" aria-hidden="true">{{ c.icon }}</span>
      </div>
      <div class="stat-value">
        {{ c.value ?? '—' }}<small v-if="c.value != null" class="unit">{{ c.unit }}</small>
      </div>
      <div class="stat-foot">{{ c.foot }}</div>
    </component>
  </div>
</template>
