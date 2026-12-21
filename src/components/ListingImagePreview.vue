<script setup lang="ts">
import { ref, watch } from 'vue'
import type { ListingImageReference } from '../api/listings'

const props = defineProps<{
  image: ListingImageReference | null
  alt: string
  caption?: string
  showKey?: boolean
}>()
const unavailable = ref(false)
const previewOpen = ref(false)
const preview = ref<HTMLDialogElement>()
watch(preview, dialog => dialog?.showModal(), { flush: 'post' })
const previewFailed = ref(false)

watch(() => props.image?.url, () => {
  unavailable.value = false
  previewOpen.value = false
})

function openPreview() {
  if (!props.image?.url || unavailable.value) return
  previewFailed.value = false
  previewOpen.value = true
}
</script>

<template>
  <button
    v-if="image?.url && !unavailable" type="button"
    class="photo-preview" :class="{ 'gallery-card': caption }"
    :aria-label="'预览' + (caption || alt)" @click="openPreview"
  >
    <img :src="image.url" :alt="alt" loading="lazy" referrerpolicy="no-referrer" @error="unavailable = true" />
    <span v-if="caption">{{ caption }}</span>
  </button>
  <div v-else class="photo-missing" :class="{ 'gallery-card': caption }">
    <span class="placeholder">{{ image ? '暂无预览' : '无主图' }}</span>
    <span v-if="caption">{{ caption }}</span>
    <span v-if="image && showKey" class="photo-key" :title="image.file_key">{{ image.file_key }}</span>
  </div>
  <dialog
    v-if="previewOpen && image?.url" ref="preview" class="listing-image-dialog"
    aria-label="商品效果图预览" closedby="any" @close="previewOpen = false"
  >
    <header>
      <strong>{{ alt }}{{ caption ? ' · ' + caption : '' }}</strong>
      <button type="button" class="btn" autofocus @click="preview?.close()">关闭预览</button>
    </header>
    <p v-if="previewFailed" role="status">效果图暂时无法打开。</p>
    <img
      v-else class="listing-expanded-image" :src="image.url" :alt="alt"
      referrerpolicy="no-referrer" @error="previewFailed = true"
    />
  </dialog>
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
.photo-preview { display: block; padding: 0; cursor: zoom-in; }
.photo-preview img { display: block; width: 100%; height: 100%; object-fit: cover; }
.photo-missing { gap: 4px; padding: 5px; text-align: center; color: var(--text-3); font-size: 10px; }
.photo-key { font-size: 10px; white-space: normal; overflow-wrap: anywhere; }
.gallery-card { display: block; padding: 8px; color: var(--text-2); font-size: 13px; text-align: center; }
.gallery-card img, .gallery-card .placeholder {
  width: 100%;
  height: 120px;
  margin-bottom: 8px;
  border-radius: 6px;
  background: var(--surface);
  object-fit: contain;
}
.gallery-card .placeholder { display: grid; place-items: center; color: var(--text-3); }
.listing-image-dialog {
  width: min(1080px, 94vw); max-width: 94vw; max-height: 90dvh;
  background: var(--surface); color: var(--text-1); border: 1px solid var(--line-strong);
  border-radius: 13px; padding: 18px; box-shadow: var(--shadow-lg); margin: auto;
}
.listing-image-dialog[open] { display: flex; flex-direction: column; }
.listing-image-dialog::backdrop { background: rgb(8 10 27 / .83); }
.listing-image-dialog header { display: flex; align-items: center; justify-content: space-between; gap: 18px; margin-bottom: 15px; }
.listing-image-dialog strong { font-size: 15px; overflow-wrap: anywhere; }
.listing-image-dialog .btn { flex-shrink: 0; font-size: 14px; }
.listing-expanded-image { display: block; width: 100%; min-height: 0; max-height: 76dvh; object-fit: contain; background: #fff; border-radius: 8px; }
@media (max-width: 680px) {
  .listing-image-dialog { padding: 12px; }
}
</style>
