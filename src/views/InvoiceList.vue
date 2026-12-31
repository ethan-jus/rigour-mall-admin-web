<script setup lang="ts">
import UnavailableAction from './UnavailableAction.vue'
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import { formatCatalogTime } from '../api/catalogTime'
import {
  canOperateInvoice, exportInvoices, getInvoices, invoiceSummaryQuery, invoiceLabels, invoiceTaxLabel, invoiceTaxSummary, invoiceText, loadInvoiceLabels,
  type Invoice, type InvoiceFilters, type InvoicePage, type InvoiceStage,
} from '../api/invoices'
import { chipTone, statusText } from '../api/orderDisplay'
import { formatFinanceAmount } from '../api/financeMoney'
import PageTitle from '../components/PageTitle.vue'
import FinanceToolbar from './FinanceToolbar.vue'
import Pager from '../components/Pager.vue'
import { hasGlobalPermission as can } from '../router'
import { pageTurnFrom, useListTask } from './useListTask'
import { useTask } from '../task'
import { resolveListPage, type PageTurn } from '../api/listPage'
import { toast } from '../toast'
import InvoiceRedDialog from './InvoiceRedDialog.vue'
import InvoiceDialog from './InvoiceDialog.vue'
import InvoiceRelations from './InvoiceRelations.vue'
import InvoiceFileActions from './InvoiceFileActions.vue'
import LedgerDialog from './LedgerDialog.vue'
import { useFinanceOrder } from './useFinanceOrder'
import OrderDetailDialog from './OrderDetailDialog.vue'

const props = defineProps<{ status: InvoiceStage }>()
const pending = props.status === 'PENDING'
const menu = pending ? 'invoicePending' : 'invoiceDone'
const labels = shallowRef(invoiceLabels({}))
const ready = ref(false)
const filters = ref<InvoiceFilters>({})
const applied = shallowRef<InvoiceFilters>({})
const table = shallowRef<InvoicePage>()
let requested: { page: number; filters: InvoiceFilters; turn?: PageTurn } = { page: 1, filters: applied.value }
const listing = useListTask()
const action = useTask()
type Mode = 'view' | 'edit' | 'upload' | 'delete'
const selected = ref<{ requestNo: string; businessType: Invoice['businessType']; mode: Mode }>()
const reversal = shallowRef<{ row?: Invoice }>()
const payableNo = ref('')
const listPanel = ref<HTMLElement>()
const loadingHeight = ref<number>()
const canReadReversals = computed(() => !pending && can('invoiceDone')
  && ['invoiceDone.reverse', 'invoiceDone.reopen', 'invoiceDone.preview'].some(code => can(code)))
const canExport = computed(() => can(menu) && can(menu + '.export'))
const blocked = computed(() => !table.value || listing.busy.value || !!listing.error.value || action.busy.value)
const stats = computed(() => table.value?.stats)
const summary = shallowRef<InvoicePage['stats']>()
const cards = computed(() => {
  const groups = labels.value
  const data = listing.error.value ? undefined : summary.value
  return [
    { tone: 'violet', label: statusText(groups.business, 'MERCHANT_ORDER'), icon: '▧', value: data?.orderCount, unit: '张', foot: '销项发票' },
    { tone: 'cyan', label: statusText(groups.business, 'SUPPLIER_PAYABLE'), icon: '◈', value: data?.supplierCount, unit: '张', foot: '进项发票' },
    { tone: 'green', label: '发票金额合计', icon: '¥', value: formatFinanceAmount(data?.totalAmount), foot: '含税金额' },
    { tone: 'orange', label: '税率分布', icon: '%', ...invoiceTaxSummary(groups.taxHistory, data?.taxRates), foot: '按商品与供应商' },
  ]
})
const invoiceTypes = computed(() => Object.entries(labels.value.type)
  .sort(([a], [b]) => Number(b === 'VAT_SPECIAL') - Number(a === 'VAT_SPECIAL')))
const tabs = computed(() => {
  const data = stats.value
  return [
    { code: undefined, label: '全部', count: data && data.orderCount + data.supplierCount },
    ...Object.entries(labels.value.business).map(([code, label]) => ({
      code, label, count: code === 'MERCHANT_ORDER' ? data?.orderCount : data?.supplierCount,
    })),
  ]
})

