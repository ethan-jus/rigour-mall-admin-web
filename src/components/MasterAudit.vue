<script setup lang="ts">
import { computed } from 'vue'
import { when } from '../api/system'

const props = defineProps<{
  form?: boolean
  skus?: { id?: string }[]
  item?: {
    id: string
    createdAt: string
    updatedAt: string
    creatorName: string | null
    updaterName: string | null
  }
}>()

const fields = computed(() => {
  const { skus, item } = props
  const empty = item ? '—' : '系统自动写入'
  return [
    ...(skus ? [
      ['SKUID', skus.map(s => s.id || '后台自动生成').join('、') || '—'],
      ['SPUID', item?.id || '后台自动生成'],
    ] : []),
    ['创建人', item?.creatorName || empty],
    ['创建时间', item ? when(item.createdAt) : empty],
    ['更新人', item?.updaterName || empty],
    ['更新时间', item ? when(item.updatedAt) : empty],
  ]
})
</script>
<template>
  <template v-if="form">
    <div class="inline-note">以下字段由后台自动写入，仅作展示，无需在页面填写。</div>
    <div class="form-grid">
      <div v-for="[name, value] in fields" :key="name" class="form-item">
        <label>{{ name }}<span class="auto-tag">自动生成</span></label>
        <input readonly :aria-label="name" :value="value" :title="value" />
      </div>
    </div>
  </template>
  <dl v-else class="detail-kv cols-3">
    <div v-for="[name, value] in fields" :key="name"><dt>{{ name }}</dt><dd>{{ value }}</dd></div>
  </dl>
</template>
<style scoped>
.inline-note { margin-bottom: 12px; }
.auto-tag { margin-left: 6px; color: var(--brand); font-size: 10px; }
</style>
