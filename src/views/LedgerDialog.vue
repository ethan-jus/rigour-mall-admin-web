<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { formatCatalogTime } from '../api/catalogTime'
import { dictLabel, type DictMap } from '../api/dicts'
import { invoiceTaxLabel, invoiceText } from '../api/invoices'
import { getLedgerDetail, ledgerDicts, ledgerWriter, statusGroup, type LedgerDetail } from '../api/ledgers'
import { formatOrderAmount as money } from '../api/orderDisplay'
import EditorDialog from '../components/EditorDialog.vue'
import { hasGlobalPermission as can } from '../router'
import { validateRequired } from '../fieldValidation'
import { useTask } from '../task'
import { canCollect, collectionNotice, ledgerForm, receivableOverdueDays, validateConfirmation, type LedgerForm } from './ledgerForm'
import InvoiceDialog from './InvoiceDialog.vue'
import { useFinanceOrder } from './useFinanceOrder'
import OrderDetailDialog from './OrderDetailDialog.vue'
import VoucherImages from './VoucherImages.vue'

const props = defineProps<{
  receivableNo?: string
  payableNo?: string
  mode?: 'view' | 'confirm' | 'supplement'
  labels?: DictMap
  readonly?: boolean
}>()
const emit = defineEmits<{ close: []; saved: [message: string] }>()
const kind = props.receivableNo ? 'receivables' : 'payables'
const no = props.receivableNo || props.payableNo || ''
const incoming = kind === 'receivables'
const verb = incoming ? '收款' : '付款'
const supplement = !props.readonly && props.mode === 'supplement'
const editing = !props.readonly && (props.mode === 'confirm' || supplement)
const title = supplement ? '补传付款凭证' : editing ? (incoming ? '确认订单已收到款' : '确认供应商付款')
  : (incoming ? '订单账款详情' : '供应商账款详情') + (props.readonly ? '（只读）' : '')
const eyebrow = supplement ? 'PAYMENT VOUCHER' : editing ? 'FINANCE VOUCHER' : incoming ? 'RECEIVABLE' : 'SUPPLIER PAYABLE'
const detail = shallowRef<LedgerDetail>()
const labels = shallowRef<DictMap>({})
const invoice = ref<'view' | 'upload'>()
const fields = ref<HTMLFieldSetElement>()
const voucherMissing = ref(false)
const form = ref<LedgerForm>()
const blocked = ref(false)
const uploading = ref(false)
const { busy, error, run } = useTask()
const action = useTask()
const writer = ledgerWriter()
const account = computed(() => detail.value?.account)
const pay = computed(() => account.value && 'payableNo' in account.value ? account.value : undefined)
const receive = computed(() => account.value && 'receivableNo' in account.value ? account.value : undefined)
const allowed = computed(() => !props.readonly && can(kind) && (supplement
  ? can('payables.supplement') && pay.value?.canSupplement
  : can(kind + '.confirm') && (receive.value ? canCollect(receive.value) : pay.value?.canConfirm)))
const rows = computed(() => {
  const row = account.value
  if (!row) return []
  const facts = 'receivableNo' in row
    ? [['订单编号', row.orderNo], ['俱乐部', row.clubName], ['下单用户', row.buyerName],
      ['支付方式', dictLabel(labels.value, 'trade_order_pay_mode', row.payMode)], ['逾期天数', receivableOverdueDays(row) ? row.overdueDays + ' 天' : '—'],
      ['收款单号', row.receiptNo || '-'], ['商户支付流水号', row.paymentTxnNo || '-'],
      [row.payMode === 'CASH' || row.paymentTxnNo ? '微信交易号' : '银行流水号', row.transactionNo || '-'],
      ['流水金额', row.transactionAmount == null ? '-' : money(row.transactionAmount)]]
    : [['供应商', row.supplierName], ['采购商品', row.goods], ['结算方式', dictLabel(labels.value, 'settlement_mode', row.settlementMode)],
      ['采购验收单号', row.purchaseNo], ['发票类型', invoiceText(dictLabel(labels.value, 'invoice_type', row.invoiceType))],
      ['税率', invoiceTaxLabel(labels.value.tax_rate, row.taxRate)]]
  return [
    ['账款编号', no], ...facts,
    [incoming ? '应收金额' : '应付金额', money(row.amount)],
    [incoming ? '已收金额' : '已付金额', money(row.paidAmount)],
    [incoming ? '未收金额' : '未付金额', money(row.unpaidAmount)],
    [verb + '状态', dictLabel(labels.value, statusGroup[kind], row.status)],
    ['到期日', row.dueDate], ['最近确认时间', formatCatalogTime(row.confirmedAt)],
  ]
})
const history = computed(() => {
  const entries = detail.value?.history ?? []
  const groups = [{ name: verb + '凭证记录', entries: entries.filter(item => !item.supplement) }]
  if (pay.value) groups.push({ name: '付款凭证补传记录', entries: entries.filter(item => item.supplement) })
  return groups
})

