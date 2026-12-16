<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { toast } from '../toast'
import EditorDialog from '../components/EditorDialog.vue'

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
const broken = ref(false)
function previewFailed() {
  broken.value = true
  toast('预览加载失败，请重新打开或下载原件。', 'error')
}
onBeforeUnmount(() => URL.revokeObjectURL(src))
</script>

<template>
  <EditorDialog :title="'发票原件预览 · ' + name" size="lg" @close="emit('close')">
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
    <template #footer>
      <button class="btn" type="button" @click="emit('close')">关闭预览</button>
      <button class="btn btn-primary" type="button" :disabled="downloading" @click="emit('download')">
        {{ downloading ? '正在下载…' : '下载原件' }}
      </button>
    </template>
  </EditorDialog>
</template>

<style scoped>
.invoice-pdf { width: 100%; height: 58vh; border: 0; background: white; }
.pdf-help { margin: 0 0 10px; font-size: 12px; color: var(--text-2); }
img { display: block; max-width: 100%; margin: auto; }
[role='alert'] { color: var(--danger); font-size: 12px; }
</style>
