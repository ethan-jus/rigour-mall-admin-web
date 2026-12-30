<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { formatCatalogTime } from '../api/catalogTime'
import { useToastError } from '../toast'
import { ApiError, saveDownload } from '../api/http'
import { safeFileUrl, type OrderLabels } from '../api/orderDisplay'
import { getContractTemplates, getOrderContract, getOrderContractTemplateReference, type OrderContract } from '../api/orderSettings'
import { hasGlobalPermission as can } from '../router'
import type { OrderDetail } from '../api/orders'
import { previewText } from './contractPreview'
import { useOrderRead } from './useOrderRead'
import OrderSignature from './OrderSignature.vue'
import EditorDialog from '../components/EditorDialog.vue'
import { contractCopyHtml, contractDocumentFacts, contractFacts, printContractCopy, readableContractBody, signatureEvidence, signedOriginal } from './orderContractCopy'

const props = defineProps<{
  orderNo: string
  labels: OrderLabels
  embedded?: boolean
  buyerName?: string | null
  detail?: OrderDetail
  allowExport?: boolean
}>()
const emit = defineEmits<{ close: [] }>()
const contract = ref<OrderContract>()
const busy = ref(false)
const error = ref('')
const contractRead = useOrderRead()
let requested = 0
const modalOpen = ref(!props.embedded)
const sealFailed = ref(false)
const printDocument = ref('')
const outputError = useToastError()
const printing = ref(false)
const printLabel = computed(() => printing.value ? '等待打印窗口结束…' : printDocument.value ? '准备打印…' : '打印 / 另存 PDF')
let frameTimer: ReturnType<typeof setTimeout> | undefined
const facts = computed(() => contract.value ? contractFacts(contract.value, props.labels) : [])
const summary = computed(() => facts.value.slice(1, 4).map(([label, value]) => label + '　' + value).join(' · '))
const showSignature = computed(() => contract.value?.status === 'SIGNED' && contract.value.hasSignature === true)
const original = computed(() => contract.value && signedOriginal(contract.value))
let finishPrint: (() => void) | undefined
const canViewSeal = computed(() => can('orders') && can('orders.contractTemplates'))
const sealUrl = computed(() => canViewSeal.value && !sealFailed.value ? safeFileUrl(contract.value?.sealUrl) : '')
const canRefreshContract = computed(() => {
  const current = contract.value
  if (!current) return false
  const refreshSeal = canViewSeal.value && (current.sealUnavailable || sealFailed.value || current.sealUrl)
  return !!(refreshSeal || current.signatureUrl || showSignature.value || current.contractFile)
})
const sealStatus = computed(() => {
  if (!canViewSeal.value) return '无权单独查看电子章图片'
  if (sealUrl.value) return '使用合同生成时留存的图片'
  if (contract.value?.sealUnavailable) return '本单电子章暂不可用，请刷新合同'
  if (sealFailed.value || contract.value?.sealUrl) return '加载失败，请刷新合同'
  return '未提供可查看的电子章'
})

// 参考模板与历史合同分别保存。参考内容不参与签署、原件查阅和副本输出。
const missingArchive = ref(false)
// 已签状态、签署时间及合同正文均不能证明图片或签署原件已归档。链接失效不等于缺档。
const missingEvidence = computed(() => contract.value?.status === 'SIGNED' &&
  contract.value.hasSignature === false && !contract.value.contractFile)
const needsReference = computed(() => !busy.value && (missingArchive.value || missingEvidence.value ||
  !!contract.value && !contract.value.content?.trim()))
const referenceBlock = computed(() => {
  if (!can('orders') || !can('orders.contractTemplates')) return '无权查看当前合同模板。'
  if (contract.value && !contract.value.templateCode?.trim()) return '历史合同未留存模板编码，无法查阅对应模板。'
  return ''
})
const referenceRead = useOrderRead()
const reference = ref<{
  templateCode: string
  title: string
  versionNo: number
  sellerName: string
  content: string
  sealUrl: string
  hasSeal: boolean
}>()
const referenceSealFailed = ref(false)
const referenceBusy = ref(false)
const referenceError = ref('')

function closeReference() {
  referenceRead.cancel()
  reference.value = undefined
  referenceSealFailed.value = false
  referenceError.value = ''
  referenceBusy.value = false
}

