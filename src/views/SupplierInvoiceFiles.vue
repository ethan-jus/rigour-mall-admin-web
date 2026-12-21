<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { formatCatalogTime } from '../api/catalogTime'
import { getInvoice, invoiceText, supplierInvoiceVersions } from '../api/invoices'
import type { Payable } from '../api/ledgers'
import { hasGlobalPermission as can } from '../router'
import InvoiceFileActions from './InvoiceFileActions.vue'

const props = defineProps<{
  payable: Pick<Payable, 'payableNo' | 'invoiceRequestNo' | 'invoiceStatus' | 'version'>
  compact?: boolean
}>()
const allowed = computed(() => can('payables') && can('invoiceDone') && can('invoiceDone.preview'))
const versions = shallowRef<ReturnType<typeof supplierInvoiceVersions>>()
const loading = ref(false)
const error = ref('')
let generation = 0

function reset() {
  generation++
  versions.value = undefined
  loading.value = false
  error.value = ''
}

async function load() {
  reset()
  const { payableNo, invoiceRequestNo, invoiceStatus, version } = props.payable
  if (!allowed.value || invoiceStatus !== 'ISSUED') return
  if (!payableNo || payableNo !== invoiceRequestNo) {
    error.value = '发票与供应商账款关联异常，请刷新账款。'
    return
  }
  const request = generation
  loading.value = true
  try {
    const detail = await getInvoice(payableNo)
    if (request !== generation || !allowed.value) return
    if (detail.version !== version) throw new Error('账款已变化，请重新打开后查看发票。')
    versions.value = supplierInvoiceVersions(detail, payableNo)
  } catch (cause) {
    if (request !== generation || !allowed.value) return
    error.value = cause instanceof Error && !(cause instanceof TypeError || cause instanceof SyntaxError)
      ? cause.message : '发票原件读取失败，请重试。'
  } finally {
    if (request === generation) loading.value = false
  }
}

onMounted(load)
watch([allowed, () => props.payable.payableNo, () => props.payable.invoiceRequestNo,
  () => props.payable.invoiceStatus, () => props.payable.version], load, { flush: 'sync' })
onBeforeUnmount(reset)
</script>

<template>
  <template v-if="allowed">
    <component :is="compact ? 'p' : 'div'" :class="{ compact }">
      <dt v-if="!compact">当前文件</dt>
      <component :is="compact ? 'span' : 'dd'">
        <span v-if="loading" role="status">正在读取发票原件…</span>
        <span v-else-if="error" role="alert">{{ error }} <button type="button" class="link-btn" @click="load">重试</button></span>
        <template v-else-if="versions">
          <span v-if="compact">当前文件　</span>{{ invoiceText(versions.current.fileName) }}
          <div v-if="!compact" class="file-actions">
            <InvoiceFileActions :request-no="payable.payableNo" :payable-no="payable.payableNo" :version-no="versions.current.versionNo" />
          </div>
        </template>
        <template v-else>{{ payable.invoiceStatus === 'ISSUED' ? '未留存发票原件' : '未上传' }}</template>
      </component>
    </component>
    <template v-if="!compact && versions">
      <div><dt>上传人</dt><dd>{{ invoiceText(versions.current.uploadedByName) }}</dd></div>
      <div><dt>上传时间</dt><dd>{{ invoiceText(formatCatalogTime(versions.current.uploadedAt)) }}</dd></div>
      <div><dt>附件记录版本</dt><dd>V{{ versions.current.versionNo }}</dd></div>
      <div v-if="versions.history.length" class="history">
        <dt>附件历史</dt>
        <dd>
          <details>
            <summary>发票附件与登记历史（{{ versions.history.length }} 条）</summary>
            <article v-for="{ file, successor } in versions.history" :key="file.versionNo">
              <strong>原文件 · V{{ file.versionNo }} · {{ invoiceText(file.fileName) }}</strong>
              <span>原发票号码 {{ invoiceText(file.invoiceNo) }} · 原开票日期 {{ invoiceText(formatCatalogTime(file.issuedAt).slice(0, 10)) }}</span>
              <span>上传人 {{ invoiceText(file.uploadedByName) }} · 上传时间 {{ invoiceText(formatCatalogTime(file.uploadedAt)) }}</span>
              <span>替换时间 {{ invoiceText(formatCatalogTime(successor?.uploadedAt)) }} · 操作人 {{ invoiceText(successor?.uploadedByName) }}</span>
              <div class="file-actions">
                <InvoiceFileActions :request-no="payable.payableNo" :payable-no="payable.payableNo" :version-no="file.versionNo" />
              </div>
            </article>
          </details>
        </dd>
      </div>
    </template>
  </template>
</template>

<style scoped>
.ledger-detail .facts > div { min-width: 0; background: var(--surface); padding: 12px 15px; }
dt { color: var(--text-3); font-size: 12px; }
dd { margin: 7px 0 0; line-height: 1.8; overflow-wrap: anywhere; }
.compact { margin: 0; color: var(--text-2); font-size: 13px; overflow-wrap: anywhere; }
.file-actions { display: flex; gap: 10px; flex-wrap: wrap; }
.history { grid-column: 1 / -1; }
summary { cursor: pointer; color: var(--brand); }
article { display: grid; gap: 4px; margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--line); }
article span { color: var(--text-2); font-size: 12px; }
[role='alert'] { color: var(--danger); }
</style>
