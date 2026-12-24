<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { formatCatalogTime } from '../api/catalogTime'
import { dictLabel, loadDicts } from '../api/dicts'
import { ApiError } from '../api/http'
import {
  canOperateInvoice, invoiceTaxLabel, invoiceTaxOptions, invoiceText, getInvoice, invoiceLabels, invoiceWriter, loadInvoiceLabels,
  invoiceOrderNo, invoiceOrderText, invoicePayableNo, type InvoiceDetail, type InvoiceEdit, type InvoiceLabels, type InvoiceStage,
} from '../api/invoices'
import { canUploadPayableInvoice, statusGroup, type Payable } from '../api/ledgers'
import { statusText } from '../api/orderDisplay'
import { formatFinanceAmount } from '../api/financeMoney'
import EditorDialog from '../components/EditorDialog.vue'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'
import InvoiceFileActions from './InvoiceFileActions.vue'
import InvoiceFilePicker from './InvoiceFilePicker.vue'
import SupplierInvoiceFiles from './SupplierInvoiceFiles.vue'

const props = withDefaults(defineProps<{
  requestNo?: string
  businessType?: InvoiceDetail['businessType']
  stage?: InvoiceStage
  labels?: InvoiceLabels
  payable?: Payable
  mode?: 'view' | 'edit' | 'upload' | 'delete'
}>(), { mode: 'view' })
const emit = defineEmits<{ close: []; saved: [] }>()
const labels = shallowRef(props.labels ?? invoiceLabels({}))
const row = shallowRef<InvoiceDetail>()
const edit = ref<InvoiceEdit>()
const invoiceNo = ref(props.payable?.invoiceNo ?? '')
const issuedAt = ref(props.payable?.invoiceIssuedAt ? formatCatalogTime(props.payable.invoiceIssuedAt).slice(0, 10) : '')
const file = shallowRef<File>()
const paymentStatus = ref('')
const writer = invoiceWriter()
const load = useTask()
const action = useTask()
const stale = ref(false)
const replacing = computed(() => (props.payable?.invoiceStatus ?? row.value?.status) === 'ISSUED')
const description = computed(() => {
  if (!allowed.value) return
  if (props.mode === 'edit') return '修改后点击「保存修改」，列表即时更新。'
  if (props.mode !== 'upload') return
  return props.payable
    ? '上传供应商开具的1张发票图片，支持JPG、PNG、WebP，每张不超过8MB。'
    : '上传已开具的真实发票原件。支持1个PDF（≤20MB）或JPG、PNG、WebP图片（≤8MB）。'
})
const name = computed(() => {
  if (props.payable) return replacing.value ? '替换供应商发票原件' : '上传供应商发票'
  if (props.mode === 'upload') return replacing.value ? '替换发票原件' : '上传发票'
  return { view: '发票详情', edit: '编辑发票申请', delete: '删除发票申请' }[props.mode]
})
const allowed = computed(() => {
  if (props.payable) return props.mode === 'upload' && canUploadPayableInvoice(props.payable, can)
  if (!row.value) return false
  const entry = row.value
  switch (props.mode) {
    case 'view': return entry.status === 'ISSUED' ? can('invoiceDone') : entry.status === 'PENDING' && can('invoicePending')
    case 'edit': return canOperateInvoice(entry, 'invoicePending.edit', can)
    case 'delete': return canOperateInvoice(entry, 'invoicePending.delete', can)
    case 'upload': return canOperateInvoice(entry, replacing.value ? 'invoiceDone.replace' : 'invoicePending.issue', can)
  }
})
const viewing = computed(() => props.mode === 'view' && !props.payable)
const relationWarning = computed(() => {
  const entry = row.value
  if (props.payable || !entry) return ''
  if (!can(entry.status === 'ISSUED' ? 'invoiceDone' : 'invoicePending')) return ''
  if (entry.businessType === 'SUPPLIER_PAYABLE') return invoicePayableNo(entry) ? '' : '供应商账款关联异常，请返回列表核对。'
  if (invoiceOrderNo(entry)) return ''
  return '历史关联异常，每张商户发票只能关联一笔有效订单，请核对原申请。'
})
const showFiles = ref(false)
const canReadFiles = computed(() => !!row.value && canOperateInvoice(row.value, 'invoiceDone.preview', can))
const canPreview = computed(() => canReadFiles.value && !!row.value?.files?.length)
const currentFile = computed(() => {
  const current = canPreview.value ? row.value?.files.filter(item => item.current) : undefined
  return current?.length === 1 ? current[0] : undefined
})
const heading = computed(() => {
  const entry = row.value
  if (props.mode === 'delete') return '删除确认'
  if (props.mode === 'edit') return '编辑 · 待开票列表'
  if (viewing.value && entry && allowed.value) return '查看 · ' + (entry.title?.trim() || entry.applicant || entry.requestNo)
  return name.value + ' · ' + (props.payable?.payableNo ?? props.requestNo)
})
const eyebrow = computed(() => {
  if (props.payable) return 'SUPPLIER INVOICE · 单张发票'
  if (props.mode === 'upload') return 'INVOICE ORIGINAL · PDF / IMAGE'
  const page = (props.stage ?? row.value?.status) === 'ISSUED' ? '已开票列表' : '待开票列表'
  if (viewing.value) return 'RECORD DETAIL · ' + page
  return props.mode === 'edit' ? 'EDIT RECORD' : 'DELETE CONFIRMATION'
})
const facts = computed(() => {
  const p = props.payable
  if (p) return [
    ['账款编号', p.payableNo], ['供应商', p.supplierName],
    ['关联账款金额', formatFinanceAmount(p.amount)], ['付款状态', paymentStatus.value],
  ]
  const entry = row.value
  if (!entry) return []
  const groups = labels.value
  const business = statusText(groups.business, entry.businessType)
  const type = statusText(groups.type, entry.invoiceType)
  const status = statusText(groups.status, entry.status)
  const amount = formatFinanceAmount(entry.totalAmount)
  const supplier = entry.businessType === 'SUPPLIER_PAYABLE'
  const supplierPending = supplier && entry.status === 'PENDING'
  const relation = supplier ? entry.payableNo : invoiceOrderText(entry.orderNos)
  const applicant = supplier ? '供应商' : '申请方'
  if (viewing.value) return [
    ['申请单号', supplier ? '-' : entry.requestNo],
    ['业务类型', business], [applicant, entry.applicant],
    [supplier ? '关联供应商账款' : '关联商户订单', relation],
    ['发票抬头', entry.title], ['纳税人识别号', entry.taxNo],
    ['开票金额', amount], ['发票类型', type], ['税率', invoiceTaxLabel(groups.taxHistory, entry.taxRate)],
    ['当前状态', status], [supplier && !supplierPending ? '登记时间' : '申请时间', supplierPending ? '-' : formatCatalogTime(entry.createdAt)],
    ['发票号码', entry.invoiceNo], ['开票日期', formatCatalogTime(entry.issuedAt).slice(0, 10)],
  ]
  const data = [
    [supplier && !supplierPending ? '业务类型' : '申请类型', business],
    [supplier ? '关联供应商账款' : '关联商户订单', relation],
    [applicant, supplierPending ? entry.title || entry.applicant : entry.applicant],
    ['发票抬头', entry.title], ['开票金额', amount], ['发票类型', type], ['当前状态', status],
  ]
  if (!supplier || supplierPending) data.unshift(['申请单号', supplierPending ? '-' : entry.requestNo])
  return data
})

