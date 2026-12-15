<script setup lang="ts">
import { when } from '../api/system'

defineProps<{ item?: {
  id: string
  createdAt: string
  updatedAt: string
  creatorName: string | null
  updaterName: string | null
} }>()
</script>

<template>
  <div class="auto-grid">
    <div class="auto-item"><span>档案 ID</span><strong>{{ item?.id || '系统自动生成' }}</strong></div>
    <div class="auto-item"><span>创建人</span><strong>{{ item?.creatorName || '—' }}</strong></div>
    <div class="auto-item"><span>创建时间</span><strong>{{ item ? when(item.createdAt) : '—' }}</strong></div>
    <div class="auto-item"><span>更新人</span><strong>{{ item?.updaterName || '—' }}</strong></div>
    <div class="auto-item"><span>更新时间</span><strong>{{ item ? when(item.updatedAt) : '—' }}</strong></div>
    <slot />
  </div>
</template>