function download() {
  if (!canExport.value || blocked.value) return
  void action.run(() => exportInvoices(props.status, applied.value), '发票台账已导出')
}

function turnPage(page: number) {
  if (!table.value) return
  return load(page, applied.value, pageTurnFrom(table.value.total, () => {
    requested = { page: 1, filters: applied.value }
  }))
}

function load(page = 1, draft = applied.value, turn?: PageTurn) {
  if (!can(menu) || listing.busy.value) return
  const search = { ...draft, keyword: draft.keyword?.trim() }
  requested = { page, filters: search, turn }
  // 仅保留布局高度，列表、统计与操作必须来自同一轮查询。
  loadingHeight.value = listPanel.value?.offsetHeight
  table.value = undefined
  summary.value = undefined
  applied.value = search
  return listing.run(async () => {
    const [result, dict, overall] = await Promise.all([
      getInvoices(props.status, search, page),
      ready.value ? labels.value : loadInvoiceLabels(),
      invoiceSummaryQuery(search) ? getInvoices(props.status, {}, 1, 1) : undefined,
    ])
    table.value = await resolveListPage(page, result, target => getInvoices(props.status, search, target), turn)
    summary.value = (overall ?? table.value).stats
    labels.value = dict
    ready.value = true
  })
}

function reset() {
  filters.value = {}
  void load(1, filters.value)
}

function changeTab(businessType?: string) {
  filters.value = { ...applied.value, businessType }
  return load(1, filters.value)
}

const { order, openingOrder, showOrder, closeOrder } = useFinanceOrder(() =>
  can(menu) && can('orders') && !listing.busy.value && !payableNo.value && (!selected.value || selected.value.mode === 'view'),
)

// 列表和发票详情共用反查入口，切换弹窗时取消上一层未完成的订单查询。
let relatedTrigger: HTMLElement | undefined
let detailTrigger: HTMLElement | undefined
watch(selected, closeOrder, { flush: 'sync' })
watch(() => can(menu) && can('payables'), granted => {
  if (!granted && payableNo.value) closeRelated()
}, { flush: 'sync' })

function showDetail(row: Invoice, mode: Mode, trigger: HTMLElement) {
  detailTrigger = trigger
  selected.value = { requestNo: row.requestNo, businessType: row.businessType, mode }
}

function closeDetail() {
  selected.value = undefined
  const trigger = detailTrigger
  detailTrigger = undefined
  void nextTick(() => trigger?.focus({ preventScroll: true }))
}

function openOrder(no: string, trigger: HTMLElement) {
  if (openingOrder.value === no || order.value || payableNo.value) return
  relatedTrigger = trigger
  void showOrder(no)
}

function openPayable(no: string, trigger: HTMLElement) {
  if (!can(menu) || !can('payables') || order.value || payableNo.value) return
  relatedTrigger = trigger
  payableNo.value = no
}

function closeRelated() {
  closeOrder()
  const payable = payableNo.value
  payableNo.value = ''
  const trigger = relatedTrigger
  relatedTrigger = undefined
  void nextTick(() => {
    // 供应商换件刷新列表后，原来的按钮已随旧表格卸载。
    const target = trigger?.isConnected ? trigger : payable
      ? listPanel.value?.querySelector<HTMLElement>('[data-payable="' + CSS.escape(payable) + '"]') : undefined
    const focus = target ?? listPanel.value
    focus?.focus({ preventScroll: true })
  })
}

async function payableSaved(message: string) {
  await load(table.value?.page)
  if (!listing.error.value) toast(message)
}

async function saved() {
  const mode = selected.value?.mode
  selected.value = undefined
  await load(table.value?.page)
  if (listing.error.value) return
  toast(mode === 'delete' ? '已删除发票申请。' : mode === 'upload' ? '发票原件已保存。' : '已保存发票信息。')
}

onMounted(() => load())
</script>