function readDetail() {
  return load.run(async () => {
    if (props.payable) {
      if (allowed.value) {
        const data = await loadDicts([statusGroup.payables], true)
        paymentStatus.value = dictLabel(data, statusGroup.payables, props.payable.status)
      }
      return
    }
    if (!props.requestNo) throw new Error('缺少发票记录编号，请刷新列表。')
    const [entry, dicts] = await Promise.all([getInvoice(props.requestNo), props.labels ?? loadInvoiceLabels()])
    if (props.stage && props.stage !== entry.status) throw new Error('发票状态已变化，请返回列表重新查询。')
    if (props.businessType && props.businessType !== entry.businessType) throw new Error('发票业务类型已变化，请返回列表重新查询。')
    if (props.businessType === 'SUPPLIER_PAYABLE' && entry.payableNo !== props.requestNo) {
      throw new Error('发票与供应商账款不匹配，请刷新账款。')
    }
    row.value = entry
    labels.value = dicts
    invoiceNo.value = entry.invoiceNo ?? ''
    issuedAt.value = entry.issuedAt ? formatCatalogTime(entry.issuedAt).slice(0, 10) : ''
    const { title, taxNo, receiveEmail, invoiceType, taxRate, version } = entry
    edit.value = { title, taxNo, receiveEmail, invoiceType, taxRate, version }
  })
}