async function previewReference() {
  if (!needsReference.value || referenceBlock.value || referenceBusy.value || reference.value) return
  const orderNo = props.orderNo
  const archive = contract.value
  referenceBusy.value = true
  referenceError.value = ''
  try {
    const result = await referenceRead.load(async signal => {
      const source = archive ?? await getOrderContractTemplateReference(orderNo, signal)
      if (signal.aborted || props.orderNo !== orderNo || referenceBlock.value) return
      if (source?.orderNo !== orderNo || !source.templateCode?.trim()) {
        return { reason: '未查到与本单匹配的原始模板编码，无法预览。' }
      }
      const matches = (await getContractTemplates(signal)).filter(item => item.templateCode === source.templateCode)
      if (matches.length !== 1) return { reason: '无法唯一确定该订单原关联的合同模板。' }
      const { templateCode, title, active } = matches[0]
      if (active?.status !== 'ACTIVE' || !active.content?.trim() || !Number.isInteger(active.versionNo) || active.versionNo < 1) {
        return { reason: '该模板暂无可预览的生效版本。' }
      }
      return { preview: {
        templateCode, title, versionNo: active.versionNo, sellerName: active.sellerName || '瑞盖体育商城',
        content: previewText(active.content, matches[0].variables, { orderNo, archive, detail: props.detail }),
        sealUrl: safeFileUrl(active.sealUrl), hasSeal: !!(active.sealFileKey || active.sealUrl),
      } }
    })
    if (!result || props.orderNo !== orderNo || referenceBlock.value) return
    referenceBusy.value = false
    if (result.reason) referenceError.value = result.reason
    else reference.value = result.preview
  } catch (cause) {
    referenceBusy.value = false
    if (cause instanceof ApiError && cause.status === 404) referenceError.value = '未查到该订单原关联的合同模板。'
    else if (cause instanceof ApiError && cause.status === 403) referenceError.value = '无权查看当前合同模板。'
    else referenceError.value = '合同模板读取失败，请重试。'
  }
}

watch(referenceBlock, reason => {
  if (reason) closeReference()
})

const originalRead = useOrderRead()
let pendingOriginal: symbol | undefined
function cancelOriginal() {
  originalRead.cancel()
  pendingOriginal = undefined
}

// 私桶按附件交付。重新授权后直接触发浏览器下载，不预开空白标签。
async function openOriginal() {
  const saved = contract.value
  const key = saved?.contractFile?.file_key
  if (pendingOriginal || !saved || saved.status !== 'SIGNED' || !key || saved.orderNo !== props.orderNo || !can('orders')) return
  const request = Symbol()
  pendingOriginal = request
  outputError.value = ''
  try {
    const fresh = await originalRead.load(signal => getOrderContract(saved.orderNo, signal))
    if (pendingOriginal !== request) return
    const url = fresh && signedOriginal(fresh).url
    if (!fresh || !url || !can('orders') || saved !== contract.value || props.orderNo !== saved.orderNo ||
      fresh.orderNo !== saved.orderNo || fresh.contractNo !== saved.contractNo ||
      fresh.templateCode !== saved.templateCode || fresh.versionNo !== saved.versionNo ||
      fresh.contractFile?.file_key !== key) {
      outputError.value = '签署原件不可用或记录已变化，请刷新合同后重试。'
      return
    }
    const link = document.createElement('a')
    link.href = url
    link.download = saved.contractNo + '.pdf'
    link.referrerPolicy = 'no-referrer'
    link.rel = 'noreferrer noopener'
    link.click()
  } catch {
    if (pendingOriginal === request) outputError.value = '暂时无法读取签署原件，请核对权限后重试。'
  } finally {
    if (pendingOriginal === request) pendingOriginal = undefined
  }
}
watch(() => can('orders'), granted => { if (!granted) cancelOriginal() })

async function load() {
  cancelOriginal()
  closeReference()
  missingArchive.value = false
  const sequence = ++requested
  const orderNo = props.orderNo
  busy.value = true
  error.value = ''
  contract.value = undefined
  sealFailed.value = false
  // 打开订单会自动读取合同，缺失合同只在合同区提示，不干扰其他订单操作。
  try {
    const current = await contractRead.load(signal => getOrderContract(orderNo, signal))
    if (!current || sequence !== requested) return
    if (current.orderNo !== orderNo || !current.contractNo?.trim()) {
      error.value = '合同与当前订单不匹配，请重新打开。'
      return
    }
    contract.value = current
  } catch (cause) {
    if (sequence !== requested) return
    if (cause instanceof ApiError) {
      missingArchive.value = cause.status === 404
      error.value = cause.status === 404 && !cause.detail ? '未查到该订单的独立合同，请核对订单编号或合同权限。' : cause.message
    } else {
      error.value = cause instanceof TypeError ? '网络连接失败，请检查网络后重试。' : '合同读取失败，请重试。'
    }
  } finally {
    if (sequence === requested) busy.value = false
  }
}

