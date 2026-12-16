<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ApiError, saveDownload } from '../api/http'
import { chipTone, safeFileUrl, statusText, type OrderLabels } from '../api/orderDisplay'
import { getOrderContract, type OrderContract } from '../api/orderSettings'
import EditorDialog from '../components/EditorDialog.vue'
import { useTask } from '../task'
import { contractCopyHtml, contractFacts } from './orderContractCopy'

const props = defineProps<{
  orderNo: string
  labels: OrderLabels
  embedded?: boolean
  buyerName?: string | null
  allowExport?: boolean
}>()
const emit = defineEmits<{ close: [] }>()
const contract = ref<OrderContract>()
const { busy, error, run } = useTask()
const modalOpen = ref(!props.embedded)
const sealFailed = ref(false)
const printDocument = ref('')
const outputError = ref('')
const facts = computed(() => contract.value ? contractFacts(contract.value, props.labels) : [])
const originalUrl = computed(() => contract.value?.status === 'SIGNED' ? safeFileUrl(contract.value.contractFile?.url) : '')
const sealUrl = computed(() => !sealFailed.value && safeFileUrl(contract.value?.sealUrl))
const signatureStatus = computed(() => statusText(props.labels.contractStatus, contract.value?.status))

function load() {
  return run(async () => {
    try {
      contract.value = undefined
      sealFailed.value = false
      const current = await getOrderContract(props.orderNo)
      if (current.orderNo !== props.orderNo || !current.contractNo) throw new Error('合同与当前订单不匹配，请重新打开')
      contract.value = current
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 404) throw new Error('未查到该订单的独立合同，请核对订单编号或合同权限。')
      throw cause
    }
  })
}

function open() {
  modalOpen.value = true
  outputError.value = ''
  if (!contract.value && !busy.value) void load()
}

function close() {
  modalOpen.value = false
  outputError.value = ''
  if (!props.embedded) emit('close')
}

function output(action: 'download' | 'print') {
  if (!props.allowExport || !contract.value) return
  outputError.value = ''
  try {
    const html = contractCopyHtml(props.orderNo, contract.value, props.labels)
    if (action === 'download') {
      saveDownload(new Blob([html], { type: 'text/html;charset=utf-8' }), '订单合同-' + contract.value.contractNo + '-留存副本.html')
    } else {
      printDocument.value = html
    }
  } catch (cause) {
    outputError.value = cause instanceof Error ? cause.message : '生成合同副本失败，请重试。'
  }
}

function printFrame(event: Event) {
  if (!props.allowExport || !printDocument.value) return
  const target = (event.currentTarget as HTMLIFrameElement).contentWindow
  try {
    if (!target) throw new Error()
    target.print()
  } catch {
    outputError.value = '无法启动打印，请下载合同副本后重试。'
  } finally {
    printDocument.value = ''
  }
}

defineExpose({ open })
onMounted(load)
</script>