async function write() {
  const original = file.value
  const p = props.payable
  if (props.mode === 'upload' && p && original) {
    return writer.supplier(p.payableNo, p.version, original, invoiceNo.value, issuedAt.value)
  }
  const current = row.value
  if (!current) throw new Error('发票记录已失效，请重新打开。')
  if (props.mode === 'edit' && edit.value) {
    const values = edit.value
    if (!values.title.trim()) throw new Error('请填写发票抬头。')
    return writer.edit(current.requestNo, { ...values, title: values.title.trim(),
      taxNo: values.taxNo?.trim() || null, receiveEmail: values.receiveEmail?.trim() || null })
  }
  if (props.mode === 'delete') return writer.remove(current.requestNo, current.version)
  if (!original) throw new Error('请先选择发票原件。')
  if (replacing.value) return writer.replace(current.requestNo, current.version, original, invoiceNo.value, issuedAt.value)
  return writer.issue(current.requestNo, current.version, original, invoiceNo.value, issuedAt.value)
}

function save() {
  if (!allowed.value || props.mode === 'view' || stale.value || load.busy.value || load.error.value) return
  return action.run(async () => {
    try {
      const saved = await write()
      if (!saved.requestNo || saved.requestNo !== (props.payable?.payableNo ?? props.requestNo)) {
        stale.value = true
        throw new Error('保存回执与发票记录不符，请返回列表核实。')
      }
      stale.value = true
      emit('saved')
    } catch (e) {
      if (e instanceof ApiError && [403, 404, 409].includes(e.status)) stale.value = true
      throw e
    }
  })
}

function close() {
  if (action.busy.value) return
  stale.value = true
  emit('close')
}

function clearDateSegments(event: Event) {
  // WebKit 清空已回填的日期后，可能仍保留部分日期片段，导致有效的空值不能提交。
  const input = event.target as HTMLInputElement
  if (!input.value && input.validity.valid) input.value = ''
}
onMounted(readDetail)
</script>

