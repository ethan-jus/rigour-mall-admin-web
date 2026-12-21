<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { toast } from '../toast'


const props = defineProps<{
  file: Blob
  name: string
  pdf: boolean
  downloading?: boolean
}>()
const emit = defineEmits<{ close: []; download: [] }>()
// 部分 Apple WebKit 的内嵌 PDF 阅读器会退出进程，改用原生图像解码预览首页。
const pdfFirstPage = props.pdf && navigator.vendor === 'Apple Computer, Inc.'
const src = URL.createObjectURL(props.pdf ? props.file.slice(0, props.file.size, 'application/pdf') : props.file)
const dialog = ref<HTMLDialogElement>()
onMounted(() => dialog.value?.showModal())
const broken = ref(false)
function previewFailed() {
  broken.value = true
  toast('预览加载失败，请重新打开或下载原件。', 'error')
}
onBeforeUnmount(() => URL.revokeObjectURL(src))
</script>

<template>
  <dialog ref="dialog" class="invoice-original" aria-label="发票原件预览" @cancel.prevent="emit('close')">
    <header class="reference-dialog-heading">
      <h2>发票原件预览 · {{ name }}</h2>
      <button class="btn btn-primary" type="button" :disabled="downloading" @click="emit('download')">
        {{ downloading ? '正在下载…' : '下载原件' }}
      </button>
      <button class="btn" type="button" @click="emit('close')">关闭预览</button>
    </header>
    <p v-if="broken" class="pdf-help">请下载原件查看。</p>
    <template v-else-if="pdfFirstPage">
      <p class="pdf-help">当前仅预览 PDF 首页，查看全部页面请下载原件。</p>
      <img :src="src" :alt="name" referrerpolicy="no-referrer" @error="previewFailed" />
    </template>
    <template v-else-if="pdf">
      <p class="pdf-help">浏览器无法显示 PDF 时，请下载原件查看。</p>
      <iframe class="invoice-pdf" :src="src" :title="name" referrerpolicy="no-referrer" />
    </template>
    <img v-else :src="src" :alt="name" referrerpolicy="no-referrer" @error="previewFailed" />
  </dialog>
</template>

<style scoped>
.invoice-original { width: min(1120px, 96vw); max-height: 94dvh; padding: 18px; border-radius: 15px; border: 1px solid var(--line); background: var(--surface); color: var(--text-1); box-shadow: 0 24px 90px #0006; overflow: auto; }
.invoice-original[open] { display: flex; flex-direction: column; gap: 13px; }
.invoice-original::backdrop { background: rgb(10 10 26 / .78); backdrop-filter: blur(7px); }
header { display: flex; flex: none; align-items: center; gap: 10px; flex-wrap: wrap; }
h2 { font-size: 14px; flex: 1 1 200px; overflow-wrap: anywhere; margin: 0 auto 0 0; }
.invoice-pdf { width: 100%; height: 74dvh; min-height: 240px; background: white; border: 1px solid var(--line); border-radius: 8px; }
.pdf-help { margin: 0; font-size: 12px; color: var(--text-2); }
img { display: block; max-width: 100%; max-height: 78dvh; object-fit: contain; background: white; border-radius: 8px; min-height: 0; margin: auto; }
@media (max-width: 540px) { h2 { flex-basis: 100%; } }
[role='alert'] { color: var(--danger); font-size: 12px; }
</style>
