<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import { saveDownload } from '../api/http'
import { invoiceOriginal } from '../api/invoices'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'
import InvoicePreview from './InvoicePreview.vue'

const props = defineProps<{ requestNo: string; versionNo?: number; previewOnly?: boolean }>()
const visible = computed(() => can('invoiceDone') && can('invoiceDone.preview'))
const preview = shallowRef<Awaited<ReturnType<typeof invoiceOriginal>>>()
const { busy, error, run } = useTask()

function open(download = false) {
  if (!visible.value || !props.requestNo) return
  const no = props.requestNo
  void run(async () => {
    const result = await invoiceOriginal(no, preview.value?.file.versionNo ?? props.versionNo)
    if (!visible.value || props.requestNo !== no) return
    if (download) saveDownload(result.body, result.file.fileName)
    else preview.value = result
  })
}
</script>

<template>
  <template v-if="visible">
    <button class="op-btn" type="button" :disabled="busy" @click="open()">发票查看</button>
    <button v-if="!previewOnly" class="op-btn" type="button" :disabled="busy" @click="open(true)">下载原件</button>
    <span v-if="busy && !preview" role="status">读取中…</span>
    <span v-if="error && !preview" role="alert">{{ error }}</span>
    <InvoicePreview v-if="preview" :file="preview.body" :name="preview.file.fileName"
      :pdf="preview.body.type === 'application/pdf' || /\.pdf$/i.test(preview.file.fileName)"
      :error="error" :downloading="busy" @close="preview = undefined" @download="open(true)" />
  </template>
</template>

<style scoped>
[role='alert'] { display: block; max-width: 180px; white-space: normal; font-size: 12px; color: var(--danger); }
</style>
