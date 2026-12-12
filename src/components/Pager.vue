<script setup lang="ts">
defineProps<{ page: number; total: number; size: number }>()
const emit = defineEmits<{ change: [page: number] }>()
</script>
<template>
  <footer class="pager">
    <span>共 {{ total }} 条 · 每页 {{ size }} 条</span>
    <div>
      <button class="btn btn-sm" :disabled="page <= 1" @click="emit('change', page - 1)">上一页</button>
      <span>{{ page }} / {{ Math.max(1, Math.ceil(total / size)) }}</span>
      <button class="btn btn-sm" :disabled="page * size >= total" @click="emit('change', page + 1)">
        下一页
      </button>
    </div>
  </footer>
</template>