function open() {
  modalOpen.value = true
  outputError.value = ''
  // 签署原件与电子章均是短期授权，重开弹窗须重新核对合同及访问权限。
  if (!busy.value) void load()
}

function close() {
  cancelOriginal()
  closeReference()
  modalOpen.value = false
  if (busy.value) {
    requested++
    contractRead.cancel()
    busy.value = false
  }
  if (!printing.value) resetPrint()
  outputError.value = ''
  if (!props.embedded) emit('close')
}

function output(action: 'download' | 'print') {
  if (!props.allowExport || reference.value || !contract.value?.content?.trim() || (action === 'print' && printDocument.value)) return
  outputError.value = ''
  try {
    const html = contractCopyHtml(props.orderNo, contract.value, props.labels)
    if (action === 'download') {
      saveDownload(new Blob([html], { type: 'text/html;charset=utf-8' }), '订单合同-' + contract.value.contractNo + '-留存副本.html')
    } else {
      printDocument.value = html
      frameTimer = setTimeout(() => {
        resetPrint()
        outputError.value = '打印文档加载超时，请重试或下载合同副本。'
      }, 10_000)
    }
  } catch (cause) {
    outputError.value = cause instanceof Error ? cause.message : '生成合同副本失败，请重试。'
  }
}

function resetPrint() {
  clearTimeout(frameTimer)
  printing.value = false
  printDocument.value = ''
  finishPrint = undefined
}

function printFrame(event: Event) {
  if (!props.allowExport || !printDocument.value || printing.value) return
  clearTimeout(frameTimer)
  printing.value = true
  const target = (event.currentTarget as HTMLIFrameElement).contentWindow
  try {
    if (!target) throw new Error()
    const finish = printContractCopy(target, resetPrint)
    if (printDocument.value) finishPrint = finish
  } catch {
    outputError.value = '无法启动打印，请下载合同副本后重试。'
    resetPrint()
  }
}

function cancelPrint() {
  finishPrint?.()
  resetPrint()
}

watch(() => props.allowExport, allowed => {
  if (!allowed) cancelPrint()
})
watch(() => props.orderNo, () => {
  cancelPrint()
  void load()
})
onBeforeUnmount(() => {
  cancelOriginal()
  requested++
  cancelPrint()
})
defineExpose({ open })
onMounted(load)
</script>

