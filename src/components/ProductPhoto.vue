<script setup lang="ts">
import { ref, watch } from 'vue'
import { query, request } from '../api/http'
import EditorDialog from './EditorDialog.vue'

const props = defineProps<{ src?: string | null; name: string }>()
const url = ref('')
const show = ref(false)
const failed = ref(false)
watch(() => props.src, async (key, _, cleanup) => {
  failed.value = show.value = false
  url.value = ''
  if (!key) return
  const controller = new AbortController()
  cleanup(() => {
    controller.abort()
    if (url.value) URL.revokeObjectURL(url.value)
  })
  try {
    const response = await request('/api/admin/v1/supply/product-image?' + query({ key }), { signal: controller.signal })
    const file = await response.blob()
    if (!controller.signal.aborted) url.value = URL.createObjectURL(file)
  } catch {
    if (!controller.signal.aborted) failed.value = true
  }
}, { immediate: true })
</script>
<template>
  <button v-if="url && !failed" class="product-thumb" type="button" :aria-label="'预览商品图 ' + name" @click="show = true">
    <img :src="url" :alt="name" @error="failed = true" />
  </button>
  <span v-else class="product-thumb missing">{{ failed ? '图片不可用' : src ? '加载中' : '暂无商品图' }}</span>
  <EditorDialog v-if="show" class="preview" :title="'商品图片 · ' + name" @close="show = false">
    <img :src="url" :alt="name" />
  </EditorDialog>
</template>
<style scoped>
.product-thumb { display: inline-grid; place-items: center; padding: 0; width: 46px; height: 46px; flex: 0 0 46px;
  background: var(--surface-2); border: 1px solid var(--line); border-radius: 8px; overflow: hidden; vertical-align: middle; }
button.product-thumb { cursor: zoom-in; }
.product-thumb img { width: 100%; height: 100%; object-fit: cover; }
.missing { font-size: 10px; text-align: center; color: var(--text-3); line-height: 1.4; white-space: normal; padding: 5px; }
.preview { width: min(860px, 95vw); }
.preview img { display: block; max-width: 100%; max-height: 72dvh; margin: auto; }
</style>
