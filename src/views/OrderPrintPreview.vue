<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, shallowRef } from 'vue'
import EditorDialog from '../components/EditorDialog.vue'
import OrderPrintSheet from './OrderPrintSheet.vue'
import sheetStyle from './orderPrintSheet.css?inline'
import type { printFields } from './orderPrint'

const props = defineProps<{ fields: ReturnType<typeof printFields> }>()
defineEmits<{ close: [] }>()
const body = shallowRef<HTMLElement>()
const ready = ref(false)
const printing = ref(false)
const error = ref('')
let release: ReturnType<typeof setTimeout> | undefined

// srcdoc 仅包含固定文档框架。订单内容由 Vue 作为文本渲染，打印时不带后台弹窗和页面附加节点。
const shell = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<style>body{margin:0;background:white;color:#222;font-family:sans-serif}*{box-sizing:border-box}
@page{size:A4;margin:14mm}${sheetStyle}</style></head><body></body></html>`

async function prepare(event: Event) {
  const doc = (event.currentTarget as HTMLIFrameElement).contentDocument
  if (!doc?.body) {
    error.value = '无法打开打印预览，请返回订单后重试。'
    return
  }
  doc.title = props.fields.title
  body.value = doc.body
  await nextTick()
  ready.value = true
}

function print() {
  if (!ready.value || printing.value) return
  const target = body.value?.ownerDocument.defaultView
  if (!target || !body.value?.querySelector('.order-sheet')) {
    error.value = '打印预览已失效，请返回订单后重试。'
    return
  }
  printing.value = true
  error.value = ''
  try {
    target.focus()
    target.print()
    // 部分浏览器可能在打印窗口关闭前就返回。预览保留至用户主动关闭。
    release = setTimeout(() => { printing.value = false }, 500)
  } catch {
    printing.value = false
    error.value = '浏览器未能启动打印，请检查打印设置后重试。'
  }
}

onBeforeUnmount(() => clearTimeout(release))
</script>

<template>
  <EditorDialog title="订单打印预览" size="lg" @close="$emit('close')">
    <p v-if="error" role="alert">{{ error }}</p>
    <iframe class="print-preview" title="销售订单打印内容" sandbox="allow-same-origin allow-modals"
      :srcdoc="shell" @load="prepare"></iframe>
    <Teleport v-if="body" :to="body">
      <OrderPrintSheet :fields="fields" />
    </Teleport>
    <template #footer>
      <button class="btn" type="button" @click="$emit('close')">返回订单</button>
      <button class="btn btn-primary" type="button" :disabled="!ready || printing" @click="print">
        {{ !ready ? '正在准备预览…' : printing ? '正在打开打印…' : '打印 / 另存为 PDF' }}
      </button>
    </template>
  </EditorDialog>
  <Teleport to="body">
    <OrderPrintSheet class="order-print-root" :fields="fields" />
  </Teleport>
</template>

<style scoped>
.print-preview { display: block; width: 100%; height: min(58dvh, 620px); border: 0; background: white; }
[role="alert"] { margin: 0 0 8px; color: var(--danger); }
</style>
