<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { formatCatalogTime } from '../api/catalogTime'
import { ApiError } from '../api/http'
import {
  canOperateInvoice, getInvoice, invoiceLabels, invoiceWriter, loadInvoiceLabels,
  type InvoiceDetail, type InvoiceEdit, type InvoiceLabels, type InvoiceStage,
} from '../api/invoices'
import type { Payable } from '../api/ledgers'
import { formatOrderAmount, statusText } from '../api/orderDisplay'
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
const invoiceNo = ref('')
const issuedAt = ref('')
const file = shallowRef<File>()
const writer = invoiceWriter()
const load = useTask()
const action = useTask()
const stale = ref(false)
const replacing = computed(() => (props.payable?.invoiceStatus ?? row.value?.status) === 'ISSUED')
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
    ['关联供应商账款', p.payableNo], ['供应商', p.supplierName], ['开票金额', formatOrderAmount(p.amount)],
  ]
  const entry = row.value
  if (!entry) return []
  const groups = labels.value
  const data = [
    ['申请单号', entry.requestNo], ['申请类型', statusText(groups.business, entry.businessType)],
    [entry.payableNo ? '关联供应商账款' : '关联商户订单', entry.payableNo || entry.orderNos?.join('、')],
    [entry.payableNo ? '供应商' : '申请方', entry.applicant], ['发票抬头', entry.title],
    ['开票金额', formatOrderAmount(entry.totalAmount)], ['发票类型', statusText(groups.type, entry.invoiceType)],
    ['当前状态', statusText(groups.status, entry.status)],
  ]
  if (props.mode === 'view') data.push(
    ['纳税人识别号', entry.taxNo], ['税率', statusText(groups.tax, entry.taxRate)],
    ['接收邮箱', entry.receiveEmail], ['申请时间', formatCatalogTime(entry.createdAt)],
    ['发票号码', entry.invoiceNo], ['开票日期', formatCatalogTime(entry.issuedAt).slice(0, 10)],
  )
  return data
})