<template>
  <section v-if="embedded" class="contract-card" aria-label="账期合同">
    <header>
      <div>
        <span class="eyebrow">ORDER CREDIT CONTRACT</span>
        <h3>账期合同</h3>
        <p>查看与编辑共用此订单的独立合同记录</p>
      </div>
      <span v-if="contract && showSignature" class="signature-badge">{{ signatureEvidence(contract) }} · {{ original?.url ? '签署原件可查看' : '签署原件不可用' }}</span>
      <button v-else-if="original?.url" type="button" class="signature-badge" @click="openOriginal">查看签署原件 PDF</button>
      <span v-else-if="missingEvidence" class="signature-badge incomplete">签署原件缺档</span>
      <span v-else-if="contract" class="signature-badge">{{ original?.message }}</span>
    </header>
    <p v-if="busy" role="status">正在读取账期合同…</p>
    <p v-else-if="error" class="contract-error" role="alert">{{ error }} <button type="button" class="btn btn-sm" @click="load">重试</button></p>
    <template v-else-if="contract">
      <dl class="contract-facts">
        <div v-for="[label, value] in facts.slice(0, 4)" :key="label"><dt>{{ label }}</dt><dd>{{ value }}</dd></div>
        <div v-for="[label, value] in facts.slice(-2)" :key="label" class="contract-time"><dt>{{ label }}</dt><dd>{{ value }}</dd></div>
      </dl>
      <div v-if="showSignature || sealUrl" class="contract-evidence" :class="{ paired: showSignature && sealUrl }">
        <OrderSignature v-if="showSignature" @original="openOriginal" compact :contract="contract" :buyer-name="buyerName" />
        <div v-if="sealUrl" class="archived-seal">
          <strong>乙方电子章</strong>
          <img :src="sealUrl" alt="本单留存的乙方电子章" referrerpolicy="no-referrer" @error="sealFailed = true">
        </div>
      </div>
      <p v-if="canViewSeal && (contract.sealUnavailable || sealFailed)" class="archive-gap">{{ sealStatus }}</p>
      <p v-if="missingEvidence" class="archive-gap">本单有签署记录，未留存签署原件及可核验的手签图片。</p>
      <div class="contract-actions">
        <button type="button" class="btn btn-soft" @click="open">查看合同</button>
        <template v-if="allowExport && contract.content?.trim()">
          <button type="button" class="btn" title="下载合同副本，签名与电子章请核对签署原件" @click="output('download')">下载合同 HTML</button>
          <button type="button" class="btn" title="打印合同副本" :disabled="!!printDocument" @click="output('print')">{{ printLabel }}</button>
        </template>
      </div>
    </template>
    <button v-else type="button" class="btn btn-sm" @click="load">重新加载合同</button>
    <div v-if="needsReference && !modalOpen && !reference" class="reference-entry">
      <span v-if="referenceBlock">{{ referenceBlock }}</span>
      <template v-else>
        <span v-if="referenceError" class="contract-error" role="alert">{{ referenceError }}</span>
        <button type="button" class="btn btn-soft" :disabled="referenceBusy" @click="previewReference">
          {{ referenceBusy ? '正在读取模板…' : '查看当前模板（仅供参考）' }}
        </button>
      </template>
    </div>
  </section>

  <EditorDialog v-if="modalOpen && !reference" :title="contract ? '账期采购合同 · ' + contract.contractNo : '电子合同'"
    eyebrow="ORDER CONTRACT · 订单独立留存" :description="'关联订单　' + orderNo" size="xl" @close="close">
    <p v-if="busy" role="status">正在读取电子合同…</p>
    <p v-else-if="error" class="contract-error" role="alert">{{ error }} <button type="button" class="btn btn-sm" @click="load">重试</button></p>
    <template v-else-if="contract">
      <div class="contract-notice">
        <strong>订单合同留存副本 · {{ contract.contractNo }}</strong>
        <p>{{ summary }}</p>
        <p>{{ contract.content?.trim() ? '正文按下单时保存的模板版本展示' : '未留存合同正文' }}，签名及电子章请以签署原件为准。</p>
        <p v-if="missingEvidence" class="archive-gap">签署原件缺档，本单未留存可核验的手签图片。</p>
        <p>乙方电子章图片　{{ sealStatus }}</p>
        <div class="contract-files">
          <button v-if="original?.url" type="button" class="btn btn-primary btn-sm" @click="openOriginal">查看签署原件 PDF</button>
          <span v-if="original?.url">核对本单权限后下载 PDF，请在浏览器下载记录中查看。</span>
          <span v-else-if="!showSignature && !missingEvidence">{{ original?.message }}</span>
          <button v-if="canRefreshContract" type="button" class="btn btn-sm" @click="load">刷新合同</button>
        </div>
      </div>
      <article class="contract-document">
        <h3>{{ contract.title || '账期采购合同' }}</h3>
        <dl class="contract-facts document-facts">
          <div v-for="[label, value] in contractDocumentFacts(contract, props.labels)" :key="label"><dt>{{ label }}</dt><dd>{{ value }}</dd></div>
        </dl>
        <div class="contract-parties">
          <div><small>甲方（采购方）</small><strong>{{ contract.partyAName || '未留存名称' }}</strong></div>
          <div><small>乙方（供货方）</small><strong>{{ contract.partyBName || '未留存名称' }}</strong></div>
        </div>
        <p v-if="contract.unresolvedVariables?.length" class="archive-gap">正文为关联历史模板参考，缺失信息已标注。</p>
        <div v-if="contract.content?.trim()" class="contract-body">{{ readableContractBody(contract) }}</div>
        <p v-else>未留存合同正文。</p>
        <div class="contract-signature">
          <div>
            <strong>甲方签署</strong>
            <p v-if="contract.signerName">签署人　{{ contract.signerName }}</p>
            <p>签署时间　{{ formatCatalogTime(contract.signedAt) }}</p>
          </div>
          <div><strong>乙方电子章</strong>
            <img v-if="sealUrl" :src="sealUrl" alt="下单时留存的乙方电子章" referrerpolicy="no-referrer" @error="sealFailed = true">
            <p v-else>{{ sealStatus }}</p>
          </div>
        </div>
      </article>
      <OrderSignature v-if="showSignature" @original="openOriginal" :contract="contract" :buyer-name="buyerName" />
    </template>
    <div v-if="needsReference" class="reference-entry">
      <span v-if="referenceBlock">{{ referenceBlock }}</span>
      <template v-else>
        <span v-if="referenceError" class="contract-error" role="alert">{{ referenceError }}</span>
        <button type="button" class="btn btn-soft" :disabled="referenceBusy" @click="previewReference">
          {{ referenceBusy ? '正在读取模板…' : '查看当前模板（仅供参考）' }}
        </button>
      </template>
    </div>
    <template #footer>
      <small class="contract-note">合同副本仅供查阅，签名及电子章以签署原件为准。</small>
      <button class="btn" type="button" @click="close">{{ embedded ? '返回订单' : '关闭' }}</button>
      <template v-if="allowExport && contract?.content?.trim()">
        <button type="button" class="btn" @click="output('download')">下载合同 HTML</button>
        <button type="button" class="btn" :disabled="!!printDocument" @click="output('print')">{{ printLabel }}</button>
      </template>
    </template>
  </EditorDialog>
  <EditorDialog v-if="reference && !referenceBlock" class="reference-preview" title="当前模板预览 · 仅供参考"
    eyebrow="ORDER CONTRACT · 当前生效模板" :description="'关联订单　' + orderNo" size="xl" @close="closeReference">
    <div class="contract-notice">
      <strong>当前生效模板及电子章仅供参考，不能作为订单合同或签署凭据。</strong>
      <p>模板 {{ reference.templateCode }} · 当前生效版本 第 {{ reference.versionNo }} 版</p>
    </div>
    <article class="contract-document">
      <h3>{{ reference.title }}</h3>
      <dl class="contract-facts document-facts">
        <div><dt>原合同编号</dt><dd>{{ contract?.contractNo || '未留存' }}</dd></div>
        <div><dt>关联订单</dt><dd>{{ orderNo }}</dd></div>
        <div><dt>模板 / 版本</dt><dd>{{ reference.templateCode }} · V{{ reference.versionNo }}</dd></div>
        <div><dt>原账期天数</dt><dd>{{ contract?.creditDays ? contract.creditDays + ' 天' : '未留存' }}</dd></div>
      </dl>
      <div class="contract-parties">
        <div><small>甲方（采购方）</small><strong>{{ contract?.partyAName || '未留存名称' }}</strong></div>
        <div><small>乙方（供货方）</small><strong>{{ reference.sellerName }}</strong></div>
      </div>
      <div class="contract-body">{{ reference.content }}</div>
      <div class="contract-signature">
        <div><strong>甲方签署</strong><p>模板预览</p></div>
        <div><strong>乙方电子章</strong>
          <img v-if="reference.sealUrl && !referenceSealFailed" :src="reference.sealUrl"
            alt="当前模板电子章，仅供参考" referrerpolicy="no-referrer" @error="referenceSealFailed = true">
          <p v-else>{{ reference.hasSeal ? '已配置，预览暂不可用' : '未配置电子章' }}</p>
        </div>
      </div>
    </article>
    <template #footer>
      <small class="contract-note">仅供查阅，不生成或补签历史合同。</small>
      <button class="btn" type="button" @click="closeReference">{{ modalOpen ? '返回合同' : '返回订单' }}</button>
    </template>
  </EditorDialog>
  <iframe v-if="printDocument && allowExport" title="打印合同留存副本" :srcdoc="printDocument"
    class="contract-print" sandbox="allow-same-origin allow-modals" aria-hidden="true" @load="printFrame"></iframe>
