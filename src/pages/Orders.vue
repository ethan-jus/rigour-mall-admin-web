<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { formatCatalogTime } from '../api/catalogTime'
import { ApiError, newRequestKey } from '../api/http'
import {
  chipTone, formatOrderAmount, formatOrderDiscount, invoiceStatusCode, loadOrderLabels, orderLabels, shippingWarehouses, statusText,
} from '../api/orderDisplay'
import { canceledOrderCount, deleteOrder, exportOrders, getOrderView, orderTabMatches, pendingReviews, type OrderFilters, type OrderPage, type OrderSummary, type OrderPaymentStatus, type SettlementMode } from '../api/orders'
import { daysUntilDue, getAccountRules, riskStage, type AccountRules } from '../api/orderSettings'
import { useOrderRead } from '../views/useOrderRead'
import EditorDialog from '../components/EditorDialog.vue'
import ListToolbar from '../views/FinanceToolbar.vue'
import PageTitle from '../components/PageTitle.vue'
import Pager from '../components/Pager.vue'
import { hasGlobalPermission as can, linkFor, staff } from '../router'
import { pageTurnFrom, useListTask } from '../views/useListTask'
import { useTask } from '../task'
import { type PageTurn } from '../api/listPage'
import { toast } from '../toast'
import OrderDetailDialog from '../views/OrderDetailDialog.vue'
import { permittedOperations } from '../views/orderAfterSales'
import { canOpenOrder, type OrderMode } from '../views/orderSales'
import OrderAccountSettingsDialog from '../views/OrderAccountSettingsDialog.vue'
import CashDiscountDialog from '../views/CashDiscountDialog.vue'

type TabStats = OrderPage['stats'] & { canceledOrderCount?: number }

interface OrderTab {
  /** 当前页签限定的支付方式。 */
  mode?: SettlementMode
  /** 实际支付状态，与履约状态和放行阶段无关。 */
  paymentStatus?: OrderPaymentStatus
  /** 基础筛选在授权范围内的分组计数。 */
  total: keyof TabStats
}

const allOrders: OrderTab = { total: 'orderCount' }
const groups: OrderTab[] = [
  { paymentStatus: 'CANCELED', total: 'canceledOrderCount' },
  { mode: 'CASH', paymentStatus: 'UNPAID', total: 'waitingCashOrderCount' },
  { mode: 'CREDIT', paymentStatus: 'UNPAID', total: 'waitingCreditOrderCount' },
  { mode: 'CASH', paymentStatus: 'PAID', total: 'releasedCashOrderCount' },
  { mode: 'CREDIT', paymentStatus: 'PAID', total: 'releasedCreditOrderCount' },
]
const labels = shallowRef(orderLabels({}))
const dictTask = useTask()
const tabs = computed(() => [allOrders, ...groups.filter(tab =>
  tab.paymentStatus && labels.value.paymentStatus[tab.paymentStatus] && (!tab.mode || labels.value.payMode[tab.mode]),
)])
// 列表筛选先账期后现金，页签仍按待支付现金、待支付账期、已支付现金、已支付账期排列。
const paymentModes = computed(() => (['CREDIT', 'CASH'] as const).filter(mode => labels.value.payMode[mode]))
function loadLabels() {
  void dictTask.run(async () => {
    labels.value = await loadOrderLabels()
    if (Object.values(labels.value).some(group => !Object.keys(group).length)) {
      throw new Error('订单字典不完整，请检查系统字典配置。')
    }
  })
}

const filters = ref<OrderFilters>({})
const activeTab = shallowRef<OrderTab>(allOrders)
const selectedOrder = ref<{ row: OrderSummary; mode: OrderMode; focusPendingReview: boolean }>()
const removing = ref<{ orderNo: string; version: number; key: string }>()
const settings = ref<'cash' | 'account'>()
const accountRules = ref<AccountRules>()
const table = ref<OrderPage | null>(null)
const overview = ref<OrderPage['stats'] | null>(null)
const { busy: loading, error, run } = useListTask()
const { busy: exporting, run: runExport } = useTask()
const { busy: deleting, run: runDelete } = useTask()
const accountTask = useTask()
const initialRules = useOrderRead()

