<script setup lang="ts">
import { ref, watch } from 'vue'
import { saveDownload } from '../api/http'
import { checkInvoiceFile, invoiceAccept } from './invoiceFile'
import InvoicePreview from './InvoicePreview.vue'

const props = defineProps<{ imagesOnly: boolean; disabled: boolean }>()
const file = defineModel<File>()
const checking = ref(false)
const preview = ref(false)
const error = ref('')
const thumbnail = ref('')
const picker = ref<HTMLInputElement>()

watch(file, (chosen, _, onCleanup) => {
  thumbnail.value = ''
  if (!chosen || chosen.type === 'application/pdf') return
  const url = URL.createObjectURL(chosen)
  thumbnail.value = url
  onCleanup(() => URL.revokeObjectURL(url))
})

function remove() {
  file.value = undefined
  if (picker.value) picker.value.value = ''
}

async function select(event: Event) {
  const input = event.target as HTMLInputElement
  const [chosen] = input.files ?? []
  if (!chosen || checking.value || props.disabled) return
  checking.value = true
  error.value = ''
  file.value = undefined
  try {
    await checkInvoiceFile(chosen, props.imagesOnly)
    file.value = chosen
  } catch (cause) {
    input.value = ''
    error.value = cause instanceof Error ? cause.message : '文件读取失败，请重新选择。'
  } finally {
    checking.value = false
  }
}
</script>

<template>
  <div class="invoice-picker" :class="{ supplier: imagesOnly }" :aria-busy="checking">
    <label>
      <strong>{{ imagesOnly ? '选择 1 张发票图片' : '＋ 选择 1 个发票原件' }}</strong>
      <input ref="picker" type="file" :accept="invoiceAccept(imagesOnly)" :disabled="checking || disabled" @change="select" />
      <small>{{ imagesOnly ? 'JPG / PNG / WebP · 单张≤8MB' : 'PDF ≤20MB · JPG / PNG / WebP ≤8MB' }}</small>
    </label>
    <p role="status" aria-live="polite">
      <template v-if="checking">{{ imagesOnly ? '正在读取并校验图片，请稍候…' : '正在读取并校验文件…' }}</template>
      <template v-else-if="file">{{ imagesOnly ? '已选择 1 张 ' : '已选择 ' }}{{ file.name }}</template>
      <template v-else>{{ imagesOnly ? '尚未选择图片 · 每次上传 1 张' : '每次选择 1 个发票文件' }}</template>
    </p>
    <p v-if="error" role="alert">{{ error }}</p>
    <div v-else-if="file" class="chosen">
      <button class="file-card" type="button" aria-label="预览原件" @click="preview = true">
        <span v-if="file.type === 'application/pdf'" class="pdf-icon">PDF</span>
        <img v-else :src="thumbnail" :alt="file.name" />
        <span v-if="imagesOnly">{{ file.name }} · 点击预览</span>
        <span v-else><strong>{{ file.name }}</strong><small>点击预览原件</small></span>
      </button>
      <button class="op-btn danger" type="button" :disabled="disabled" @click="remove">移除</button>
    </div>
    <div v-else-if="!checking" class="empty">{{ imagesOnly ? '选择发票图片后，在这里预览。' : '选择后可在这里预览发票原件。' }}</div>
    <InvoicePreview v-if="preview && file" :file="file" :name="file.name" :pdf="file.type === 'application/pdf'"
      @close="preview = false" @download="saveDownload(file, file.name)" />
  </div>
</template>

<style scoped>
.invoice-picker { display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; overflow-wrap: anywhere; }
label { display: flex; flex-direction: column; gap: 12px; padding: 18px; border: 1px dashed var(--line-strong); background: var(--surface-2); border-radius: 12px; color: var(--brand-ink); cursor: pointer; }
input { max-width: 100%; font-size: 13px; }
small, p { margin: 0; color: var(--text-3); font-size: 12px; line-height: 1.9; }
[role='alert'] { padding: 12px 15px; background: var(--danger-soft); color: var(--danger); border-radius: 9px; font-size: 13px; }
.empty { padding: 20px; border: 1px dashed var(--line); border-radius: 10px; color: var(--text-3); font-size: 13px; line-height: 1.8; }
.chosen { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
.op-btn { justify-self: end; }
.file-card { display: flex; align-items: center; min-width: 0; gap: 16px; padding: 13px; text-align: left; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); color: var(--text-1); cursor: zoom-in; }
.file-card img { flex: none; width: 110px; height: 100px; object-fit: contain; background: white; border-radius: 8px; }
.file-card strong { display: block; font-size: 13px; line-height: 1.8; }
.file-card small { display: block; margin-top: 6px; }
.pdf-icon { display: grid; place-items: center; flex: none; width: 70px; height: 90px; border-radius: 8px; background: #fff0f2; color: #d84660; font-weight: 800; letter-spacing: 2px; }
.supplier { gap: 16px; }
.supplier label { gap: 9px; border-color: var(--brand); border-radius: 11px; }
.supplier input { color: var(--text-1); }
.supplier .file-card { display: grid; grid-template-columns: minmax(0, 1fr); justify-items: center; gap: 8px; justify-self: start; max-width: 100%; background: var(--surface-2); color: var(--brand-ink); font-size: 12px; line-height: 1.7; }
.supplier .file-card img { width: 340px; max-width: 100%; height: auto; max-height: 300px; }
.supplier .empty { padding: 18px; border-color: var(--line-strong); }
@media (max-width: 640px) { .file-card img { width: 80px; height: 85px; } }
</style>