<template>
  <section v-if="embedded" class="contract-card" aria-label="账期合同">
    <header>
      <div>
        <span class="eyebrow">ORDER CREDIT CONTRACT</span>
        <h3>账期合同</h3>
      </div>
      <span v-if="contract" class="chip" :class="chipTone(contract.status)">{{ signatureStatus }}</span>
    </header>
    <p v-if="busy" role="status">正在读取账期合同…</p>
    <p v-else-if="error" class="contract-error" role="alert">{{ error }} <button type="button" class="btn btn-sm" @click="load">重试</button></p>
    <template v-else-if="contract">
      <dl class="contract-facts">
        <div v-for="[label, value] in facts.slice(0, 4)" :key="label"><dt>{{ label }}</dt><dd>{{ value }}</dd></div>
      </dl>
      <div class="contract-signature">
        <div>
          <strong>甲方手写签名</strong>
          <p>订单用户　{{ buyerName || '—' }}</p>
        </div>
        <span>{{ originalUrl ? '签名请查阅合同原件' : '尚未提供签署原件' }}</span>
      </div>
      <div class="contract-actions">
        <button type="button" class="btn btn-soft" @click="open">查看合同</button>
        <template v-if="allowExport">
          <button type="button" class="btn" :disabled="!contract.content?.trim()" @click="output('download')">下载合同 HTML</button>
          <button type="button" class="btn" :disabled="!contract.content?.trim() || !!printDocument" @click="output('print')">打印 / 另存 PDF</button>
        </template>
      </div>
      <p v-if="outputError && !modalOpen" class="contract-error" role="alert">{{ outputError }}</p>
    </template>
  </section>

  <EditorDialog v-if="modalOpen" :title="contract ? '账期采购合同 · ' + contract.contractNo : '电子合同'"
    eyebrow="ORDER CONTRACT · 订单独立留存" :description="'关联订单　' + orderNo" size="xl" @close="close">
    <p v-if="busy" role="status">正在读取电子合同…</p>
    <p v-else-if="error" class="contract-error" role="alert">{{ error }} <button type="button" class="btn btn-sm" @click="load">重试</button></p>
    <template v-else-if="contract">
      <div class="contract-notice">
        <b>订单合同留存副本</b>
        <p>正文按下单时保存的模板版本展示，签名及电子章请以签署原件为准。</p>
        <p v-if="contract.unresolvedVariables?.length">未留存字段　{{ contract.unresolvedVariables.join('、') }}</p>
        <a v-if="originalUrl" :href="originalUrl" class="btn btn-sm" target="_blank" rel="noopener noreferrer">电子合同文件</a>
      </div>
      <article class="contract-document">
        <h3>{{ contract.title || '账期采购合同' }}</h3>
        <dl class="contract-facts">
          <div v-for="[label, value] in facts" :key="label"><dt>{{ label }}</dt><dd>{{ value }}</dd></div>
        </dl>
        <div v-if="contract.content?.trim()" class="contract-body">{{ contract.content }}</div>
        <p v-else>未留存合同正文。</p>
        <div class="contract-signature">
          <div><strong>甲方手写签名</strong><p>{{ originalUrl ? '请查阅合同原件' : '尚未提供签署原件' }}</p></div>
          <div><strong>乙方电子章</strong>
            <img v-if="sealUrl" :src="sealUrl" alt="下单时留存的乙方电子章" referrerpolicy="no-referrer" @error="sealFailed = true">
            <p v-else>{{ sealFailed ? '加载失败，请重新打开合同' : '未提供' }}</p>
          </div>
        </div>
      </article>
    </template>
    <template #footer>
      <span v-if="outputError" class="contract-error" role="alert">{{ outputError }}</span>
      <button class="btn" type="button" @click="close">{{ embedded ? '返回订单' : '关闭' }}</button>
      <template v-if="allowExport && contract">
        <button type="button" class="btn" :disabled="!contract.content?.trim()" @click="output('download')">下载合同 HTML</button>
        <button type="button" class="btn btn-primary" :disabled="!contract.content?.trim() || !!printDocument" @click="output('print')">打印 / 另存 PDF</button>
      </template>
    </template>
  </EditorDialog>
  <iframe v-if="printDocument && allowExport" title="打印合同留存副本" :srcdoc="printDocument"
    class="contract-print" sandbox="allow-same-origin allow-modals" aria-hidden="true" @load="printFrame"></iframe>
</template>

<style scoped>
.contract-card { min-width: 0; border-radius: 12px; border: 1px solid var(--line); padding: 20px 22px; background: linear-gradient(115deg,var(--surface),var(--brand-soft)); }
.contract-card header, .contract-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; justify-content: space-between; }
.contract-card h3 { margin: 5px 0; font-size: 17px; }
.contract-card .eyebrow { font-size: 10px; color: var(--brand); letter-spacing: .16em; }
.contract-facts { display: grid; grid-template-columns: 1.2fr 1.5fr .65fr .9fr; gap: 14px; margin: 16px 0; padding: 15px 0; border-block: 1px solid var(--line); }
.contract-facts > div { min-width: 0; }
.contract-facts dt { font-size: 10px; color: var(--text-3); }
.contract-facts dd { margin: 6px 0 0; overflow-wrap: anywhere; font-size: 12px; line-height: 1.7; }
.contract-signature { display: grid; grid-template-columns: minmax(0,.8fr) minmax(0,1.5fr); gap: 14px; align-items: center; border: 1px solid var(--line); padding: 13px 15px; background: var(--surface); border-radius: 9px; overflow-wrap: anywhere; }
.contract-signature p, .contract-notice p { margin: 6px 0; font-size: 11px; color: var(--text-2); }
.contract-signature > span { border: 1px dashed var(--line-strong); border-radius: 6px; background: var(--surface-2); color: var(--text-3); padding: 20px 12px; font-size: 11px; }
.contract-signature img { display: block; width: 126px; max-width: 100%; height: 126px; object-fit: contain; }
.contract-actions { justify-content: flex-end; margin-top: 16px; }
.contract-actions button { font-size: 11px; }
.contract-error { color: var(--danger); overflow-wrap: anywhere; }
.contract-notice { padding: 15px 18px; margin-bottom: 18px; background: var(--brand-soft); border: 1px solid var(--line); border-radius: 8px; overflow-wrap: anywhere; }
.contract-document { border: 1px solid var(--line); border-radius: 8px; padding: 24px 28px; background: var(--surface); }
.contract-document h3 { text-align: center; margin: 0; overflow-wrap: anywhere; }
.contract-body { margin: 20px 0; overflow-wrap: anywhere; white-space: pre-wrap; line-height: 1.9; }
.contract-print { position: fixed; left: -10000px; top: 0; width: 800px; height: 1000px; border: none; pointer-events: none; }
@media (max-width: 800px) {
  .contract-card, .contract-document { padding: 14px; }
  .contract-facts { grid-template-columns: repeat(2, minmax(0,1fr)); }
  .contract-signature { grid-template-columns: minmax(0,1fr); }
}
</style>