function rulesSaved(rules: AccountRules) {
  initialRules.cancel()
  accountTask.error.value = ''
  accountRules.value = rules
}
const applied = shallowRef<OrderFilters>({})
const tabStats = shallowRef<TabStats>()
const canReadAfterSales = computed(() => can('orders') && can('orders.afterSale'))
const pendingSummary = computed(() => canReadAfterSales.value ? pendingReviews(table.value?.stats) : undefined)
const canExportList = computed(() => can('orders') && can('orders.export') && !loading.value && !exporting.value &&
  !error.value && !!table.value && (!applied.value.afterSalePendingReview || !!pendingSummary.value))
let lastPage = 1
let exportFilters: OrderFilters = {}

const orderPanel = ref<HTMLElement>()
const review = ref<{ orderNo: string; overdueDays: number }>()
const cards = computed(() => {
  const stats = overview.value
  const { paymentStatus } = labels.value
  return [
    { label: '订单总数', value: stats?.orderCount, unit: '单', tone: 'violet', icon: '▧', foot: paymentStatus.UNPAID ? '含' + paymentStatus.UNPAID : '' },
    { label: '订单总金额', value: stats && formatOrderAmount(stats.totalPayableAmount), unit: '', tone: 'cyan', icon: '¥', foot: '折后应付' },
    { label: paymentStatus.UNPAID ? paymentStatus.UNPAID + '订单' : '—', value: stats?.pendingPaymentOrderCount, unit: '单', tone: 'orange', icon: '○', foot: '现金 / 账期' },
    { label: paymentStatus.PAID ? paymentStatus.PAID + '订单' : '—', value: stats?.paidOrderCount, unit: '单', tone: 'green', icon: '✓', foot: '进入履约链路', ledger: true, url: can('receivables') ? linkFor('receivables') : undefined },
  ]
})

// 保留最后一次查询，旧请求即便晚到也不能覆盖新筛选、页签和导出范围。
let pending: AbortController | undefined
let pendingKey = ''
onBeforeUnmount(() => {
  pending?.abort()
  pending = undefined
})

let pageTurn: PageTurn | undefined
function turnPage(page: number) {
  if (!table.value || loading.value) return
  return loadPage(page, false, pageTurnFrom(table.value.total, () => {
    lastPage = 1
    overview.value = null
    pageTurn = undefined
  }))
}

function loadPage(page = lastPage, refresh = false, turn?: PageTurn) {
  const filters = applied.value
  const key = JSON.stringify([page, activeTab.value.total, filters.keyword || '', filters.settlementMode,
    filters.paymentStatus, filters.displayStatus, filters.orderDate || '', filters.afterSalePendingReview])
  if (pending && pendingKey === key && !refresh) return
  pageTurn = turn
  pendingKey = key
  lastPage = page
  tabStats.value = undefined
  pending?.abort()
  pending = new AbortController()
  if (loading.value) return
  return run(async () => {
    while (pending) {
      const { signal } = pending
      try {
        const { result, query, tabStats: stats, overview: totals } = await getOrderView(
          applied.value, activeTab.value, lastPage, signal, pageTurn, overview.value,
        )
        if (signal.aborted) continue
        overview.value = totals
        tabStats.value = { ...stats, canceledOrderCount: canceledOrderCount(stats) }
        pageTurn = undefined
        table.value = result
        lastPage = result.page
        exportFilters = query
      } catch (cause) {
        if (!signal.aborted) throw cause
      } finally {
        if (!signal.aborted) pending = undefined
      }
    }
  })
}

function jumpToOrders() {
  if (lastPage !== 1) void turnPage(1)
  orderPanel.value?.scrollIntoView({ block: 'start' })
}

function applyFilters() {
  if (filters.value.afterSalePendingReview && !pendingSummary.value) {
    toast('售后待审核筛选暂不可用，请重置筛选后重试。', 'error')
    return
  }
  applied.value = { ...filters.value, keyword: filters.value.keyword?.trim() }
  if (!orderTabMatches(applied.value, activeTab.value)) activeTab.value = allOrders
  void loadPage(1)
}

