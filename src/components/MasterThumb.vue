<script setup lang="ts">
import { ref, watch } from 'vue'
import { isCosImageKey, resolvePublicImageUrl } from '../api/media'

const props = defineProps<{
  imageKey?: string | null
  alt?: string
  fallback?: string
  large?: boolean
}>()

const url = ref('')

watch(
  () => props.imageKey,
  async (val) => {
    url.value = ''
    if (!val || !isCosImageKey(val)) return
    try {
      url.value = await resolvePublicImageUrl(val)
    } catch {
      url.value = ''
    }
  },
  { immediate: true },
)
</script>

<template>
  <img
    v-if="url"
    :src="url"
    :alt="alt || '图片'"
    class="thumb"
    :class="{ 'thumb-lg': large }"
  />
  <span v-else class="thumb-fallback" :class="{ 'thumb-lg': large }" :title="alt">
    {{ imageKey && !isCosImageKey(imageKey) ? imageKey : (fallback || '▣') }}
  </span>
</template>

<style scoped>
.thumb-fallback {
  display: inline-grid;
  place-items: center;
  width: 38px;
  height: 38px;
  padding: 0 3px;
  border-radius: 9px;
  border: 1px solid var(--line);
  background: var(--brand-soft);
  color: var(--brand-ink);
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.thumb-fallback.thumb-lg {
  width: 62px;
  height: 62px;
  border-radius: 11px;
  font-size: 22px;
}
</style>
