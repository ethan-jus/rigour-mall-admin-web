<script setup lang="ts">
import BusinessDate from './BusinessDate.vue'
import { dateRange } from './businessDate'

defineProps<{ label: string; disabled?: boolean }>()
const from = defineModel<string>('from')
const to = defineModel<string>('to')
function choose(event: Event) {
  const select = event.target as HTMLSelectElement
  const [start, end] = dateRange(Number(select.value))
  from.value = start
  to.value = end
  select.value = ''
}
</script>

<template>
  <div class="date-pair" role="group" :aria-label="label">
    <div class="range-caption">
      <span>{{ label }}</span>
      <select :aria-label="label + '快捷范围'" :disabled="disabled" @change="choose">
        <option value="" disabled selected>快捷选择</option>
        <option value="1">今天</option>
        <option value="-1">昨天</option>
        <option value="7">近 7 天</option>
        <option value="30">近 30 天</option>
      </select>
    </div>
    <div class="endpoints">
      <BusinessDate v-model="from" :aria-label="label + '开始日'" :max="to" :disabled="disabled" />
      <span>至</span>
      <BusinessDate v-model="to" :aria-label="label + '结束日'" :min="from" :disabled="disabled" />
    </div>
  </div>
</template>

<style scoped>
.date-pair { flex: 1 1 332px; min-width: min(320px, 100%); max-width: 430px; color: var(--text-2); font-size: 12px; }
.range-caption, .endpoints { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.range-caption { font-size: 11px; font-weight: 600; margin-bottom: 5px; }
.range-caption select { color: var(--brand-ink); background: var(--surface); font-size: 11px; border: 0; cursor: pointer; }
</style>