function showPendingReviews() {
  if (!pendingSummary.value?.orders || !can('orders.afterSaleReview') || loading.value) return
  filters.value.afterSalePendingReview = true
  applied.value = { ...applied.value, afterSalePendingReview: true }
  void loadPage(1)
}

function selectTab(tab: OrderTab) {
  if (!orderTabMatches(applied.value, tab)) return
  activeTab.value = tab
  void loadPage(1)
}

function resetFilters() {
  filters.value = {}
  applyFilters()
}

// 权限收回时清掉待审条件并让用户重新查询，避免悄悄按更宽的范围导出。
watch(canReadAfterSales, allowed => {
  if (allowed) return
  delete filters.value.afterSalePendingReview
  if (!applied.value.afterSalePendingReview) return
  pending?.abort()
  pending = undefined
  applied.value = { ...applied.value, afterSalePendingReview: undefined }
  table.value = null
  tabStats.value = undefined
  error.value = '售后查看权限已变化，已清除待审核筛选，请重新查询。'
})

function canRun(order: OrderSummary, action: string, permission = 'orders') {
  return canOpenOrder('view', order.allowedActions, can) && can(permission) && order.allowedActions.includes(action)
}

// 售后权限不授予销售改价。进入编辑后仍以单据和明细返回的可用操作为准。
function canEnter(order: OrderSummary, mode: OrderMode) {
  if (canOpenOrder(mode, order.allowedActions, can)) return true
  if (mode !== 'edit' || !canOpenOrder('view', order.allowedActions, can) || !canReadAfterSales.value ||
      order.paymentStatus === 'CANCELED') return false
  if (!order.pendingReviewCount && !['PARTIAL_OUTBOUND', 'PENDING_SIGN', 'COMPLETED'].includes(order.displayStatus ?? '')) return false
  return can('orders.afterSaleApply') ||
    permittedOperations(can, code => !!staff.value?.permissions[code]).some(op => op !== 'DETAIL')
}

function openDetail(order: OrderSummary, mode: OrderMode = 'view', focusPendingReview = false) {
  if (!canEnter(order, mode)) return
  selectedOrder.value = { row: order, mode, focusPendingReview }
}

function startDelete(order: OrderSummary) {
  if (!canRun(order, 'DELETE_ORDER', 'orders.delete')) return
  removing.value = { orderNo: order.orderNo, version: order.version, key: newRequestKey() }
}

function closeDelete() {
  if (!deleting.value) removing.value = undefined
}

function confirmDelete() {
  const order = removing.value
  if (!order || !can('orders') || !can('orders.delete')) return
  void runDelete(async () => {
    try {
      await deleteOrder(order.orderNo, order.version, order.key)
    } catch (cause) {
      // 网络异常可原键重试，权限或版本已变时必须重新选单确认。
      if (cause instanceof ApiError && [403, 404, 409].includes(cause.status)) {
        removing.value = undefined
        overview.value = null
        void loadPage()
      }
      throw cause
    }
    removing.value = undefined
    toast(`订单 ${order.orderNo} 已删除。`)
    overview.value = null
    await loadPage()
  })
}

function refreshOrders() {
  overview.value = null
  void loadPage(lastPage, true)
}

function downloadList() {
  if (!canExportList.value) return
  void runExport(() => exportOrders(exportFilters), '已按当前查询条件导出订单清单。')
}

// 多行时名称和品类只代表首行，数量则是整单实购合计，不能将总量归给首件商品。
function goodsNote(goods: OrderSummary['goods']) {
  const quantity = [goods.quantity, goods.unitName].filter(value => value != null && value !== '').join(' ')
  if (goods.lineCount > 1) return `实购 ${goods.lineCount} 项 · 合计 ${quantity}`
  return [quantity, goods.categoryName].filter(Boolean).join(' · ')
}

