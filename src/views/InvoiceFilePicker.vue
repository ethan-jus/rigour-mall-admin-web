<script setup lang="ts">
import { ref } from 'vue'
import { saveDownload } from '../api/http'
import { checkInvoiceFile, invoiceAccept } from './invoiceFile'
import InvoicePreview from './InvoicePreview.vue'

const props = defineProps<{ imagesOnly: boolean; disabled: boolean }>()
const file = defineModel<File>()
const checking = ref(false)
const preview = ref(false)
const error = ref('')

async function select(event: Event) {
  const input = event.target as HTMLInputElement
  const [chosen] = input.files ?? []
  input.value = ''
  if (!chosen || checking.value || props.disabled) return
  checking.value = true
  error.value = ''
  file.value = undefined
  try {
    await checkInvoiceFile(chosen, props.imagesOnly)
    file.value = chosen
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '文件读取失败，请重新选择。'
  } finally {
    checking.value = false
  }
}
</script>

<template>
  <div class="invoice-picker" :aria-busy="checking">
    <label>
      <strong>{{ imagesOnly ? '＋ 选择 1 张发票图片' : '＋ 选择 1 个发票原件' }}</strong>
      <input type="file" :accept="invoiceAccept(imagesOnly)" :disabled="checking || disabled" @change="select" />
      <small><template v-if="!imagesOnly">PDF ≤20 MB · </template>JPG / PNG / WebP ≤8 MB</small>
    </label>
    <p v-if="checking" role="status">正在校验原件…</p>
    <p v-else-if="error" role="alert">{{ error }}</p>
    <div v-else-if="file" class="chosen">
      <b>{{ file.name }}</b>
      <button class="link-btn" type="button" @click="preview = true">预览原件</button>
      <button class="op-btn danger" type="button" :disabled="disabled" @click="file = undefined">移除</button>
    </div>
    <InvoicePreview v-if="preview && file" :file="file" :name="file.name" :pdf="file.type === 'application/pdf'"
      @close="preview = false" @download="saveDownload(file, file.name)" />
  </div>
</template>

<style scoped>
.invoice-picker { margin-top: 16px; font-size: 13px; }
label { display: grid; gap: 10px; justify-items: start; padding: 18px; border: 1px dashed var(--line-strong); background: var(--surface-2); border-radius: 12px; cursor: pointer; }
strong { color: var(--brand-ink); }
input { max-width: 100%; }
small { color: var(--text-2); }
[role='alert'] { color: var(--danger); }
.chosen { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 12px; overflow-wrap: anywhere; }
</style>
