<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { formatCatalogTime } from '../api/catalogTime'
import { ApiError, newRequestKey } from '../api/http'
import {
  chipTone, paymentModeLabel, formatOrderAmount, formatOrderDiscount, invoiceStatusCode, loadOrderLabels, orderLabels, shippingWarehouses, statusText,
} from '../api/orderDisplay'
import { deleteOrder, exportOrders, getOrderList, getOrders, orderTabMatches, pendingReviews, type OrderFilters, type OrderPage, type OrderSummary, type OrderPaymentStatus, type SettlementMode } from '../api/orders'
import { daysUntilDue, getAccountRules, riskStage, type AccountRules } from '../api/orderSettings'
import { useOrderRead } from '../views/useOrderRead'
import EditorDialog from '../components/EditorDialog.vue'
import PageTitle from '../components/PageTitle.vue'
import Pager from '../components/Pager.vue'
import { hasGlobalPermission as can, linkFor } from '../router'
import { pageTurnFrom, useListTask } from '../views/useListTask'
import { useTask } from '../task'
import { type PageTurn } from '../api/listPage'
import { toast } from '../toast'
import OrderDetailDialog from '../views/OrderDetailDialog.vue'
import { canOpenOrder, type OrderMode } from '../views/orderSales'
import OrderAccountSettingsDialog from '../views/OrderAccountSettingsDialog.vue'
import CashDiscountDialog from '../views/CashDiscountDialog.vue'

interface OrderTab {
  /** 当前页签限定的支付方式。 */
  mode?: SettlementMode
  /** 实际支付状态，与履约状态和放行阶段无关。 */
  paymentStatus?: OrderPaymentStatus
  /** 后端按当前授权范围汇总的订单数。 */
  total: keyof OrderPage['stats']
}