<template>
  <EditorDialog :title="heading" :size="mode === 'delete' ? 'sm' : 'lg'" :eyebrow="eyebrow"
    :description="description" @close="close">
    <p v-if="load.busy.value" role="status">正在加载发票…</p>
    <p v-else-if="load.error.value" role="alert">
      {{ load.error.value }}
      <button class="btn btn-sm" type="button" @click="readDetail">重试</button>
    </p>
    <p v-else-if="!allowed" role="alert">{{ relationWarning || '当前权限或单据状态不允许此操作，请返回列表重新查询。' }}</p>
    <form v-else id="invoice-form" :class="{ supplier: payable, record: viewing }" @submit.prevent="save">
      <p v-if="relationWarning" role="alert">{{ relationWarning }}</p>
      <section v-if="mode === 'delete' && row" class="confirm-box">
        <strong aria-hidden="true">!</strong>
        <h4>删除确认</h4>
        <p>确定删除「{{ row.title || row.requestNo }}」的开票申请 {{ row.requestNo }} 吗？删除后该记录将从列表移除，操作不可恢复。</p>
      </section>
      <dl v-else-if="mode !== 'edit'" class="invoice-meta">
        <div v-for="[label, value] in facts" :key="label ?? ''"><dt>{{ label }}</dt><dd>{{ invoiceText(value) }}</dd></div>
        <template v-if="row && viewing">
          <div>
            <dt>发票原件</dt>
            <dd>
              <button v-if="canPreview" class="file-access" type="button" :aria-expanded="showFiles"
                aria-controls="invoice-versions" @click="showFiles = !showFiles">
                {{ currentFile?.fileName || '查看原件及历史版本' }} {{ showFiles ? '▴' : '▾' }}
              </button>
              <template v-else-if="row.hasFile && row.businessType === 'SUPPLIER_PAYABLE' && relationWarning">已上传</template>
              <template v-else-if="row.hasFile">{{ canReadFiles ? '已上传，原件版本待核对' : '已上传（无查看权限）' }}</template>
              <template v-else>-</template>
            </dd>
          </div>
          <div v-if="row.businessType === 'MERCHANT_ORDER'"><dt>接收邮箱</dt><dd>{{ invoiceText(row.receiveEmail) }}</dd></div>
        </template>
      </dl>
      <slot v-if="row && viewing" name="related" :row="row" />
      <fieldset v-if="mode === 'edit' && edit && row" class="form-grid" :disabled="action.busy.value || stale">
        <legend>待开票列表信息</legend>
        <label class="field"><span>发票申请单</span><input readonly :value="row.requestNo" /></label>
        <label class="field"><span>业务类型</span><input readonly :value="statusText(labels.business, row.businessType)" /></label>
        <label class="field"><span>申请方</span><input readonly :value="invoiceText(row.applicant)" /></label>
        <label class="field"><span>关联单号</span><input readonly :value="invoiceOrderText(row.orderNos)" /></label>
        <label class="field"><span>发票抬头</span><input v-model="edit.title" maxlength="100" required /></label>
        <label class="field"><span>纳税人识别号</span><input v-model="edit.taxNo" maxlength="32" pattern="[a-zA-Z0-9]{8,32}" title="8 到 32 位数字或字母" :required="edit.invoiceType === 'VAT_SPECIAL'" /></label>
        <label class="field"><span>开票金额</span><input readonly :value="formatFinanceAmount(row.totalAmount)" /></label>
        <label class="field"><span>发票类型</span><select v-model="edit.invoiceType" required>
          <option v-for="(label, code) in labels.type" :key="code" :value="code">{{ label }}</option>
        </select></label>
        <label class="field"><span>税率</span><select v-model="edit.taxRate">
          <option v-for="option in invoiceTaxOptions(labels, edit.taxRate)" :key="option.code ?? ''"
            :value="option.code" :disabled="option.disabled">{{ option.label }}</option>
        </select></label>
        <label class="field"><span>发票号码</span><input readonly :value="invoiceText(row.invoiceNo)" /></label>
        <label class="field"><span>状态</span><input readonly :value="statusText(labels.status, row.status)" /></label>
        <label class="field"><span>接收邮箱</span><input v-model="edit.receiveEmail" type="email" maxlength="120" pattern="[^@ ]+@[^@ ]+[.][^@ ]+" /></label>
      </fieldset>
      <template v-if="mode === 'upload'">
        <p v-if="payable" class="note">发票与付款凭证分别保存。上传发票不改变已付金额、付款状态或付款历史。重新上传将替换当前附件并保留旧版本。登记金额沿用关联账款金额，开票信息以附件原件为准。</p>
        <fieldset class="form-grid" :disabled="action.busy.value || stale">
          <label class="field"><span>发票号码（选填）</span>
            <input v-model="invoiceNo" maxlength="100" :placeholder="payable ? '按发票原件填写，未登记可留空' : '以发票原件为准，可留空'" />
          </label>
          <label class="field"><span>开票日期（选填）</span>
            <input v-model="issuedAt" type="date" :max="formatCatalogTime(Date.now()).slice(0, 10)" @change="clearDateSegments" />
          </label>
        </fieldset>
        <InvoiceFilePicker v-model="file" :images-only="!!payable" :disabled="action.busy.value || stale" />
        <div v-if="payable && replacing" class="note existing">
          <SupplierInvoiceFiles compact :payable="payable" />
          当前已保存供应商发票，保存新图片后才替换。
        </div>
      </template>
      <section v-if="row && canPreview" v-show="!viewing || showFiles" id="invoice-versions" class="attachments">
        <h3>{{ mode === 'upload' ? '当前已保存原件' : '发票原件及历史版本' }}</h3>
        <article v-for="item in row.files" :key="item.versionNo">
          <div>
            <b>{{ item.current ? '当前原件' : '历史原件' }} · V{{ item.versionNo }} · {{ invoiceText(item.fileName) }}</b>
            <small>发票号码 {{ invoiceText(item.invoiceNo) }} · 开票日期 {{ invoiceText(formatCatalogTime(item.issuedAt).slice(0, 10)) }}</small>
            <small>上传人 {{ invoiceText(item.uploadedByName) }} · 上传时间 {{ invoiceText(formatCatalogTime(item.uploadedAt)) }}</small>
          </div>
          <InvoiceFileActions :request-no="row.requestNo" :version-no="item.versionNo" />
        </article>
      </section>
      <p v-if="mode === 'upload' && row?.hasFile" class="note">保存新文件后才替换。原文件与登记信息保留在历史中。</p>
    </form>
    <template #footer>
      <span v-if="(viewing || mode === 'edit') && allowed && row" class="note footer-note">记录 ID：{{ row.requestNo }}</span>
      <span v-if="mode === 'upload' && allowed" class="note footer-note">{{ payable ? '发票号码与开票日期以原件为准，未填写时不自动生成。' : '不生成虚构票号、日期或附件' }}</span>
      <button class="btn" type="button" :disabled="action.busy.value" @click="close">{{ mode === 'view' ? '关闭' : '取消' }}</button>
      <button v-if="mode !== 'view' && allowed && !load.error.value" class="btn" type="submit" form="invoice-form"
        :class="mode === 'delete' ? 'btn-danger' : 'btn-primary'"
        :disabled="action.busy.value || stale || (mode === 'upload' && !file)">
        {{ action.busy.value ? '正在提交…' : mode === 'delete' ? '确认删除' : mode === 'edit' ? '保存修改' : payable ? '保存发票' : '保存上传发票' }}
      </button>
    </template>
  </EditorDialog>