// 列表整折保留一位小数。历史精细折扣沿用成交倍率，不向一位小数舍入。
function listDiscount(order: OrderSummary) {
  const rate = order.discountRateBps
  if (order.discountSource === 'NONE') return statusText(labels.value.discountSource, 'NONE')
  if (rate != null && rate > 0 && rate < 10000 && rate % 1000 === 0) return (rate / 1000).toFixed(1) + ' 折'
  return formatOrderDiscount(rate, labels.value.discountSource)
}

// 原型按订单留存天数的三等分展示临期程度，分界日归入风险更高的一档。
// 仅影响列表徽标，不改已配置的内部风控、法务评估或提醒天数。
function dueBadge(term: number, remaining: number) {
  if (remaining < 0) return { color: '#C0392B' }
  if (term < 3) return { label: '临近到期', color: '#E8664C' }
  if (remaining <= Math.floor(term / 3)) return { label: '高风险 / 预警', color: '#E8664C' }
  if (remaining <= Math.floor(term * 2 / 3)) return { label: '中风险 / 关注', color: '#E9B23C' }
  return { label: '正常 / 安全', color: '#2F80ED' }
}

function creditWarning(order: OrderSummary) {
  if (order.settlementMode !== 'CREDIT' || order.paymentStage !== 'RELEASED' || order.paymentStatus === 'CANCELED') return null
  const term = order.creditDays
  if (term == null || !Number.isSafeInteger(term) || term <= 0 || order.paymentWarning?.trim()) return null
  const dueStatus = labels.value.creditDueStatus
  const remaining = daysUntilDue(order.dueDate ?? '')
  if (!Number.isFinite(remaining)) return null
  if (order.paymentStatus === 'PAID') return { label: statusText(dueStatus, 'SETTLED') }
  const ordered = formatCatalogTime(order.createdAt).split(' ')[0]
  const age = -daysUntilDue(ordered)
  const risk = accountRules.value?.risk
  const stage = riskStage(risk, remaining, age)
  const badge = dueBadge(term, remaining)
  const metricDays = risk?.basis === 'AGING' ? age : -remaining
  const control = stage === 'FOLLOW_UP' || stage === 'CONTROL'
  return {
    term: (term > 30 ? '历史留存 · ' : '') + term + ' 天',
    label: badge.label ?? statusText(dueStatus, 'OVERDUE'),
    note: control ? `内部风控 · ${statusText(dueStatus, stage)}（${metricDays}天）` : undefined,
    overdueDays: stage === 'LEGAL_REVIEW' ? -remaining : undefined,
    color: badge.color,
    days: remaining < 0 ? `逾期 ${Math.abs(remaining)} 天` : remaining > term ? `超账期 · 按 ${term} 天计` : `剩 ${remaining} 天`,
  }
}

function loadRules() {
  void accountTask.run(async () => {
    const initial = await initialRules.load(getAccountRules)
    if (initial && !accountRules.value) accountRules.value = initial
  })
}

onMounted(() => {
  if (!can('orders')) return
  loadLabels()
  void loadPage()
  loadRules()
})
</script>