const allOrders: OrderTab = { total: 'orderCount' }
const groups: OrderTab[] = [
  { mode: 'CASH', paymentStatus: 'UNPAID', total: 'waitingCashOrderCount' },
  { mode: 'CREDIT', paymentStatus: 'UNPAID', total: 'waitingCreditOrderCount' },
  { mode: 'CASH', paymentStatus: 'PAID', total: 'releasedCashOrderCount' },
  { mode: 'CREDIT', paymentStatus: 'PAID', total: 'releasedCreditOrderCount' },
]
const labels = shallowRef(orderLabels({}))
const dictTask = useTask()
const tabs = computed(() => [allOrders, ...groups.filter(tab =>
  tab.mode && tab.paymentStatus && labels.value.payMode[tab.mode] && labels.value.paymentStatus[tab.paymentStatus],
)])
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
const selectedOrder = ref<{ orderNo: string; mode: OrderMode; allowedActions: string[]; focusPendingReview: boolean }>()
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
const tabStats = shallowRef<OrderPage['stats']>()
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
  const { paymentStatus, payMode } = labels.value
  return [
    { label: '订单总数', value: stats?.orderCount, unit: '单', tone: 'violet', icon: '▧', foot: paymentStatus.UNPAID ? '含' + paymentStatus.UNPAID : '' },
    { label: '订单总金额', value: stats && formatOrderAmount(stats.totalPayableAmount), unit: '', tone: 'cyan', icon: '¥', foot: '折后应付' },
    { label: paymentStatus.UNPAID ? paymentStatus.UNPAID + '订单' : '—', value: stats?.pendingPaymentOrderCount, unit: '单', tone: 'orange', icon: '○', foot: Object.values(payMode).join(' / ') },
    { label: paymentStatus.PAID ? paymentStatus.PAID + '订单' : '—', value: stats?.paidOrderCount, unit: '单', tone: 'green', icon: '✓', foot: '按实际结清统计', ledger: true, url: can('receivables') ? linkFor('receivables') : undefined },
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
      const filtered = Object.values(applied.value).some(Boolean)
      try {
        const [{ result, query, tabStats: stats }, total] = await Promise.all([
          getOrderList(applied.value, activeTab.value, lastPage, signal, pageTurn),
          filtered && !overview.value ? getOrders({}, 1, 1, signal) : null,
        ])
        if (signal.aborted) continue
        if (!filtered) overview.value = stats
        else if (total) overview.value = total.stats
        tabStats.value = stats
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

function openDetail(order: OrderSummary, mode: OrderMode = 'view', focusPendingReview = false) {
  if (!canOpenOrder(mode, order.allowedActions, can)) return
  selectedOrder.value = { orderNo: order.orderNo, mode, allowedActions: order.allowedActions, focusPendingReview }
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

function creditWarning(order: OrderSummary) {
  if (order.settlementMode !== 'CREDIT' || order.paymentStage !== 'RELEASED' || order.creditDays === 0 || order.paymentStatus === 'CANCELED') return null
  if (order.paymentWarning?.trim()) return null
  const dueStatus = labels.value.creditDueStatus
  if (order.paymentStatus === 'PAID') return { label: statusText(dueStatus, 'SETTLED') }
  const remaining = daysUntilDue(order.dueDate ?? '')
  if (!Number.isFinite(remaining)) return null
  const ordered = formatCatalogTime(order.createdAt).split(' ')[0]
  const stage = riskStage(accountRules.value?.risk, remaining, -daysUntilDue(ordered))
  const reminder = remaining >= 0 && remaining <= (accountRules.value?.remindDays ?? -1)
  return {
    label: reminder && stage === 'NOT_DUE' ? '到期提醒' : statusText(dueStatus, stage),
    overdueDays: stage === 'LEGAL_REVIEW' ? -remaining : undefined,
    color: stage === 'LEGAL_REVIEW' || stage === 'CONTROL' ? '#ba2640' : remaining < 0 || reminder || stage === 'FOLLOW_UP' ? '#e99b22' : '#387fed',
    days: remaining < 0 ? `逾期 ${Math.abs(remaining)} 天` : remaining === 0 ? '今日到期' : `剩 ${remaining} 天`,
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
    <PageTitle eyebrow="MODULE 11 · ORDER CENTER" />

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

    <section v-if="can('orders.export') || can('orders.cashRules') || can('orders.accountRules') || can('orders.contractTemplates')"
      class="panel order-toolbar" aria-label="订单操作">
      <span class="eyebrow">OPERATIONS · 操作区</span>
      <div class="order-toolbar-buttons">
        <button v-if="can('orders.export')" class="btn" type="button" title="按当前查询条件导出全部匹配订单" :disabled="!canExportList" @click="downloadList">
          {{ exporting ? '正在导出…' : '⇩ 导出订单' }}
        </button>
        <button v-if="can('orders.cashRules')" class="btn btn-soft" type="button" @click="settings = 'cash'">现金折扣定期配置</button>
        <button v-if="can('orders.accountRules') || can('orders.contractTemplates')" class="btn btn-soft" type="button" @click="settings = 'account'">账期规则和合同模块配置</button>
      </div>
    </section>

    <section class="panel">
      <button v-if="accountTask.error.value" class="btn btn-sm" type="button" @click="loadRules">重新加载账期预警规则</button>
      <button v-if="dictTask.error.value" class="btn btn-sm" type="button" @click="loadLabels">重新加载订单字典</button>
      <form class="filter-panel filter-row" aria-label="筛选订单" @submit.prevent="applyFilters">
        <label class="field">
          <span>订单号 / 俱乐部 / 用户</span>
          <input v-model="filters.keyword" type="search" placeholder="请输入订单号或客户" maxlength="100" />
        </label>
        <label class="field">
          <span>支付方式</span>
          <select v-model="filters.settlementMode">
            <option :value="undefined">全部方式</option>
            <option v-for="(label, code) in labels.payMode" :key="code" :value="code">{{ label }}</option>
          </select>
        </label>
        <label class="field">
          <span>支付状态</span>
          <select v-model="filters.paymentStatus">
            <option :value="undefined">全部支付状态</option>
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
        <label v-if="pendingSummary" class="field">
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
          <template v-if="tab.paymentStatus && tab.mode">{{ labels.paymentStatus[tab.paymentStatus] }} · {{ labels.payMode[tab.mode] }}</template>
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
            <colgroup>
              <col style="width: 32px" /><col style="width: 11.5%" /><col style="width: 6.75%" /><col style="width: 6%" />
              <col /><col span="2" style="width: 7%" /><col style="width: 6%" />
              <col style="width: 7.5%" /><col style="width: 5%" /><col style="width: 7%" />
              <col style="width: 6.25%" /><col style="width: 6%" /><col style="width: 7%" />
              <col style="width: var(--pin-right)" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">序号</th><th scope="col">订单编号</th><th scope="col">下单俱乐部</th>
                <th scope="col">下单用户</th><th scope="col">商品明细</th><th scope="col">订单金额</th>
                <th scope="col">支付方式</th><th scope="col">支付状态</th>
                <th scope="col" :title="accountTask.error.value">账期预警</th><th scope="col">折扣</th><th scope="col">应付金额</th>
                <th scope="col">发货仓</th><th scope="col">发票</th><th scope="col" class="state-cell">订单状态</th>
                <th scope="col" class="op-cell">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!table.items.length">
                <td colspan="15"><div class="empty-state" role="status">暂无符合条件的订单。</div></td>
              </tr>
              <tr v-for="(order, index) in table.items" :key="order.orderNo">
                <td class="idx">{{ (table.page - 1) * table.size + index + 1 }}</td>
                <td class="order-number">
                  <strong>{{ order.orderNo }}</strong><small class="order-cell-note">{{ formatCatalogTime(order.createdAt) }}</small>
                  <button v-if="pendingSummary && (order.pendingReviewCount ?? 0) > 0 && canRun(order, 'VIEW_ORDER') &&
                    (can('orders.afterSaleReview') || applied.afterSalePendingReview)"
                    type="button" class="link-btn" @click="openDetail(order, 'view', true)">
                    售后待审核 {{ order.pendingReviewCount }} 张
                  </button>
                </td>
                <td>{{ order.clubName || '—' }}</td>
                <td>{{ order.buyerName || '—' }}</td>
                <td class="order-goods">
                  <strong>{{ order.goods.productName || '—' }}<template v-if="order.goods.lineCount > 1 && order.goods.productName"> 等</template></strong>
                  <small class="order-cell-note">{{ goodsNote(order.goods) }}</small>
                  <button v-if="canRun(order, 'VIEW_ORDER')" type="button" class="link-btn" @click="openDetail(order)">完整明细</button>
                </td>
                <td class="money">{{ formatOrderAmount(order.goodsAmount) }}</td>
                <td><span class="chip" :class="chipTone(order.settlementMode)">{{ paymentModeLabel(labels, order.settlementMode, order.termCode, order.creditDays) }}</span></td>
                <td><span class="chip" :class="chipTone(order.paymentStatus)">{{ statusText(labels.paymentStatus, order.paymentStatus) }}</span></td>
                <td class="order-warning-cell">
                  <template v-for="warning in [creditWarning(order)]" :key="order.orderNo">
                    <small v-if="warning && order.dueDate" class="order-cell-note">{{ order.dueDate }} 到期</small>
                    <span v-if="warning" class="order-warning" :style="{ '--warning-color': warning.color }" :title="order.dueDate || undefined">
                      <i v-if="warning.color" aria-hidden="true" />{{ warning.label }} <small v-if="warning.days">{{ warning.days }}</small>
                    </span>
                    <span v-else class="order-warning">—</span>
                    <button v-if="warning?.overdueDays && canRun(order, 'VIEW_ORDER')" type="button" class="link-btn review-link"
                      @click="review = { orderNo: order.orderNo, overdueDays: warning.overdueDays }">
                      内部 · 逾期90天人工法务评估
                    </button>
                  </template>
                </td>
                <td class="order-discount-cell">
                  <b :class="{ 'order-discount': order.discountRateBps != null && order.discountRateBps < 10000 }">
                    {{ order.discountSource === 'NONE' ? statusText(labels.discountSource, order.discountSource) : formatOrderDiscount(order.discountRateBps, labels.discountSource) }}
                  </b>
                  <small v-if="order.discountSource === 'SALES_OVERRIDE'" class="order-cell-note">{{ statusText(labels.discountSource, order.discountSource) }}</small>
                </td>
                <td class="money">{{ formatOrderAmount(order.payableAmount) }}</td>
                <td class="order-tags">
                  <span
                    v-for="warehouse in shippingWarehouses(order.warehouseNames)" :key="warehouse" class="chip"
                    :class="warehouse === '-' ? 'chip-muted' : 'chip-brand'"
                  >{{ warehouse }}</span>
                </td>
                <td>
                  <span class="chip" :class="chipTone(order.invoiceStatus)">{{ statusText(labels.invoiceStatus, invoiceStatusCode(order.invoiceStatus)) }}</span>
                </td>
                <td class="state-cell"><span class="chip" :class="chipTone(order.displayStatus)">{{ statusText(labels.orderStatus, order.displayStatus) }}</span></td>
                <td class="op-cell">
                  <div class="order-row-actions">
                    <button v-if="canRun(order, 'VIEW_ORDER')" type="button" class="link-btn" @click="openDetail(order)">查看</button>
                    <button v-if="canOpenOrder('edit', order.allowedActions, can)" type="button" class="link-btn" @click="openDetail(order, 'edit')">编辑</button>
                    <button v-if="canRun(order, 'DELETE_ORDER', 'orders.delete')" type="button" class="link-btn order-danger" @click="startDelete(order)">删除</button>
                    <button v-if="canOpenOrder('discount', order.allowedActions, can)" type="button" class="link-btn" @click="openDetail(order, 'discount')">销售折扣</button>
                  </div>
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
      v-if="selectedOrder && canOpenOrder(selectedOrder.mode, selectedOrder.allowedActions, can)" :key="selectedOrder.orderNo" :order-no="selectedOrder.orderNo" :mode="selectedOrder.mode" :labels="labels"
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
.review-notice { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; padding: 10px 18px; font-size: 12px; background: var(--warn-soft); }
.stat-value { overflow-wrap: anywhere; }
@media (max-width: 1120px) { .stat-card.tone-cyan .stat-value { font-size: 20px; } }
.order-scroll-hint { display: none; margin: 0 16px 8px; color: var(--text-2); font-size: 12px; }
@container (width < 950px) {
  .order-scroll-hint { display: block; }
}
/* 状态列偏移与操作列共用同一宽度，商品明细吸收余量，长文本不得撑开表格。 */
.order-list-table { min-width: 950px; table-layout: fixed; --pin-right: max(68px, 7cqi); }
.order-list-table th, .order-list-table td { padding-inline: 4px; white-space: normal; overflow-wrap: anywhere; }
.order-list-table .money, .order-number strong, .order-discount-cell b { font-size: clamp(11px, 1cqi, 12px); letter-spacing: -.15px; }
.order-number strong { display: block; word-break: break-all; text-wrap: balance; }
.order-list-table .order-discount-cell { padding-inline: 2px; }
.order-list-table .chip { max-width: 100%; padding-inline: 4px; gap: 3px; white-space: normal; word-break: keep-all; }
.order-list-table .chip::before { flex-shrink: 0; }
.order-list-table .op-cell { position: sticky; }
.order-list-table .empty-state { position: sticky; left: 0; width: fit-content; }
.order-list-table:not(:has(.order-row-actions > button:nth-child(2))) { --pin-right: max(46px, 4cqi); }
@media (max-width: 620px) { .order-list-table .state-cell { position: static; box-shadow: none; } }
.order-toolbar, .order-toolbar-buttons, .order-row-actions { display: flex; flex-wrap: wrap; gap: 7px; }
.order-toolbar { align-items: center; justify-content: space-between; padding: 12px 16px; background: var(--surface-2); }
.tab-count { margin-left: 4px; padding: 2px 6px; border-radius: 99px; background: var(--brand-soft); color: var(--brand-ink); font-size: 10px; }
.order-row-actions .link-btn { white-space: nowrap; }
.order-warning { display: inline-block; max-width: 100%; margin-top: 3px; padding: 3px 4px; border: 1px solid var(--line); border-left: 3px solid var(--warning-color, var(--line)); border-radius: 12px; font-size: 11px; }
.order-warning i { display: inline-block; width: 7px; height: 7px; margin-right: 3px; border-radius: 50%; background: var(--warning-color); }
.order-warning small { display: block; color: var(--text-3); }
.order-danger { color: var(--danger); }
.order-cell-note { display: block; margin-top: 3px; color: var(--text-3); font-size: 11px; }
.order-list-table .link-btn { max-width: 100%; margin-top: 2px; overflow-wrap: anywhere; text-align: left; }
.order-discount { color: var(--danger); }
.order-tags .chip { display: flex; width: fit-content; }
.order-tags .chip + .chip { margin-top: 4px; }
.order-list-feedback { display: flex; align-items: center; justify-content: center; gap: 10px; padding: 32px 16px; color: var(--danger); }
</style>
