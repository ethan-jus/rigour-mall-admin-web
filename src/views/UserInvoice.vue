<script setup lang="ts">
import { computed, onUnmounted, shallowRef } from 'vue'
import { invoiceOriginal } from '../api/invoices'
import { saveDownload } from '../api/http'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'
import EditorDialog from '../components/EditorDialog.vue'
import InvoicePreview from './InvoicePreview.vue'

const props = defineProps<{ requestNo: string; orders: string[] }>()
defineEmits<{ order: [no: string] }>()
const { busy, run } = useTask()
const preview = shallowRef<Awaited<ReturnType<typeof invoiceOriginal>> & { src?: string }>()
const allowed = computed(() => can('invoiceDone') && can('invoiceDone.preview'))
let disposed = false
function clear() {
  if (preview.value?.src) URL.revokeObjectURL(preview.value.src)
  preview.value = undefined
}
onUnmounted(() => { disposed = true; clear() })
function open(download = false) {
  if (!allowed.value) return
  const no = props.requestNo
  void run(async () => {
    const result = await invoiceOriginal(no, preview.value?.file.versionNo)
    if (disposed || !allowed.value || no !== props.requestNo) return
    const { body, file } = result
    if (download) return saveDownload(body, file.fileName)
    const pdf = body.type === 'application/pdf' || /\.pdf$/i.test(file.fileName)
    preview.value = { ...result, src: pdf ? undefined : URL.createObjectURL(body) }
  })
}
</script>

<template>
  <button v-if="allowed" class="link-btn" :disabled="busy" @click="open()">发票查看</button>
  <template v-if="allowed && preview">
    <EditorDialog v-if="preview.src" size="xl" eyebrow="INVOICE IMAGE PREVIEW"
      :title="'发票图片 · ' + (preview.file.invoiceNo || requestNo)" @close="clear">
      <div class="invoice-view">
        <img :src="preview.src" :alt="'电子发票图片 · ' + (preview.file.invoiceNo || requestNo)" />
        <button class="btn btn-primary" :disabled="busy" @click="open(true)">下载发票图片</button>
      </div>
      <template #footer>
        <span class="dialog-footer-hint">数据取自用户维度的真实订单 / 售后 / 发票 / 合同记录</span>
        <button class="btn" @click="clear">关闭</button>
        <template v-if="can('orders')">
          <button v-for="no in orders" :key="no" class="btn" @click="$emit('order', no)">{{ orders.length > 1 ? no : '订单明细' }}</button>
        </template>
      </template>
    </EditorDialog>
    <InvoicePreview v-else :file="preview.body" :name="preview.file.fileName" pdf :downloading="busy" @close="clear" @download="open(true)" />
  </template>
</template>

<style scoped>
.invoice-view { display: grid; justify-items: center; gap: 14px; padding: 8px 0 4px; }
.invoice-view img { display: block; width: min(100%, 520px); max-height: 660px; object-fit: contain; border-radius: 12px; border: 1px solid var(--line-strong); background: white; box-shadow: 0 10px 30px rgba(30, 16, 70, .12); }
</style>