<template>
  <div v-if="can('orders')" class="orders-page">
    <PageTitle eyebrow="MODULE 11 · ORDER CENTER"
      description="小程序订单统一归集，支持现金即时支付、货到付款及可新增或删除的 1 至 30 天账期。历史订单按原签订规则保留。" />

    <div class="stat-grid">
      <component
        v-for="card in cards" :key="card.tone" :is="card.url ? 'RouterLink' : card.ledger ? 'article' : 'button'"
        :to="card.url" :type="card.ledger ? undefined : 'button'"
        :title="card.url ? '查看订单账款' : card.ledger ? undefined : '查看订单清单'"
        :class="['stat-card', 'tone-' + card.tone, { 'is-clickable': card.url || !card.ledger }]"
        @click="!card.ledger && jumpToOrders()"
      >
        <span class="stat-head">
          <span class="stat-label">{{ card.label }}</span><span class="stat-icon" aria-hidden="true">{{ card.icon }}</span>
        </span>
        <span class="stat-value">{{ card.value ?? '—' }}<small v-if="card.unit" class="unit">{{ card.unit }}</small></span>
        <span class="stat-foot">{{ card.foot }}</span>
      </component>
    </div>

    <p v-if="can('orders.priceAdjust')" class="sales-tip">
      符合当前有效规则的待支付现金订单会显示“销售折扣”按钮，可选折扣以当前授权档位为准。未满足金额、地区或交易状态条件的订单不显示该按钮。
    </p>
    <ListToolbar v-if="can('orders.export') || can('orders.cashRules') || can('orders.accountRules') || can('orders.contractTemplates')"
      aria-label="订单操作">
      <button v-if="can('orders.export')" class="btn" type="button" title="按当前查询条件导出全部匹配订单" :disabled="!canExportList" @click="downloadList">
        <span aria-hidden="true">⇩</span> {{ exporting ? '正在导出…' : '导出订单' }}
      </button>
      <button v-if="can('orders.cashRules')" class="btn btn-soft" type="button" @click="settings = 'cash'">
        <span aria-hidden="true">🎁</span> 现金折扣定期配置
      </button>
      <button v-if="can('orders.accountRules') || can('orders.contractTemplates')" class="btn btn-soft" type="button" @click="settings = 'account'">
        <span aria-hidden="true">⚙</span> 账期规则和合同模块配置
      </button>
    </ListToolbar>

    <section class="panel">
      <button v-if="accountTask.error.value" class="btn btn-sm" type="button" @click="loadRules">重新加载账期预警规则</button>
      <button v-if="dictTask.error.value" class="btn btn-sm" type="button" @click="loadLabels">重新加载订单字典</button>
      <form class="filter-panel filter-row commerce-filters" aria-label="筛选订单" @submit.prevent="applyFilters">
        <label class="field">
          <span>订单号 / 俱乐部 / 用户</span>
          <input v-model="filters.keyword" type="search" placeholder="请输入订单号或客户" maxlength="100" />
        </label>
        <label class="field">
          <span>支付方式</span>
          <select v-model="filters.settlementMode">
            <option :value="undefined">全部方式</option>
            <option v-for="mode in paymentModes" :key="mode" :value="mode">{{ labels.payMode[mode] }}</option>
          </select>
        </label>
        <label class="field">
          <span>支付状态</span>
          <select v-model="filters.paymentStatus">
            <option :value="undefined">全部状态</option>
            <option v-for="(label, code) in labels.paymentStatus" :key="code" :value="code">{{ label }}</option>
          </select>
        </label>
        <label class="field">
          <span>订单状态</span>
          <select v-model="filters.displayStatus">
            <option :value="undefined">全部状态</option>
            <option v-for="(label, code) in labels.orderStatus" :key="code" :value="code">{{ label }}</option>
          </select>
        </label>
        <label class="field">
          <span>下单日期</span>
          <input v-model="filters.orderDate" type="date" />
        </label>
        <!-- 无待审记录时保持原型的五项筛选。应用筛选后即使切到空分组也能取消。 -->
        <label v-if="pendingSummary && (pendingSummary.orders || filters.afterSalePendingReview || applied.afterSalePendingReview)" class="field">
          <span>售后审核</span>
          <select v-model="filters.afterSalePendingReview">
            <option :value="undefined">全部订单</option>
            <option :value="true">售后待审核</option>
          </select>
        </label>
        <div class="filter-actions">
          <button class="btn btn-primary" type="submit" :aria-busy="loading">查询</button>
          <button class="btn" type="button" @click="resetFilters">重置</button>
        </div>
      </form>
    </section>

    <section ref="orderPanel" class="panel order-panel" :aria-busy="loading" aria-labelledby="order-list-title">
      <nav class="tabs" aria-label="订单支付分组">
        <button
          v-for="tab in tabs" :key="tab.total" type="button" class="tab" :class="{ 'is-active': activeTab === tab }"
          :aria-pressed="activeTab === tab" :disabled="!orderTabMatches(applied, tab)"
          :title="!orderTabMatches(applied, tab) ? '请先调整支付方式或支付状态筛选' : undefined" @click="selectTab(tab)"
        >
          <template v-if="tab.paymentStatus">{{ labels.paymentStatus[tab.paymentStatus] }}<template v-if="tab.mode"> · {{ labels.payMode[tab.mode] }}</template></template>
          <template v-else>全部订单</template>
          <span v-if="tabStats?.[tab.total] != null" class="tab-count">{{ tabStats[tab.total] }}</span>
        </button>
      </nav>
      <div v-if="!loading && !error && pendingSummary?.orders && can('orders.afterSaleReview')" class="review-notice" role="status">
        <span>当前分组有 <b>{{ pendingSummary.orders }}</b> 笔订单，共 <b>{{ pendingSummary.cases }}</b> 张售后单待审核。</span>
        <button v-if="!applied.afterSalePendingReview" class="link-btn" type="button" @click="showPendingReviews">仅看待审核订单</button>
      </div>
      <div class="panel-heading">
        <div><span class="eyebrow">DATA LIST</span><h2 id="order-list-title">订单列表清单</h2></div>
        <div class="right">
          <span class="count-badge">共 {{ error ? '—' : table?.total ?? '—' }} 条</span>
          <button v-if="can('orders.export')" class="btn btn-sm" type="button" title="按当前查询条件导出全部匹配订单" :disabled="!canExportList" @click="downloadList">
            {{ exporting ? '正在导出…' : '导出列表' }}
          </button>
        </div>
      </div>
      <p v-if="loading" class="empty-state" role="status">正在加载订单…</p>
      <div v-else-if="error" class="order-list-feedback" role="alert">
        <button class="btn btn-sm" type="button" @click="loadPage(lastPage, false, pageTurn)">重试</button>
      </div>
      <template v-else-if="table">
        <p v-if="table.items.length" class="order-scroll-hint">左右滚动查看全部列</p>
        <div class="table-wrap" tabindex="0" role="region" aria-label="订单数据表">
          <table class="data-table order-list-table">
            <thead>
              <tr>
                <th scope="col">序号</th><th scope="col">订单编号</th><th scope="col">下单俱乐部</th>
                <th scope="col">下单用户</th><th scope="col">商品明细</th><th scope="col">订单金额</th>
                <th scope="col">折扣</th><th scope="col">应付金额</th><th scope="col">发货仓</th>
                <th scope="col">订单状态</th><th scope="col">支付方式</th><th scope="col">支付状态</th>
                <th scope="col">发票</th><th scope="col" class="op-cell">操作</th>
                <th scope="col" :title="accountTask.error.value">账期预警</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!table.items.length">
                <td colspan="15"><div class="empty-state" role="status"><span class="empty-icon" aria-hidden="true">▤</span>暂无符合条件的数据，请调整筛选条件</div></td>
              </tr>
              <tr v-for="(order, index) in table.items" :key="order.orderNo">
                <td class="idx">{{ (table.page - 1) * table.size + index + 1 }}</td>
                <td class="order-number">
                  <strong>{{ order.orderNo }}</strong><small class="order-cell-note">{{ formatCatalogTime(order.createdAt) }}</small>
                  <button v-if="pendingSummary && (order.pendingReviewCount ?? 0) > 0 && canRun(order, 'VIEW_ORDER') &&
                    (can('orders.afterSaleReview') || applied.afterSalePendingReview)"
                    type="button" class="link-btn" @click="openDetail(order, can('orders.afterSaleReview') && canEnter(order, 'edit') ? 'edit' : 'view', true)">
                    售后待审核 {{ order.pendingReviewCount }} 张
                  </button>
                </td>
                <td>{{ order.clubName || '—' }}</td>
                <td>{{ order.buyerName || '—' }}</td>
                <td class="order-goods">
                  {{ order.goods.productName || '—' }}<template v-if="order.goods.lineCount > 1 && order.goods.productName"> 等</template>
                  <small class="order-cell-note">{{ goodsNote(order.goods) }}</small>
                  <button v-if="canRun(order, 'VIEW_ORDER')" type="button" class="link-btn" @click="openDetail(order)">完整明细</button>
                </td>
                <td class="money">{{ formatOrderAmount(order.goodsAmount) }}</td>
                <td class="order-discount-cell">
                  <span :class="{ 'order-discount': order.discountRateBps != null && order.discountRateBps < 10000 }">
                    {{ listDiscount(order) }}
                  </span>
                  <small v-if="order.discountSource === 'SALES_OVERRIDE'" class="order-cell-note">销售设置</small>
                </td>
                <td class="money">{{ formatOrderAmount(order.payableAmount) }}</td>
                <td class="order-tags">
                  <span
                    v-for="warehouse in shippingWarehouses(order.warehouseNames)" :key="warehouse" class="chip"
                    :class="warehouse === '-' ? 'chip-muted' : warehouse === '总部仓' ? 'chip-warn' : 'chip-brand'"
                  >{{ warehouse }}</span>
                </td>
                <td><span class="chip" :class="chipTone(order.displayStatus)">{{ statusText(labels.orderStatus, order.displayStatus) }}</span></td>
                <td><span class="chip" :class="order.settlementMode === 'CASH' ? 'chip-info' : 'chip-warn'">{{ statusText(labels.payMode, order.settlementMode) }}</span></td>
                <td><span class="chip" :class="order.paymentStatus === 'PAID' ? 'chip-brand' : chipTone(order.paymentStatus)">{{ statusText(labels.paymentStatus, order.paymentStatus) }}</span></td>
                <td>
                  <span class="chip" :class="invoiceStatusCode(order.invoiceStatus) === 'NOT_APPLIED' ? 'chip-info' : chipTone(order.invoiceStatus)">{{ statusText(labels.invoiceStatus, invoiceStatusCode(order.invoiceStatus)) }}</span>
                </td>
                <td class="op-cell">
                  <div class="op-group order-row-actions">
                    <button v-if="canRun(order, 'VIEW_ORDER')" type="button" class="op-btn" @click="openDetail(order)">查看</button>
                    <button v-if="canEnter(order, 'edit')" type="button" class="op-btn" @click="openDetail(order, 'edit')">编辑</button>
                    <button v-if="canRun(order, 'DELETE_ORDER', 'orders.delete')" type="button" class="op-btn danger" @click="startDelete(order)">删除</button>
                    <button v-if="canOpenOrder('discount', order.allowedActions, can)" type="button" class="op-btn" @click="openDetail(order, 'discount')">销售折扣</button>
                  </div>
                </td>
                <td class="order-warning-cell">
                  <span v-for="warning in [creditWarning(order)]" :key="order.orderNo" class="order-warning-stack">
                    <small v-if="warning?.term" class="order-warning-term">{{ warning.term }}</small>
                    <span v-if="warning" class="order-warning" :class="{ 'order-warning-na': !warning.color }" :style="{ '--warning-color': warning.color }" :title="order.dueDate || undefined">
                      <i v-if="warning.color" aria-hidden="true" />{{ warning.label }} <small v-if="warning.days">{{ warning.days }}</small>
                    </span>
                    <span v-else class="order-warning order-warning-na">—</span>
                    <small v-if="warning?.note" class="order-cell-note">{{ warning.note }}</small>
                    <button v-if="warning?.overdueDays && canRun(order, 'VIEW_ORDER')" type="button" class="link-btn review-link"
                      @click="review = { orderNo: order.orderNo, overdueDays: warning.overdueDays }">
                      内部 · 逾期90天人工法务评估
                    </button>
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <Pager numbered :busy="loading" :page="table.page" :total="table.total" :size="table.size" @change="turnPage" />
      </template>
    </section>

    <EditorDialog v-if="review && can('orders')" :title="'人工法务评估 · ' + review.orderNo" eyebrow="MANUAL REVIEW ONLY" @close="review = undefined">
      <p>此订单已逾期 {{ review.overdueDays }} 天。此处仅提供人工核对说明，不创建诉讼、扣款或自动法务任务。</p>
      <p>请由授权人员核对合同版本、签收履约凭证、应收及回款记录和沟通记录，再决定后续处理方式。</p>
      <template #footer>
        <button class="btn btn-primary" type="button" @click="review = undefined">关闭</button>
      </template>
    </EditorDialog>
    <OrderDetailDialog
      v-if="selectedOrder && canEnter(selectedOrder.row, selectedOrder.mode)" :key="selectedOrder.row.orderNo" :order-no="selectedOrder.row.orderNo" :mode="selectedOrder.mode" :labels="labels"
      manage-after-sales :focus-pending-review="selectedOrder.focusPendingReview"
      @close="selectedOrder = undefined" @saved="refreshOrders" @refresh="refreshOrders"
    />
    <CashDiscountDialog :labels="labels" v-if="settings === 'cash' && can('orders.cashRules')" @close="settings = undefined" @changed="loadPage(lastPage, true)" />
    <OrderAccountSettingsDialog :labels="labels" v-if="settings === 'account' && (can('orders.accountRules') || can('orders.contractTemplates'))"
      @close="settings = undefined" @saved="rulesSaved" />
    <EditorDialog v-if="removing && can('orders') && can('orders.delete')" title="删除订单" eyebrow="ORDER DELETE" size="sm" @close="closeDelete">
      <p>确定删除订单 <strong>{{ removing.orderNo }}</strong>？删除后该订单将从列表中移除。</p>
      <template #footer>
        <button class="btn" type="button" :disabled="deleting" @click="closeDelete">取消</button>
        <button class="btn btn-primary" type="button" :disabled="deleting" @click="confirmDelete">
          {{ deleting ? '正在删除…' : '确认删除' }}
        </button>
      </template>
    </EditorDialog>
  </div>
