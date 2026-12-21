<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { formatCatalogTime } from '../api/catalogTime'
import { dictLabel, loadDicts } from '../api/dicts'
import { ApiError } from '../api/http'
import {
  canOperateInvoice, invoiceTaxLabel, invoiceTaxOptions, invoiceText, getInvoice, invoiceLabels, invoiceWriter, loadInvoiceLabels,
  type InvoiceDetail, type InvoiceEdit, type InvoiceLabels, type InvoiceStage,
} from '../api/invoices'
import { statusGroup, type Payable } from '../api/ledgers'
import { statusText } from '../api/orderDisplay'
import { formatFinanceAmount } from '../api/financeMoney'
import EditorDialog from '../components/EditorDialog.vue'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'
import InvoiceFileActions from './InvoiceFileActions.vue'
import InvoiceFilePicker from './InvoiceFilePicker.vue'

const props = withDefaults(defineProps<{
  requestNo?: string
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
  if (props.payable) return props.mode === 'upload' && can('payables') && can('payables.invoice')
  if (!row.value) return false
  const entry = row.value
  switch (props.mode) {
    case 'view': return can(entry.status === 'ISSUED' ? 'invoiceDone' : 'invoicePending')
    case 'edit': return canOperateInvoice(entry, 'invoicePending.edit', can)
    case 'delete': return canOperateInvoice(entry, 'invoicePending.delete', can)
    case 'upload': return canOperateInvoice(entry, replacing.value ? 'invoiceDone.replace' : 'invoicePending.issue', can)
  }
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
  const data = [
    [entry.payableNo ? '业务类型' : '申请类型', statusText(groups.business, entry.businessType)],
    [entry.payableNo ? '供应商' : '申请方', entry.applicant], ['发票抬头', entry.title],
    ['开票金额', formatFinanceAmount(entry.totalAmount)], ['发票类型', statusText(groups.type, entry.invoiceType)],
    ['当前状态', statusText(groups.status, entry.status)],
  ]
  if (!entry.payableNo) data.unshift(['申请单号', entry.requestNo])
  if (props.mode === 'view') data.push(
    ['纳税人识别号', entry.taxNo], ['税率', invoiceTaxLabel(groups.taxHistory, entry.taxRate)],
    ['接收邮箱', entry.receiveEmail], [entry.payableNo ? '登记时间' : '申请时间', formatCatalogTime(entry.createdAt)],
    ['发票号码', entry.invoiceNo], ['开票日期', formatCatalogTime(entry.issuedAt).slice(0, 10)],
  )
  return data
})