</template>

<style scoped>
.contract-card { margin: 4px 0 8px; box-shadow: 0 5px 20px #31306405; min-width: 0; border-radius: 12px; border: 1px solid var(--line); padding: 20px 22px; background: linear-gradient(115deg,var(--surface),var(--brand-soft)); }
.contract-card header, .contract-actions, .contract-files { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; justify-content: space-between; }
.contract-card header { align-items: flex-start; gap: 16px; }
.contract-card header p { color: var(--text-3); font-size: 11px; margin: 0; line-height: 1.8; }
.signature-badge { font-size: 11px; padding: 5px 9px; line-height: 1.7; border-radius: 6px; border: 1px solid var(--line-strong); color: var(--brand); background: var(--brand-soft); font-weight: 600; }
.contract-card h3 { margin: 5px 0; font-size: 17px; }
.contract-card .eyebrow { font-size: 10px; color: var(--brand); letter-spacing: .16em; }
.contract-facts { display: grid; grid-template-columns: 1.2fr 1.5fr .65fr .9fr; gap: 14px; margin: 20px 0 0; padding: 15px 0; border-block: 1px solid var(--line); }
.contract-facts > div { min-width: 0; }
.contract-time { grid-column: span 2; }
.contract-facts dt { font-size: 10px; color: var(--text-3); }
.contract-facts dd { margin: 6px 0 0; overflow-wrap: anywhere; font-size: 12px; line-height: 1.7; }
.signature-badge.incomplete, .contract-notice .archive-gap, .archive-gap { color: var(--warning-ink, #925309); }
.signature-badge.incomplete { background: #f6e4be38; border-color: #d4b26f55; }
.archive-gap { margin: 12px 0 0; font-size: 11px; line-height: 1.9; }
.contract-evidence.paired { display: grid; grid-template-columns: minmax(0,1fr) minmax(170px,.35fr); gap: 12px; }
.archived-seal { margin-top: 14px; padding: 13px 15px; background: var(--surface); border: 1px solid var(--line); border-radius: 9px; display: flex; align-items: center; gap: 12px; font-size: 13px; }
.archived-seal img { width: 96px; height: 96px; object-fit: contain; }
.contract-signature { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 14px; border-top: 1px dashed var(--line-strong); padding-top: 14px; margin-top: 16px; overflow-wrap: anywhere; }
.contract-signature p, .contract-notice p { margin: 6px 0; font-size: 11px; color: var(--text-2); }

.contract-signature img { display: block; width: 140px; max-width: 100%; height: 140px; margin-top: 6px; object-fit: contain; object-position: left center; }
.contract-files { justify-content: flex-start; font-size: 12px; }
.contract-actions { justify-content: flex-end; margin-top: 16px; }
.contract-actions button { font-size: 11px; }
.reference-entry { margin-top: 12px; display: flex; align-items: center; flex-wrap: wrap; justify-content: flex-end; gap: 8px; font-size: 12px; color: var(--text-2); }
@media print { .reference-preview { display: none !important; } }
.contract-error { color: var(--danger); overflow-wrap: anywhere; }
.contract-notice { padding: 15px 18px; margin-bottom: 18px; background: var(--brand-soft); border: 1px solid var(--line); border-radius: 8px; overflow-wrap: anywhere; }
.contract-notice strong { display: block; font-size: 13px; line-height: 1.9; }
.contract-notice p { line-height: 1.9; }
.contract-document { border: 1px solid var(--line); border-radius: 8px; padding: 44px 52px; background: var(--surface); color: var(--text-2); font-size: 11.5px; line-height: 1.85; }
.contract-document strong, .document-facts dd, .contract-document h3 { color: var(--text-1); }
.contract-note { margin-right: auto; color: var(--text-3); font-size: 11px; }
.document-facts { grid-template-columns: repeat(2,minmax(0,1fr)); gap: 3px 16px; margin-top: 10px; padding: 0 0 10px; border-top: 0; border-bottom: 2px solid var(--line-strong); }
.document-facts > div { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; }
.document-facts dd { margin: 0; font-size: 11px; }
.contract-parties { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); margin: 12px 0; gap: 12px; }
.contract-parties > div { background: var(--surface-2); display: grid; gap: 4px; font-size: 12.5px; border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; overflow-wrap: anywhere; }
.contract-parties small { color: var(--text-3); font-size: 10px; }
.contract-document h3 { font-size: 16px; line-height: 1.85; text-align: center; margin: 0; overflow-wrap: anywhere; }
.contract-body { margin: 20px 0; overflow-wrap: anywhere; white-space: pre-wrap; line-height: 1.9; }
.contract-print { position: fixed; left: -10000px; top: 0; width: 800px; height: 1000px; border: none; pointer-events: none; }
@media (max-width: 1024px) {
  .contract-evidence.paired { grid-template-columns: minmax(0,1fr); gap: 0; }
}
@media (max-width: 800px) {
  .contract-card, .contract-document { padding: 14px; }
  .contract-facts { grid-template-columns: repeat(2, minmax(0,1fr)); }
  .contract-signature, .contract-evidence.paired { grid-template-columns: minmax(0,1fr); }
  .contract-actions { justify-content: flex-start; }
  .contract-note { flex-basis: 100%; }
}
</style>
