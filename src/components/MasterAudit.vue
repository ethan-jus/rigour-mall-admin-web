<script setup lang="ts">
import { computed } from 'vue'
import { when } from '../api/system'

const props = defineProps<{
  skus?: { id?: string }[]
  item: {
    id: string
    createdAt: string
    updatedAt: string
    creatorName: string | null
    updaterName: string | null
  }
}>()

const fields = computed(() => {
  const { skus, item } = props
  return [
    ...(skus ? [
      ['SKUID', skus.map(s => s.id).filter(Boolean).join('、') || '—'],
      ['SPUID', item.id],
    ] : []),
    ['创建人', item.creatorName || '—'],
    ['创建时间', when(item.createdAt)],
    ['更新人', item.updaterName || '—'],
    ['更新时间', when(item.updatedAt)],
  ]
})
</script>
<template>
  <dl class="detail-kv cols-3">
    <div v-for="[name, value] in fields" :key="name"><dt>{{ name }}</dt><dd>{{ value }}</dd></div>
  </dl>
</template>