function load() {
  void run(async () => {
    if (!can(kind)) throw new Error('没有查看该账款的权限')
    const [data, dicts] = await Promise.all([getLedgerDetail(kind, no), props.labels ?? ledgerDicts(kind)])
    const row = data.account
    if (('receivableNo' in row ? row.receivableNo : row.payableNo) !== no) throw new Error('账款编号已变化，请刷新列表')
    labels.value = dicts
    detail.value = data
    if (editing && allowed.value) form.value = ledgerForm(row)
  })
}

function confirm() {
  if (openingOrder.value || blocked.value || !allowed.value || !editing) return
  voucherMissing.value = supplement && !form.value?.fileKeys.length
  if (voucherMissing.value || (fields.value && !validateRequired(fields.value))) return
  void action.run(async () => {
    const row = account.value
    const draft = form.value
    if (!row || !draft) return
    if (supplement) {
      await writer.supplement(no, row.version, draft.fileKeys)
    } else {
      await writer.confirm(kind, no, validateConfirmation(row, draft))
    }
    emit('saved', supplement ? '付款凭证已补传，原付款金额和时间保持不变。' : verb + '已确认。')
  })
}

const { order, openingOrder, showOrder, closeOrder } = useFinanceOrder(() =>
  can(kind) && can('orders') && !blocked.value && !action.busy.value,
)

function invoiceSaved() {
  invoice.value = undefined
  load()
  emit('saved', '供应商发票已保存。')
}

function close() {
  if (action.busy.value || uploading.value) return
  closeOrder()
  emit('close')
}
onMounted(load)
</script>

