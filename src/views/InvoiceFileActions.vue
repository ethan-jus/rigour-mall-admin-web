<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'
import { saveDownload } from '../api/http'
import { invoiceOriginal } from '../api/invoices'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'
import InvoicePreview from './InvoicePreview.vue'

const props = defineProps<{ requestNo: string; versionNo?: number; previewOnly?: boolean; payableNo?: string }>()
const visible = computed(() => can('invoiceDone') && can('invoiceDone.preview') &&
  (props.payableNo === undefined || can('payables') && props.payableNo === props.requestNo))
const preview = shallowRef<Awaited<ReturnType<typeof invoiceOriginal>>>()
const { busy, run } = useTask()
// 读取期间关闭详情、切换单号/版本或撤权，旧文件不再打开或触发下载。
let generation = 0
function clearFile() {
  generation++
  preview.value = undefined
}
watch([visible, () => props.requestNo, () => props.versionNo, () => props.payableNo], clearFile, { flush: 'sync' })
onBeforeUnmount(clearFile)

function open(download = false) {
  if (!visible.value || !props.requestNo) return
  const no = props.requestNo
  const current = generation
  void run(async () => {
    const result = await invoiceOriginal(no, preview.value?.file.versionNo ?? props.versionNo, props.payableNo)
    if (!visible.value || current !== generation) return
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
    <InvoicePreview v-if="preview" :file="preview.body" :name="preview.file.fileName"
      :pdf="preview.body.type === 'application/pdf' || /\.pdf$/i.test(preview.file.fileName)"
      :downloading="busy" @close="clearFile" @download="open(true)" />
  </template>
</template>