function readDetail() {
  if (props.payable) return
  void load.run(async () => {
    if (!props.requestNo) throw new Error('缺少开票申请单号，请刷新列表。')
    const [entry, dicts] = await Promise.all([getInvoice(props.requestNo), props.labels ?? loadInvoiceLabels()])
    if (props.stage && props.stage !== entry.status) throw new Error('发票状态已变化，请返回列表重新查询。')
    row.value = entry
    labels.value = dicts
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
  if (replacing.value) return writer.replace(current.requestNo, current.version, original)
  return writer.issue(current.requestNo, current.version, original, invoiceNo.value, issuedAt.value)
}

function save() {
  if (!allowed.value || props.mode === 'view' || stale.value) return
  void action.run(async () => {
    try {
      const saved = await write()
      if (!saved.requestNo || (props.requestNo && saved.requestNo !== props.requestNo)) {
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
onMounted(readDetail)
</script>

<template>
  <EditorDialog :title="name + ' · ' + (payable?.payableNo ?? requestNo)" size="lg"
    :eyebrow="mode === 'upload' ? 'INVOICE ORIGINAL · PDF / IMAGE' : 'INVOICE DETAIL'" @close="close">
    <p v-if="load.busy.value" role="status">正在加载发票…</p>
    <p v-else-if="load.error.value" role="alert">
      {{ load.error.value }} <button class="btn btn-sm" type="button" @click="readDetail">重试</button>
    </p>
    <p v-else-if="!allowed" role="alert">当前权限或单据状态不允许此操作，请返回列表重新查询。</p>
    <form v-else id="invoice-form" @submit.prevent="save">
      <dl class="invoice-meta">
        <div v-for="[label, value] in facts" :key="label ?? ''"><dt>{{ label }}</dt><dd>{{ value || '—' }}</dd></div>
      </dl>
      <p v-if="mode === 'delete'" class="caution">确认删除此申请？删除后将从待开票列表移除。</p>
      <fieldset v-if="mode === 'edit' && edit" class="form-grid" :disabled="action.busy.value || stale">
        <label class="field"><span>发票抬头</span><input v-model="edit.title" maxlength="128" required /></label>
        <label class="field"><span>纳税人识别号</span><input v-model="edit.taxNo" maxlength="32" pattern="[a-zA-Z0-9]{8,32}" title="8 到 32 位数字或字母" :required="edit.invoiceType === 'VAT_SPECIAL'" /></label>
        <label class="field"><span>接收邮箱</span><input v-model="edit.receiveEmail" type="email" maxlength="128" pattern="[^@ ]+@[^@ ]+[.][^@ ]+" /></label>
        <label class="field"><span>发票类型</span><select v-model="edit.invoiceType" required>
          <option v-for="(label, code) in labels.type" :key="code" :value="code">{{ label }}</option>
        </select></label>
        <label class="field"><span>税率</span><select v-model="edit.taxRate">
          <option :value="null">请选择税率</option>
          <option v-for="(label, code) in labels.tax" :key="code" :value="code">{{ label }}</option>
        </select></label>
      </fieldset>
      <template v-if="mode === 'upload'">
        <fieldset v-if="!replacing" class="form-grid" :disabled="action.busy.value || stale">
          <label class="field"><span>发票号码（选填）</span>
            <input v-model="invoiceNo" maxlength="64" pattern="[A-Za-z0-9\-]{1,64}" title="请填写数字、字母或连字符" placeholder="以发票原件为准，可留空" />
          </label>
          <label class="field"><span>开票日期（选填）</span><input v-model="issuedAt" type="date" :max="formatCatalogTime(Date.now()).slice(0, 10)" /></label>
        </fieldset>
        <p v-if="replacing" class="caution">只替换当前原件，已登记的发票信息保持不变，旧版原件保留在历史中。</p>
        <p v-if="payable && !replacing" class="caution">上传发票不会变更供应商付款记录。重新上传后旧版原件保留在历史中。</p>
        <InvoiceFilePicker v-model="file" :images-only="!!payable" :disabled="action.busy.value || stale" />
      </template>
      <section v-if="row?.files?.length && canOperateInvoice(row, 'invoiceDone.preview', can)" class="attachments">
        <h3>发票原件及历史版本</h3>
        <article v-for="item in row.files" :key="item.versionNo">
          <div>
            <b>{{ item.current ? '当前原件' : '历史原件' }} · V{{ item.versionNo }} · {{ item.fileName }}</b>
            <small>上传时间 {{ formatCatalogTime(item.uploadedAt) }}</small>
          </div>
          <InvoiceFileActions :request-no="row.requestNo" :version-no="item.versionNo" />
        </article>
      </section>
      <p v-else-if="mode === 'view' && row && !row.hasFile" class="muted">暂无已保存的发票原件。</p>
    </form>
    <template #footer>
      <span v-if="action.error.value" role="alert">{{ action.error.value }}</span>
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
.invoice-meta { margin: 0 0 20px; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 18px; font-size: 13px; }
dt, small { display: block; font-size: 12px; color: var(--text-3); }
dd { margin: 6px 0 0; font-weight: 600; overflow-wrap: anywhere; }
fieldset { border: 0; padding: 0; margin: 0; }
.field { min-width: 0; }
.attachments { margin-top: 20px; font-size: 13px; }
.attachments article { display: flex; gap: 8px; align-items: center; padding: 10px 0; border-top: 1px solid var(--line); flex-wrap: wrap; }
.attachments article > div { flex: 1 1 230px; overflow-wrap: anywhere; }
.attachments small { margin-top: 5px; }
.caution { color: var(--warn); font-size: 13px; }
[role='alert'] { color: var(--danger); font-size: 12px; }
@media (max-width: 650px) { .invoice-meta, .form-grid { grid-template-columns: 1fr; } }
</style>