</template>

<style scoped>
form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; font-size: 14px; color: var(--text-1); }
.invoice-meta { margin: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1px; background: var(--line); border: 1px solid var(--line); border-radius: 12px; overflow: hidden; }
.invoice-meta > div { padding: 11px 14px; min-width: 0; background: var(--surface); }
dt, small { display: block; font-size: 12px; color: var(--text-3); }
dd { margin: 6px 0 0; line-height: 1.8; overflow-wrap: anywhere; }
.record .invoice-meta { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.record .invoice-meta > div { padding: 12px 14px; }
.record dt { font-size: 10.5px; line-height: 1.4; }
.record dd { font-size: 13px; font-weight: 700; line-height: 1.4; margin-top: 5px; }
.file-access { text-align: left; background: transparent; border: 0; padding: 0; font: inherit; color: var(--brand); cursor: pointer; max-width: 100%; overflow-wrap: anywhere; }
.file-access:hover { text-decoration: underline; }
.supplier { gap: 16px; }
.supplier .invoice-meta { border-radius: 10px; }
.supplier .invoice-meta > div { padding: 10px 12px; }
.supplier dd { margin-top: 5px; font-size: 13px; line-height: 1.7; }
.note { margin: 0; color: var(--text-3); font-size: 12px; line-height: 1.9; }
.supplier .note { color: var(--text-2); }
.existing { padding: 10px 12px; border-radius: 8px; background: var(--brand-soft); }
.footer-note { margin-right: auto; }
legend { font-weight: 700; margin-bottom: 14px; }
.form-grid input[readonly] { background: var(--surface-2); color: var(--text-2); }
fieldset { min-width: 0; border: 0; padding: 0; margin: 0; }
.field { min-width: 0; }
.attachments { font-size: 13px; }
.attachments h3 { margin: 0 0 12px; font-size: 14px; }
.attachments article { display: flex; gap: 8px; align-items: center; padding: 10px 0; border-top: 1px solid var(--line); flex-wrap: wrap; }
.attachments article > div { flex: 1 1 230px; overflow-wrap: anywhere; }
.attachments small { margin-top: 5px; }
.confirm-box { text-align: center; padding: 12px 8px 4px; }
.confirm-box strong { display: grid; place-items: center; margin: 0 auto 14px; border-radius: 50%; width: 52px; height: 52px; background: var(--danger-soft); color: var(--danger); font-size: 24px; }
.confirm-box h4 { margin: 0 0 8px; font-size: 15px; }
.confirm-box p { color: var(--text-2); overflow-wrap: anywhere; font-size: 13px; line-height: 1.7; }
[role='alert'] { color: var(--danger); font-size: 12px; }
@media (max-width: 760px) {
  .record .invoice-meta { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 640px) {
  .record .invoice-meta { grid-template-columns: minmax(0, 1fr); }
  .invoice-meta, .form-grid { grid-template-columns: minmax(0, 1fr); }
  .footer-note { width: 100%; line-height: 1.5; }
}
</style>
