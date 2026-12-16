<script setup lang="ts">
import { computed } from 'vue'
const props = defineProps<{ page: number; total: number; size: number; numbered?: boolean; busy?: boolean }>()
const last = computed(() => Math.max(1, Math.ceil(props.total / props.size)))
const numbers = computed(() => {
  if (last.value <= 7) return Array.from({ length: last.value }, (_, i) => i + 1)
  const neighbours = Array.from({ length: 5 }, (_, i) => props.page + i - 2)
  return [1, ...neighbours.filter((n) => n > 1 && n < last.value), last.value]
})
const emit = defineEmits<{ change: [page: number] }>()
</script>
<template>
  <footer v-if="numbered" class="pagination">
    <span>共 <b>{{ total }}</b> 条 · 每页 {{ size }} 条</span>
    <span class="pages">
      <button type="button" class="page-btn" aria-label="上一页" :disabled="busy || page <= 1" @click="emit('change', page - 1)">‹</button>
      <button
        v-for="n in numbers" :key="n" type="button" class="page-btn"
        :class="{ 'is-active': page === n }" :aria-current="page === n ? 'page' : undefined"
        :disabled="busy || page === n" @click="emit('change', n)"
      >{{ n }}</button>
      <button type="button" class="page-btn" aria-label="下一页" :disabled="busy || page >= last" @click="emit('change', page + 1)">›</button>
    </span>
  </footer>
  <footer v-else class="pager">
    <span>共 {{ total }} 条 · 每页 {{ size }} 条</span>
    <div>
      <button class="btn btn-sm" :disabled="page <= 1" @click="emit('change', page - 1)">上一页</button>
      <span>{{ page }} / {{ last }}</span>
      <button class="btn btn-sm" :disabled="page * size >= total" @click="emit('change', page + 1)">
        下一页
      </button>
    </div>
  </footer>
</template>