<template>
  <EditorDialog :title="title + ' · ' + no" :eyebrow="eyebrow" size="xl" @close="close">
    <p v-if="busy" role="status">正在加载账款…</p>
    <p v-else-if="error" role="alert" class="error"><button type="button" class="link-btn" @click="load">重试</button></p>
    <div v-else-if="account && can(kind)" class="ledger-detail">
      <p v-if="supplement" class="inline-note">已结清账款仅补传付款凭证，原付款金额与时间保持不变。</p>
      <p v-if="receive?.payMode === 'CASH' && receive.status === 'OPEN' && !receive.confirmBlockReason && !receive.receiptWarning" class="inline-note">现金订单由系统按微信到账流水自动核销，无需手动确认。</p>
      <p v-else-if="receive && collectionNotice(receive)" class="inline-note">{{ collectionNotice(receive) }}</p>
      <p v-else-if="editing && !allowed" class="error" role="alert">当前账款状态或权限已变化，请关闭后刷新列表。</p>
      <dl class="facts">
        <div v-for="[label, value] in rows" :key="label || ''"><dt>{{ label }}</dt><dd>{{ value || '—' }}</dd></div>
      </dl>
      <section v-if="form && allowed" class="entry">
        <fieldset v-if="!supplement" ref="fields" class="form-grid">
          <label class="field"><span>本次{{ verb }}金额（元） *</span>
            <input required type="number" min="0.01" :max="account.unpaidAmount" step="0.01" :readonly="incoming" :disabled="action.busy.value"
              :value="form.amount" @input="form.amount = ($event.target as HTMLInputElement).value" />
            <small v-if="receive?.payMode === 'CREDIT'">账期订单须一次全额收款</small>
          </label>
          <label class="field"><span>{{ receive?.paymentTxnNo ? '微信交易号' : '银行流水号' }} *</span>
            <input required v-model="form.transactionNo" maxlength="128" :readonly="!!receive?.transactionNo" :disabled="action.busy.value" placeholder="请输入实际到账流水号" />
          </label>
        </fieldset>
        <h3>上传{{ verb }}凭证 <small>{{ supplement ? '至少 1 张' : '选填' }} · 最多 10 张</small></h3>
        <div>
          <VoucherImages v-model="form.fileKeys" :kind="kind" :no="no" :disabled="action.busy.value" @uploading="uploading = $event" @blocked="blocked = $event" />
          <small v-if="voucherMissing && !form.fileKeys.length" class="field-feedback" role="alert">请至少上传一张付款凭证</small>
        </div>
      </section>
      <section v-for="group in history" :key="group.name">
        <h3>{{ group.name }} <small>共 {{ group.entries.length }} 笔</small></h3>
        <p v-if="!group.entries.length" class="empty">暂无{{ group.name }}</p>
        <article v-for="record in group.entries" :key="record.voucherNo + record.confirmedAt" class="entry">
          <div class="head">
            <strong>{{ record.supplement ? '凭证补传' : money(record.amount) }}</strong>
            <span>{{ formatCatalogTime(record.confirmedAt) }}</span>
          </div>
          <dl class="facts">
            <div><dt>{{ record.supplement ? '补传凭证编号' : verb + '单号' }}</dt><dd>{{ record.voucherNo || '-' }}</dd></div>
            <div><dt>原登记流水号</dt><dd>{{ record.transactionNo || '-' }}</dd></div>
            <div><dt>{{ record.supplement ? '上传人' : '确认人' }}</dt><dd>{{ record.operatorName || '—' }}</dd></div>
            <div><dt>凭证图片</dt><dd>{{ record.attachments.length }} 张</dd></div>
          </dl>
          <VoucherImages v-if="record.attachments.length" :kind="kind" :no="no" :images="record.attachments" />
        </article>
      </section>
      <section v-if="pay && !editing" class="entry">
        <div class="head">
          <h3>供应商发票</h3>
          <button v-if="!readonly && pay.status !== 'CLOSED' && can('payables.invoice')" class="btn btn-soft" type="button" @click="invoice = 'upload'">
            {{ pay.invoiceStatus === 'ISSUED' ? '重新上传发票' : '上传发票' }}
          </button>
        </div>
        <dl class="facts">
          <div><dt>发票状态</dt><dd>{{ invoiceText(dictLabel(labels, 'finance_invoice_status', pay.invoiceStatus)) }}</dd></div>
          <div><dt>发票号码</dt><dd>{{ invoiceText(pay.invoiceNo) }}</dd></div>
          <div v-if="pay.invoiceStatus === 'ISSUED'"><dt>开票日期</dt>
            <dd>{{ invoiceText(formatCatalogTime(pay.invoiceIssuedAt).slice(0, 10)) }}</dd>
          </div>
          <div v-if="!readonly && pay.invoiceRequestNo && pay.invoiceStatus === 'ISSUED' && can('invoiceDone')">
            <button type="button" class="link-btn" @click="invoice = 'view'">查看发票</button>
          </div>
        </dl>
      </section>
    </div>
    <template #footer>
      <button type="button" class="btn" :disabled="uploading || action.busy.value" @click="close">{{ editing ? '取消' : '关闭' }}</button>
      <button v-if="!readonly && receive && can(kind) && can('orders')" type="button" class="btn" :disabled="blocked || action.busy.value || !!openingOrder"
        :aria-busy="!!openingOrder" @click="showOrder(receive.orderNo)">
        {{ openingOrder ? '正在打开订单…' : '订单详情' }}
      </button>
      <button v-if="editing && allowed" class="btn btn-primary" type="button"
        :disabled="blocked || action.busy.value || !!openingOrder || (supplement && !form?.fileKeys.length)" @click="confirm">
        {{ action.busy.value ? '正在处理…' : supplement ? '保存付款凭证' : '确认' + verb }}
      </button>
    </template>
  </EditorDialog>
  <OrderDetailDialog v-if="order && can('orders')" :order-no="order.no" :labels="order.labels" @close="closeOrder" @saved="load" />
  <InvoiceDialog v-if="!readonly && invoice === 'upload' && pay && can('payables.invoice')" mode="upload" :payable="pay" @close="invoice = undefined" @saved="invoiceSaved" />
  <InvoiceDialog v-if="!readonly && invoice === 'view' && pay?.invoiceRequestNo && can('invoiceDone')" mode="view" :request-no="pay.invoiceRequestNo" @close="invoice = undefined" />
</template>

<style scoped>
fieldset { border: 0; margin: 0; padding: 0; min-width: 0; }
.ledger-detail { display: grid; gap: 18px; font-size: 13px; }
.facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: 16px; margin: 0; }
.facts dt, .head span, small { color: var(--text-3); font-weight: 400; }
.facts dd { margin: 6px 0 0; font-weight: 600; overflow-wrap: anywhere; }
.entry, .empty { background: var(--surface-2); border: 1px solid var(--line); padding: 16px; border-radius: 12px; }
.empty { text-align: center; color: var(--text-3); }
.entry + .entry, .form-grid + h3 { margin-top: 14px; }
h3, .head { font-size: 14px; margin: 0 0 12px; }
.head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.head h3 { margin: 0; }
.head strong { font-size: 17px; color: var(--brand-ink); }
.form-grid input { background: var(--surface); }
.form-grid input[readonly] { background: var(--brand-soft); }
@media (max-width: 620px) { .form-grid { grid-template-columns: 1fr; } }
</style>