<template>
  <div v-if="can(menu)" class="invoice-page">
    <PageTitle :eyebrow="pending ? 'MODULE 16 · INVOICE' : 'MODULE 17 · INVOICE'"
      :description="pending
        ? '按商户订单或供应商账款上传发票，支持 PDF 及图片文件，上传后归入已开票列表。'
        : '已开具发票归档，支持查看发票文件、发票号码与开票时间。'" />
    <div class="stat-grid">
      <button v-for="card in cards" :key="card.tone" class="stat-card is-clickable" :class="'tone-' + card.tone"
        type="button" title="按当前筛选刷新并返回第一页" :disabled="listing.busy.value || !table" @click="load(1)">
        <span class="stat-head">
          <span class="stat-label">{{ card.label }}</span>
          <span class="stat-icon" aria-hidden="true">{{ card.icon }}</span>
        </span>
        <span class="stat-value" :title="'detail' in card ? card.detail : undefined">{{ invoiceText(card.value) }}<small v-if="card.unit" class="unit">{{ card.unit }}</small></span>
        <span class="stat-foot">{{ card.foot }}</span>
      </button>
    </div>
    <FinanceToolbar v-if="canExport || canReadReversals">
      <button v-if="canReadReversals" type="button" class="btn" :disabled="blocked" @click="reversal = {}">红冲记录</button>
      <button v-if="canExport" class="btn" type="button" :disabled="blocked" @click="download">{{ action.busy.value ? '正在导出…' : '⇩ 导出发票台账' }}</button>
    </FinanceToolbar>

    <section class="panel">
      <form class="filter-panel filter-row commerce-filters" aria-label="筛选发票" @submit.prevent="load(1, filters)">
        <label class="field">
          <span>抬头 / 单号</span>
          <input v-model="filters.keyword" type="search" maxlength="128" placeholder="请输入发票抬头或单号" />
        </label>
        <label class="field">
          <span>业务类型</span>
          <select v-model="filters.businessType">
            <option :value="undefined">全部类型</option>
            <option v-for="(label, code) in labels.business" :key="code" :value="code">{{ label }}</option>
          </select>
        </label>
        <label class="field">
          <span>发票类型</span>
          <select v-model="filters.invoiceType">
            <option :value="undefined">全部类型</option>
            <option v-for="[code, label] in invoiceTypes" :key="code" :value="code">{{ label }}</option>
          </select>
        </label>
        <div class="filter-actions">
          <button class="btn btn-primary" type="submit" :disabled="listing.busy.value">查询</button>
          <button class="btn" type="button" :disabled="listing.busy.value" @click="reset">重置</button>
        </div>
      </form>
    </section>

    <section ref="listPanel" class="panel invoice-panel" tabindex="-1" :aria-busy="listing.busy.value"
      :style="{ minHeight: listing.busy.value && loadingHeight ? loadingHeight + 'px' : undefined }">
      <nav class="tabs" aria-label="发票业务分组">
        <button v-for="tab in tabs" :key="tab.code ?? 'all'" class="tab" type="button"
          :class="{ 'is-active': applied.businessType === tab.code }" :aria-pressed="applied.businessType === tab.code"
          :disabled="listing.busy.value" @click="changeTab(tab.code)">
          {{ tab.label }}<span v-if="tab.count != null" class="tab-count">{{ tab.count }}</span>
        </button>
      </nav>
      <div class="panel-heading">
        <div><span class="eyebrow">DATA LIST</span><h2>{{ statusText(labels.status, status) }}列表清单</h2></div>
        <div class="right">
          <span class="count-badge">共 {{ table?.total ?? '-' }} 条</span>
          <button v-if="canExport" class="btn btn-sm" type="button" :disabled="blocked" @click="download">导出列表</button>
        </div>
      </div>
      <template v-if="can(menu)">
        <p v-if="listing.busy.value || table?.items.length" class="scroll-hint">左右滚动查看全部列</p>
        <div class="table-wrap" tabindex="0" role="region" :aria-label="pending ? '待开票清单' : '已开票清单'">
          <table class="data-table invoice-table">
            <colgroup>
              <col v-for="(width, i) in [4, 9, 8, 6, 7, 12, 8, 8, 8, 4, 8, 6, 12]" :key="i" :style="{ width: width + '%' }">
            </colgroup>
            <thead>
              <tr>
                <th scope="col">序号</th><th scope="col">发票申请单</th><th scope="col">业务类型</th>
                <th scope="col">申请方</th><th scope="col">关联单号</th><th scope="col">发票抬头</th>
                <th scope="col">纳税人识别号</th><th scope="col">开票金额</th><th scope="col">发票类型</th>
                <th scope="col">税率</th><th scope="col">发票号码</th><th scope="col" class="state-cell">状态</th>
                <th scope="col" class="op-cell">操作</th>
              </tr>
            </thead>
            <tbody v-if="listing.busy.value">
              <tr><td colspan="13"><div class="empty-state" role="status">正在加载发票…</div></td></tr>
            </tbody>
            <tbody v-else-if="listing.error.value">
              <tr><td colspan="13">
                <div class="empty-state" role="alert">
                  <button class="btn btn-sm" type="button" @click="load(requested.page, requested.filters, requested.turn)">重试</button>
                </div>
              </td></tr>
            </tbody>
            <tbody v-else-if="table">
              <tr v-if="!table.items.length"><td colspan="13"><div class="empty-state" role="status"><span class="empty-icon" aria-hidden="true">▤</span>暂无符合条件的数据，请调整筛选条件</div></td></tr>
              <tr v-for="(row, index) in table.items" :key="row.requestNo">
                <td class="idx">{{ (table.page - 1) * table.size + index + 1 }}</td>
                <td v-if="row.businessType === 'SUPPLIER_PAYABLE'">
                  -<small v-if="!pending" class="cell-sub">登记时间 {{ invoiceText(formatCatalogTime(row.createdAt)) }}</small>
                </td>
                <td v-else><b>{{ invoiceText(row.requestNo) }}</b><small class="cell-sub">{{ invoiceText(formatCatalogTime(row.createdAt)) }}</small></td>
                <td><span class="chip" :class="row.businessType === 'MERCHANT_ORDER' ? 'chip-brand' : 'chip-cyan'">
                  {{ invoiceText(statusText(labels.business, row.businessType)) }}
                </span></td>
                <td>{{ invoiceText(row.applicant) }}</td>
                <td>
                  <InvoiceRelations :row="row" :opening-order="openingOrder" @order="openOrder" @payable="openPayable" />
                </td>
                <td>{{ invoiceText(row.title) }}</td>
                <td>{{ invoiceText(row.taxNo) }}</td>
                <td class="money">{{ invoiceText(formatFinanceAmount(row.totalAmount)) }}</td>
                <td>{{ invoiceText(statusText(labels.type, row.invoiceType)) }}</td>
                <td>{{ invoiceTaxLabel(labels.taxHistory, row.taxRate) }}</td>
                <td>{{ invoiceText(row.invoiceNo) }}</td>
                <td class="state-cell"><span class="chip" :class="chipTone(row.status)">{{ invoiceText(statusText(labels.status, row.status)) }}</span></td>
                <td class="op-cell">
                  <div class="op-group">
                    <button v-if="can(menu)" class="op-btn" type="button" @click="showDetail(row, 'view', $event.currentTarget as HTMLElement)">查看</button>
                    <template v-if="pending">
                      <button v-if="canOperateInvoice(row, 'invoicePending.edit', can)" class="op-btn" type="button"
                        @click="showDetail(row, 'edit', $event.currentTarget as HTMLElement)">编辑</button>
                      <UnavailableAction v-else permission="invoicePending.edit" label="编辑"
                        :reason="row.payableNo ? '供应商账款没有独立开票申请，不能编辑。' : '该申请不符合编辑条件，请核对关联订单。'" />
                      <button v-if="canOperateInvoice(row, 'invoicePending.delete', can)" class="op-btn danger" type="button"
                        @click="showDetail(row, 'delete', $event.currentTarget as HTMLElement)">删除</button>
                      <UnavailableAction v-else permission="invoicePending.delete" label="删除"
                        :reason="row.payableNo ? '供应商账款没有独立开票申请，不能删除。' : '当前申请不能撤销。'" />
                      <button v-if="canOperateInvoice(row, 'invoicePending.issue', can)" class="op-btn" type="button"
                        @click="showDetail(row, 'upload', $event.currentTarget as HTMLElement)">上传发票</button>
                      <UnavailableAction v-else permission="invoicePending.issue" label="上传发票" reason="当前单据不符合开票条件，请核对单据状态。" />
                    </template>
                    <template v-else>
                      <button v-if="canOperateInvoice(row, 'invoiceDone.replace', can)" class="op-btn" type="button"
                        title="编辑发票资料并替换原件" @click="showDetail(row, 'upload', $event.currentTarget as HTMLElement)">{{ row.hasFile ? '编辑' : '上传发票' }}</button>
                      <UnavailableAction v-else permission="invoiceDone.replace" label="编辑" reason="当前发票不能更正原件，请核对单据及红冲记录。" />
                      <UnavailableAction permission="invoiceDone.delete" label="删除" reason="已开票记录及原件须保留，不能删除。" />
                    </template>
                    <button v-if="!pending && canOperateInvoice(row, 'invoiceDone.reverse', can)" class="op-btn danger" type="button"
                      @click="reversal = { row }">红冲</button>
                    <InvoiceFileActions v-if="row.hasFile && canOperateInvoice(row, 'invoiceDone.preview', can)" :request-no="row.requestNo" preview-only />
                    <UnavailableAction v-else-if="!pending" permission="invoiceDone.preview" label="发票查看" reason="暂无可查看的发票原件。" />
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <Pager v-if="table" numbered :busy="listing.busy.value" :page="table.page" :size="table.size" :total="table.total" @change="turnPage" />
      </template>
    </section>

    <InvoiceRedDialog v-if="reversal && canReadReversals" :key="reversal.row?.requestNo" :row="reversal.row" @close="reversal = undefined"
      @changed="load(table?.page)" />
    <InvoiceDialog v-if="selected" :key="selected.requestNo + ':' + selected.mode" v-bind="selected" :stage="status" :labels="labels" @saved="saved" @close="closeDetail">
      <template #related="{ row }">
        <InvoiceRelations detail :row="row" :opening-order="openingOrder" @order="openOrder" @payable="openPayable" />
      </template>
    </InvoiceDialog>
    <OrderDetailDialog v-if="order && can(menu) && can('orders')" :order-no="order.no" :labels="order.labels"
      :readonly="!!selected" :invoice-stage="selected ? status : undefined" @close="closeRelated" />
    <LedgerDialog v-if="payableNo && can(menu) && can('payables')" :key="payableNo" :payable-no="payableNo" :readonly="pending || !!selected"
      @close="closeRelated" @saved="payableSaved" />
  </div>