</template>

<style scoped>
.order-panel { scroll-margin-top: 76px; container-type: inline-size; }
.stat-value, .review-link { display: block; }
.review-link { margin-top: 4px; }
.sales-tip {
  margin: 0 0 14px; padding: 11px 14px; border-radius: 10px;
  border: 1px solid var(--warn); background: var(--warn-soft); color: var(--warn);
  font-size: 11.8px; line-height: 1.7;
}
.review-notice { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; padding: 10px 18px; font-size: 12px; background: var(--warn-soft); }
.stat-value { overflow-wrap: anywhere; }
@media (max-width: 1120px) { .stat-card.tone-cyan .stat-value { font-size: 20px; } }
.order-scroll-hint { display: none; margin: 0 16px 8px; color: var(--text-2); font-size: 12px; }
@container (width < 950px) {
  .order-scroll-hint { display: block; }
}
/* 与原型 8 的数据表一致。由内容决定列宽，滚动容器只固定操作列。 */
.order-list-table { table-layout: auto; }
.order-list-table th, .order-list-table td { padding: 11px 12px; white-space: nowrap; }
.order-list-table th:first-child { width: 56px; }
.order-list-table .empty-state { position: sticky; left: 0; width: fit-content; }
.order-warning-stack { display: inline-flex; flex-direction: column; gap: 3px; align-items: flex-start; }
.order-warning-term { font-size: 10px; color: var(--text-3); letter-spacing: .3px; }
.order-warning {
  display: inline-flex; align-items: center; gap: 6px; padding: 3px 9px 3px 7px;
  border-radius: 20px; border: 1px solid var(--line); border-left: 3px solid var(--warning-color, var(--text-3));
  background: var(--surface-2); color: var(--text-1); font-size: 10.5px; line-height: 1.4; font-weight: 700;
}
.order-warning i { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--warning-color); box-shadow: 0 0 0 2px var(--surface); }
.order-warning small { color: var(--text-3); font-size: 10px; font-weight: 400; }
.order-warning-na { border-left-color: var(--line-strong); color: var(--text-3); background: transparent; font-weight: 400; }
.order-discount { color: var(--danger); font-weight: 700; }
.order-cell-note { display: block; margin-top: 3px; color: var(--text-3); font-size: 10.5px; }
.order-tags .chip { padding: 2px 7px; border-radius: 6px; font-size: 10px; }
.order-tags .chip::before { content: none; }
.order-tags .chip + .chip { margin-left: 4px; }
.order-list-feedback { display: flex; align-items: center; justify-content: center; gap: 10px; padding: 32px 16px; color: var(--danger); }
</style>
