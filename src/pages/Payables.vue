<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { dictLabel } from '../api/dicts'
import { invoiceTaxLabel } from '../api/invoices'
import { canUploadPayableInvoice, statusGroup, type Payable } from '../api/ledgers'
import { formatFinanceAmount as money } from '../api/financeMoney'
import EditorDialog from '../components/EditorDialog.vue'
import { hasGlobalPermission as can } from '../router'
import InvoiceDialog from '../views/InvoiceDialog.vue'
import LedgerDialog from '../views/LedgerDialog.vue'
import LedgerHeader from '../views/LedgerHeader.vue'
import LedgerList from '../views/LedgerList.vue'
import { useLedger } from '../views/useLedger'

const { table, labels, query, load, busy, error, downloadList, exporting } = useLedger('payables')
const dialog = ref<{ no: string; mode: 'view' | 'confirm' | 'supplement' }>()
const invoice = shallowRef<Payable>()
const choosing = ref(false)
const payableRows = computed(() => table.value?.items.filter(item => item.canConfirm) ?? [])

const registrationHint = computed(() => {
  if (!table.value || busy.value || payableRows.value.length) return ''
  const { items, total } = table.value
  if (!items.length) return '当前筛选无可登记的账款'
  if (items.every(row => row.status === 'PAID')) {
    return total === items.length ? '当前筛选的账款均已付清' : '本页账款均已付清，可翻页或筛选待付款'
  }
  return '本页无可登记的账款，请检查付款状态或调整筛选'
})

function openPayment(row: Payable) {
  if (can('payables.confirm') && row.canConfirm) {
    choosing.value = false
    dialog.value = { no: row.payableNo, mode: 'confirm' }
  }
}

function saved(message: string) {
  invoice.value = undefined
  dialog.value = undefined
  void load(undefined, undefined, message)
}
</script>