</template>

<style scoped>
[role='alert'] { color: var(--danger); }
.invoice-panel { container-type: inline-size; }
.scroll-hint { display: none; font-size: 12px; color: var(--text-2); margin: 0 16px 8px; }
@container (width < 1140px) {
  .scroll-hint { display: block; }
}
.invoice-table { table-layout: fixed; min-width: 1140px; }
.invoice-table :is(th,td) { padding-inline: 12px; width: auto; min-width: 0; white-space: normal; overflow-wrap: anywhere; }
@container (width < 1450px) {
  .invoice-table :is(th,td) { padding-inline: 6px; }
}
.invoice-table :is(.op-cell,.state-cell) { position: static; box-shadow: none; }
.invoice-table :deep(.related .link-btn), .invoice-table .cell-sub { white-space: normal; overflow-wrap: anywhere; }
.invoice-table .op-group { flex-wrap: wrap; gap: 3px 6px; }
.invoice-table :deep(.op-btn) { padding-inline: 3px; }
.invoice-table .chip { padding-inline: 6px; }
.invoice-table .money { font-variant-numeric: tabular-nums; }
.invoice-table .empty-state { position: sticky; left: 0; width: fit-content; }
.tone-orange .stat-value { font-size: clamp(18px, 1.55vw, 27px); }
.stat-value { display: block; color: var(--text-1); overflow-wrap: anywhere; }
@media (max-width: 960px) {
  .stat-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .stat-value { font-size: 20px; }
  .panel-heading { flex-wrap: wrap; }
}
</style>