function readDetail() {
  void load.run(async () => {
    if (props.payable) {
      if (allowed.value) {
        const data = await loadDicts([statusGroup.payables], true)
        paymentStatus.value = dictLabel(data, statusGroup.payables, props.payable.status)
      }
      return
    }
    if (!props.requestNo) throw new Error('缺少开票申请单号，请刷新列表。')
    const [entry, dicts] = await Promise.all([getInvoice(props.requestNo), props.labels ?? loadInvoiceLabels()])
    if (props.stage && props.stage !== entry.status) throw new Error('发票状态已变化，请返回列表重新查询。')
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
  if (!current) throw new Error('开票申请已失效，请重新打开。')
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
  if (!allowed.value || props.mode === 'view' || stale.value) return
  void action.run(async () => {
    try {
      const saved = await write()
      if (!saved.requestNo || saved.requestNo !== (props.payable?.payableNo ?? props.requestNo)) {
        stale.value = true
        throw new Error('保存回执与开票申请不符，请返回列表核实。')
      }
      emit('saved')
    } catch (e) {
      if (e instanceof ApiError && [403, 404, 409].includes(e.status)) stale.value = true
      throw e
    }
  })
}

function close() {
  if (!action.busy.value) emit('close')
}

function clearDateSegments(event: Event) {
  // WebKit 清空已回填的日期后，可能仍保留部分日期片段，导致有效的空值不能提交。
  const input = event.target as HTMLInputElement
  if (!input.value && input.validity.valid) input.value = ''
}
onMounted(readDetail)
</script>

<template>
  <EditorDialog :title="name + ' · ' + (payable?.payableNo ?? requestNo)" size="lg"
    :eyebrow="payable ? 'SUPPLIER INVOICE · 单张发票' : mode === 'upload' ? 'INVOICE ORIGINAL · PDF / IMAGE' : 'INVOICE DETAIL'"
    :description="description" @close="close">
    <p v-if="load.busy.value" role="status">正在加载发票…</p>
    <p v-else-if="load.error.value" role="alert">
      <button class="btn btn-sm" type="button" @click="readDetail">重试</button>
    </p>
    <p v-else-if="!allowed" role="alert">当前权限或单据状态不允许此操作，请返回列表重新查询。</p>
    <form v-else id="invoice-form" :class="{ supplier: payable }" @submit.prevent="save">
      <dl class="invoice-meta">
        <div v-for="[label, value] in facts" :key="label ?? ''"><dt>{{ label }}</dt><dd>{{ invoiceText(value) }}</dd></div>
        <div v-if="row">
          <dt>{{ row.payableNo ? '关联供应商账款' : '关联商户订单' }}</dt>
          <dd>
            <slot v-if="mode === 'view' && $slots.related" name="related" :row="row" />
            <template v-else>{{ row.payableNo ? '应付单号 ' + row.payableNo : invoiceText(row.orderNos?.join('、')) }}</template>
          </dd>
        </div>
      </dl>
      <p v-if="mode === 'delete'" class="caution">确认删除此申请？删除后将从待开票列表移除。</p>
      <fieldset v-if="mode === 'edit' && edit" class="form-grid" :disabled="action.busy.value || stale">
        <label class="field"><span>发票抬头</span><input v-model="edit.title" maxlength="100" required /></label>
        <label class="field"><span>纳税人识别号</span><input v-model="edit.taxNo" maxlength="32" pattern="[a-zA-Z0-9]{8,32}" title="8 到 32 位数字或字母" :required="edit.invoiceType === 'VAT_SPECIAL'" /></label>
        <label class="field"><span>接收邮箱</span><input v-model="edit.receiveEmail" type="email" maxlength="120" pattern="[^@ ]+@[^@ ]+[.][^@ ]+" /></label>
        <label class="field"><span>发票类型</span><select v-model="edit.invoiceType" required>
          <option v-for="(label, code) in labels.type" :key="code" :value="code">{{ label }}</option>
        </select></label>
        <label class="field"><span>税率</span><select v-model="edit.taxRate">
          <option v-for="option in invoiceTaxOptions(labels, edit.taxRate)" :key="option.code ?? ''"
            :value="option.code" :disabled="option.disabled">{{ option.label }}</option>
        </select></label>
      </fieldset>
      <template v-if="mode === 'upload'">
        <p v-if="payable" class="note">发票与付款凭证分别保存。上传发票不改变已付金额、付款状态或付款历史。重新上传将替换当前附件并保留旧版本。登记金额沿用关联账款金额，开票信息以附件原件为准。</p>
        <p v-else-if="row && !row.payableNo && !row.orderNos?.length" class="note">未找到对应的关联记录，保留原申请编号。本次只更新此张发票申请，不修改其他订单。</p>
        <fieldset class="form-grid" :disabled="action.busy.value || stale">
          <label class="field"><span>发票号码（选填）</span>
            <input v-model="invoiceNo" maxlength="100" :placeholder="payable ? '按发票原件填写，未登记可留空' : '以发票原件为准，可留空'" />
          </label>
          <label class="field"><span>开票日期（选填）</span>
            <input v-model="issuedAt" type="date" :max="formatCatalogTime(Date.now()).slice(0, 10)" @change="clearDateSegments" />
          </label>
        </fieldset>
        <InvoiceFilePicker v-model="file" :images-only="!!payable" :disabled="action.busy.value || stale" />
        <p v-if="payable && replacing" class="note existing">当前已保存供应商发票，保存新图片后才替换。</p>
      </template>
      <section v-if="row?.files?.length && canOperateInvoice(row, 'invoiceDone.preview', can)" class="attachments">
        <h3>{{ mode === 'upload' ? '当前已保存原件' : '发票原件及历史版本' }}</h3>
        <article v-for="item in row.files" :key="item.versionNo">
          <div>
            <b>{{ item.current ? '当前原件' : '历史原件' }} · V{{ item.versionNo }} · {{ invoiceText(item.fileName) }}</b>
            <small>发票号码 {{ invoiceText(item.invoiceNo) }} · 开票日期 {{ invoiceText(formatCatalogTime(item.issuedAt).slice(0, 10)) }}</small>
            <small>上传时间 {{ invoiceText(formatCatalogTime(item.uploadedAt)) }}</small>
          </div>
          <InvoiceFileActions :request-no="row.requestNo" :version-no="item.versionNo" />
        </article>
      </section>
      <p v-else-if="mode === 'view' && row && !row.hasFile" class="muted">暂无已保存的发票原件。</p>
      <p v-if="mode === 'upload' && row?.hasFile" class="note">保存新文件后才替换。原文件与登记信息保留在历史中。</p>
    </form>
    <template #footer>
      <span v-if="mode === 'upload' && allowed" class="note footer-note">{{ payable ? '发票号码与开票日期以原件为准，未填写时不自动生成。' : '不生成虚构票号、日期或附件' }}</span>
      <button class="btn" type="button" :disabled="action.busy.value" @click="close">{{ mode === 'view' ? '关闭' : '取消' }}</button>
      <button v-if="mode !== 'view' && allowed && !load.error.value" class="btn" type="submit" form="invoice-form"
        :class="mode === 'delete' ? 'btn-danger' : 'btn-primary'"
        :disabled="action.busy.value || stale || (mode === 'upload' && !file)">
        {{ action.busy.value ? '正在提交…' : mode === 'delete' ? '确认删除' : mode === 'edit' ? '保存修改' : '保存上传发票' }}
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
.supplier { gap: 16px; }
.supplier .invoice-meta { border-radius: 10px; }
.supplier .invoice-meta > div { padding: 10px 12px; }
.supplier dd { margin-top: 5px; font-size: 13px; line-height: 1.7; }
.note { margin: 0; color: var(--text-3); font-size: 12px; line-height: 1.9; }
.supplier .note { color: var(--text-2); }
.existing { padding: 10px 12px; border-radius: 8px; background: var(--brand-soft); }
.footer-note { margin-right: auto; }
fieldset { min-width: 0; border: 0; padding: 0; margin: 0; }
.field { min-width: 0; }
.attachments { font-size: 13px; }
.attachments h3 { margin: 0 0 12px; font-size: 14px; }
.attachments article { display: flex; gap: 8px; align-items: center; padding: 10px 0; border-top: 1px solid var(--line); flex-wrap: wrap; }
.attachments article > div { flex: 1 1 230px; overflow-wrap: anywhere; }
.attachments small { margin-top: 5px; }
.caution { color: var(--warn); font-size: 13px; }
[role='alert'] { color: var(--danger); font-size: 12px; }
@media (max-width: 640px) {
  .invoice-meta, .form-grid { grid-template-columns: minmax(0, 1fr); }
  .footer-note { width: 100%; line-height: 1.5; }
}
</style>
