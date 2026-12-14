<script setup lang="ts">
import { ref, watch } from 'vue'
import type { ListingImageReference } from '../api/listings'

const props = defineProps<{
  image: ListingImageReference | null
  alt: string
  showKey?: boolean
}>()
const unavailable = ref(false)
watch(() => props.image?.url, () => { unavailable.value = false })
</script>

<template>
  <a
    v-if="image?.url && !unavailable"
    :href="image.url"
    class="photo-preview"
    target="_blank"
    rel="noopener noreferrer"
    :aria-label="`打开${alt}`"
  >
    <img :src="image.url" :alt="alt" loading="lazy" referrerpolicy="no-referrer" @error="unavailable = true" />
  </a>
  <div v-else class="photo-missing">
    <span>{{ image ? '暂无预览' : '无主图' }}</span>
    <span v-if="image && showKey" class="photo-key" :title="image.file_key">{{ image.file_key }}</span>
  </div>
</template>

<style scoped>
.photo-preview, .photo-missing {
  display: grid;
  place-content: center;
  width: 100%;
  height: 100%;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface-2);
}
.photo-preview { display: block; }
.photo-preview img { display: block; width: 100%; height: 100%; object-fit: cover; }
.photo-missing { gap: 4px; padding: 5px; text-align: center; color: var(--text-3); font-size: 10px; }
.photo-key { font-size: 10px; white-space: normal; overflow-wrap: anywhere; }
</style>
