<script setup lang="ts">
import { ref, watch } from 'vue'
import { productImageUrl } from '../api/supply'
import EditorDialog from './EditorDialog.vue'

const props = defineProps<{ src?: string | null; name: string }>()
const url = ref('')
const show = ref(false)
const failed = ref(false)

function onImageError(event: Event) {
  // 表格复用行时，已移除的旧图片仍可能收到延迟的错误事件。
  if ((event.currentTarget as HTMLImageElement).isConnected) failed.value = true
}

watch(() => props.src, async (key, _, cleanup) => {
  failed.value = show.value = false
  url.value = ''
  if (!key) return
  const controller = new AbortController()
  cleanup(() => controller.abort())
  try {
    const link = await productImageUrl(key, controller.signal)
    if (!controller.signal.aborted) url.value = link
  } catch {
    if (!controller.signal.aborted) failed.value = true
  }
}, { immediate: true })
</script>
<template>
  <button v-if="url && !failed" class="product-thumb" type="button" :aria-label="'预览商品图 ' + name" @click="show = true">
    <img :src="url" :alt="name" loading="lazy" referrerpolicy="no-referrer" @error="onImageError" />
  </button>
  <span v-else class="product-thumb missing">{{ failed ? '图片不可用' : src ? '加载中' : '暂无商品图' }}</span>
  <EditorDialog v-if="show && !failed" class="preview" :title="'商品图片 · ' + name" @close="show = false">
    <img :src="url" :alt="name" referrerpolicy="no-referrer" @error="onImageError" />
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