<template>
  <template v-if="can('payables')">
    <LedgerHeader kind="payables" :labels="labels" :summary="table?.summary" :applied="query" :busy="busy"
      :exporting="exporting" @search="load(1, $event)" @download="downloadList">
      <span v-if="can('payables.confirm') && registrationHint" id="payment-hint" role="status" class="payment-hint">{{ registrationHint }}</span>
      <button v-if="can('payables.confirm')" class="btn btn-primary" type="button" :disabled="busy || !payableRows.length"
        :aria-describedby="registrationHint ? 'payment-hint' : undefined" @click="choosing = true">
        ＋ 登记付款
      </button>
    </LedgerHeader>
    <LedgerList kind="payables" :table="table" :busy="busy" :error="error" :exporting="exporting"
      @retry="load()" @page="load($event)" @download="downloadList">
      <template v-if="table">
        <colgroup>
          <col style="width: 38px" /><col /><col /><col />
          <col span="3" style="width: 84px" /><col style="width: 80px" /><col style="width: 88px" />
          <col style="width: 62px" /><col style="width: 80px" /><col style="width: var(--pin-right)" />
        </colgroup>
        <thead><tr>
          <th scope="col">序号</th><th scope="col">账款编号</th><th scope="col">供应商</th><th scope="col">采购商品</th>
          <th scope="col">应付金额</th><th scope="col">已付金额</th><th scope="col">未付金额</th><th scope="col">结算方式</th>
          <th scope="col">付款到期日</th><th scope="col">税率</th><th scope="col" class="state-cell">付款状态</th><th scope="col" class="op-cell">操作</th>
        </tr></thead>
        <tbody>
          <tr v-if="!table.items.length"><td colspan="12"><div class="empty-state" role="status">暂无符合条件的账款</div></td></tr>
          <tr v-for="(row, index) in table.items" :key="row.payableNo">
            <td class="idx">{{ (table.page - 1) * table.size + index + 1 }}</td>
            <td><strong>{{ row.payableNo }}</strong><small v-if="row.purchaseNo">采购验收单号 {{ row.purchaseNo }}</small></td>
            <td class="wrap-cell"><strong>{{ row.supplierShortName || row.supplierName || row.supplierCode }}</strong>
              <small v-if="row.supplierShortName && row.supplierName && row.supplierShortName !== row.supplierName">{{ row.supplierName || row.supplierCode }}</small>
            </td>
            <td class="wrap-cell">{{ row.goods || '—' }}</td>
            <td class="money">{{ money(row.amount) }}</td><td class="money">{{ money(row.paidAmount) }}</td><td class="money">{{ money(row.unpaidAmount) }}</td>
            <td>{{ dictLabel(labels, 'settlement_mode', row.settlementMode) || '—' }}</td><td>{{ row.dueDate || '—' }}</td>
            <td>{{ invoiceTaxLabel(labels.tax_rate, row.taxRate) }}</td>
            <td class="state-cell"><span class="chip" :class="row.status === 'PAID' ? 'chip-success' : row.status === 'CLOSED' ? 'chip-muted' : 'chip-warn'">{{ dictLabel(labels, statusGroup.payables, row.status) }}</span></td>
            <td class="op-cell">
              <button type="button" class="link-btn" @click="dialog = { no: row.payableNo, mode: 'view' }">查看</button>
              <button v-if="can('payables.confirm') && row.canConfirm" type="button" class="link-btn" @click="openPayment(row)">确认付款</button>
              <button v-if="can('payables.supplement') && row.canSupplement" type="button" class="link-btn" @click="dialog = { no: row.payableNo, mode: 'supplement' }">补传付款凭证</button>
              <button v-if="canUploadPayableInvoice(row, can)" type="button" class="link-btn" @click="invoice = row">
                {{ row.invoiceStatus === 'ISSUED' ? '重新上传发票' : '上传发票' }}
              </button>
            </td>
          </tr>
        </tbody>
      </template>
    </LedgerList>
    <EditorDialog v-if="choosing && can('payables.confirm')" title="登记付款 · 选择本页账款" eyebrow="SUPPLIER PAYMENT" size="lg" @close="choosing = false">
      <div class="table-wrap" role="region" aria-label="本页可登记付款的账款" tabindex="0">
        <table class="data-table payment-picker">
        <thead><tr><th scope="col">账款编号</th><th scope="col">供应商</th><th scope="col">未付金额</th><th scope="col">操作</th></tr></thead>
        <tbody><tr v-for="row in payableRows" :key="row.payableNo">
          <td>{{ row.payableNo }}</td><td>{{ row.supplierName || row.supplierShortName || row.supplierCode }}</td><td class="money">{{ money(row.unpaidAmount) }}</td>
          <td><button type="button" class="link-btn" @click="openPayment(row)">选择</button></td>
        </tr></tbody>
      </table></div>
      <template #footer>
        <span class="payment-hint payment-count">本页可登记 {{ payableRows.length }} 笔</span>
        <button class="btn" type="button" @click="choosing = false">取消</button>
      </template>
    </EditorDialog>
    <LedgerDialog v-if="dialog && (dialog.mode === 'view' || can('payables.' + dialog.mode))" :key="dialog.mode + ':' + dialog.no"
      :payable-no="dialog.no" :mode="dialog.mode" :labels="labels" @saved="saved" @close="dialog = undefined" />
    <InvoiceDialog v-if="invoice && can('payables.invoice')" :key="invoice.payableNo"
      :payable="invoice" mode="upload" @close="invoice = undefined" @saved="saved('供应商发票已保存。')" />
  </template>
</template>

<style scoped>
.payment-hint { font-size: 12px; color: var(--text-2); }
.payment-picker { min-width: 0; width: 100%; table-layout: fixed; }
.payment-picker th, .payment-picker td { white-space: normal; overflow-wrap: anywhere; }
.payment-picker th:last-child { width: 64px; }
.payment-picker td:last-child { text-align: right; }
.payment-count { margin-right: auto; }
@media (max-width: 620px) {
  .payment-picker th, .payment-picker td { padding: 10px 4px; }
  .payment-picker th:last-child { width: 40px; }
}
</style>
