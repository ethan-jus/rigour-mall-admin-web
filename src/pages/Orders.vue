<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { formatCatalogTime } from '../api/catalogTime'
import { newRequestKey } from '../api/http'
import {
  chipTone, formatOrderAmount, formatOrderDiscount, loadOrderLabels, orderLabels, statusText,
} from '../api/orderDisplay'
import { deleteOrder, exportOrders, getOrders, type OrderFilters, type OrderPage, type OrderSummary, type OrderPaymentStatus, type SettlementMode } from '../api/orders'
import { daysUntilDue, getAccountRules, warningTier, type AccountRules } from '../api/orderSettings'
import EditorDialog from '../components/EditorDialog.vue'
import PageTitle from '../components/PageTitle.vue'
import Pager from '../components/Pager.vue'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'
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

const pageSize = 20
const filters = ref<OrderFilters>({})
const activeTab = shallowRef<OrderTab>(allOrders)
const selectedOrder = ref<{ orderNo: string; mode: OrderMode }>()
const removing = ref<{ orderNo: string; version: number; key: string }>()
const settings = ref<'cash' | 'account'>()
const accountRules = ref<AccountRules>()
const table = ref<OrderPage | null>(null)
const overview = ref<OrderPage['stats'] | null>(null)
const { busy: loading, error, run } = useTask()
const { busy: exporting, error: exportError, notice: exportNotice, run: runExport } = useTask()
const { busy: deleting, error: deleteError, run: runDelete } = useTask()
const accountTask = useTask()
const notice = ref('')
let lastRequest: { page: number; filters: OrderFilters } = { page: 1, filters: {} }

const cards = computed(() => {
  const stats = overview.value
  const { paymentStatus, payMode } = labels.value
  return [
    { label: '订单总数', value: stats?.orderCount, unit: '单', tone: 'violet', icon: '▧', foot: paymentStatus.UNPAID ? '含' + paymentStatus.UNPAID : '' },
    { label: '订单总金额', value: stats && formatOrderAmount(stats.totalPayableAmount), unit: '', tone: 'cyan', icon: '¥', foot: '折后应付' },
    { label: paymentStatus.UNPAID ? paymentStatus.UNPAID + '订单' : '—', value: stats?.pendingPaymentOrderCount, unit: '单', tone: 'orange', icon: '○', foot: Object.values(payMode).join(' / ') },
    { label: paymentStatus.PAID ? paymentStatus.PAID + '订单' : '—', value: stats?.paidOrderCount, unit: '单', tone: 'green', icon: '✓', foot: '按实际结清统计' },
  ]
})

function loadPage(page = lastRequest.page, query = lastRequest.filters) {
  if (loading.value) return
  lastRequest = { page, filters: { ...query } }
  return run(async () => {
    const result = await getOrders(lastRequest.filters, page, pageSize)
    if (!Object.values(lastRequest.filters).some(Boolean)) overview.value = result.stats
    const lastPage = Math.max(1, Math.ceil(result.total / result.size))
    table.value = page > lastPage ? await getOrders(lastRequest.filters, lastPage, pageSize) : result
    lastRequest.page = table.value.page
  })
}

function applyFilters() {
  if (loading.value) return
  const { settlementMode, paymentStatus } = filters.value
  activeTab.value = tabs.value.find(tab => tab.mode === settlementMode && tab.paymentStatus === paymentStatus) ?? allOrders
  void loadPage(1, { ...filters.value, keyword: filters.value.keyword?.trim() })
}

function selectTab(tab: OrderTab) {
  if (loading.value) return
  filters.value.settlementMode = tab.mode
  filters.value.paymentStatus = tab.paymentStatus
  applyFilters()
}

function resetFilters() {
  filters.value = { settlementMode: activeTab.value.mode, paymentStatus: activeTab.value.paymentStatus }
  applyFilters()
}

function canRun(order: OrderSummary, action: string, permission = 'orders') {
  return can(permission) && order.allowedActions.includes(action)
}

function openDetail(order: OrderSummary, mode: OrderMode = 'view') {
  if (!canOpenOrder(mode, order.allowedActions, can)) return
  selectedOrder.value = { orderNo: order.orderNo, mode }
}

function startDelete(order: OrderSummary) {
  if (!canRun(order, 'DELETE_ORDER', 'orders.delete')) return
  deleteError.value = ''
  notice.value = ''
  removing.value = { orderNo: order.orderNo, version: order.version, key: newRequestKey() }
}

function closeDelete() {
  if (!deleting.value) removing.value = undefined
}

function confirmDelete() {
  const order = removing.value
  if (!order || !can('orders.delete')) return
  void runDelete(async () => {
    await deleteOrder(order.orderNo, order.version, order.key)
    removing.value = undefined
    notice.value = `订单 ${order.orderNo} 已删除。`
    await loadPage()
  })
}

function onPriceSaved() {
  notice.value = '销售折扣已保存。'
  void loadPage()
}

function downloadList() {
  if (!can('orders.export')) return
  notice.value = ''
  void runExport(() => exportOrders(), '授权范围内的订单清单已导出。')
}

function creditWarning(order: OrderSummary) {
  if (order.settlementMode !== 'CREDIT' || !order.dueDate || order.paymentStatus === 'CANCELED') return null
  if (order.paymentStatus === 'PAID') return { label: '已结清' }
  const remaining = daysUntilDue(order.dueDate)
  if (!Number.isFinite(remaining)) return null
  const rules = accountRules.value?.rules
  const rule = rules?.find(item => item.code === order.termCode) ?? rules?.find(item => item.days === order.creditDays)
  const tier = rule ? warningTier(rule, remaining) : undefined
  return {
    label: tier?.name ?? (remaining < 0 ? '已逾期' : '未到期'),
    color: tier?.color,
    days: remaining < 0 ? `逾期 ${Math.abs(remaining)} 天` : `剩 ${remaining} 天`,
  }
}

onMounted(() => {
  if (!can('orders')) return
  loadLabels()
  void loadPage()
  void accountTask.run(async () => { accountRules.value = await getAccountRules() })
})
</script>

<template>
  <div class="orders-page">
    <PageTitle eyebrow="MODULE 11 · ORDER CENTER" description="统一查询小程序订单，按支付方式、支付状态和履约状态查看订单。" />

    <div class="stat-grid">
      <article v-for="card in cards" :key="card.tone" :class="['stat-card', 'tone-' + card.tone]">
        <div class="stat-head">
          <span class="stat-label">{{ card.label }}</span><span class="stat-icon" aria-hidden="true">{{ card.icon }}</span>
        </div>
        <div class="stat-value">{{ card.value ?? '—' }}<small v-if="card.unit" class="unit">{{ card.unit }}</small></div>
        <div class="stat-foot">{{ card.foot }}</div>
      </article>
    </div>

    <p v-if="can('orders.priceAdjust') && labels.paymentStatus.UNPAID && labels.payMode.CASH" class="order-sales-hint">
      支付方式为「{{ labels.payMode.CASH }}」、支付状态为「{{ labels.paymentStatus.UNPAID }}」且符合金额和地区等条件的订单会显示「销售折扣」按钮，可设置 9.5–9.9 折。
    </p>
    <section v-if="can('orders.export') || can('orders.cashRules') || can('orders.accountRules') || can('orders.contractTemplates')"
      class="panel order-toolbar" aria-label="订单操作">
      <span class="eyebrow">OPERATIONS · 操作区</span>
      <div class="order-toolbar-buttons">
        <button v-if="can('orders.export')" class="btn" type="button" title="导出授权范围内的完整订单清单" :disabled="exporting" @click="downloadList">
          {{ exporting ? '正在导出…' : '⇩ 导出订单' }}
        </button>
        <button v-if="can('orders.cashRules')" class="btn btn-soft" type="button" @click="settings = 'cash'">现金折扣定期配置</button>
        <button v-if="can('orders.accountRules') || can('orders.contractTemplates')" class="btn btn-soft" type="button" @click="settings = 'account'">账期规则和合同模块配置</button>
      </div>
    </section>
    <p v-if="exportError" class="order-action-error" role="alert">{{ exportError }}</p>
    <p v-if="exportNotice || notice" class="order-action-notice" role="status">{{ notice || exportNotice }}</p>

    <section class="panel">
      <p v-if="dictTask.error.value" class="order-action-error" role="alert">
        {{ dictTask.error.value }} <button class="btn btn-sm" type="button" @click="loadLabels">重新加载订单字典</button>
      </p>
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
        <div class="filter-actions">
          <button class="btn btn-primary" type="submit" :disabled="loading">查询</button>
          <button class="btn" type="button" :disabled="loading" @click="resetFilters">重置</button>
        </div>
      </form>
    </section>

    <section class="panel" :aria-busy="loading" aria-labelledby="order-list-title">
      <nav class="tabs" aria-label="订单支付分组">
        <button
          v-for="tab in tabs" :key="tab.total" type="button" class="tab" :class="{ 'is-active': activeTab === tab }"
          :aria-pressed="activeTab === tab" :disabled="loading" @click="selectTab(tab)"
        >
          <template v-if="tab.paymentStatus && tab.mode">{{ labels.paymentStatus[tab.paymentStatus] }} · {{ labels.payMode[tab.mode] }}</template>
          <template v-else>全部订单</template>
          <span v-if="overview?.[tab.total] != null" class="tab-count">{{ overview[tab.total] }}</span>
        </button>
      </nav>
      <div class="panel-heading">
        <div><span class="eyebrow">DATA LIST</span><h2 id="order-list-title">订单列表清单</h2></div>
        <div class="right">
          <span class="count-badge">共 {{ error ? '—' : table?.total ?? '—' }} 条</span>
          <button v-if="can('orders.export')" class="btn btn-sm" type="button" title="导出授权范围内的完整订单清单" :disabled="loading || exporting" @click="downloadList">导出列表</button>
        </div>
      </div>
      <p v-if="loading" class="empty-state" role="status">正在加载订单…</p>
      <div v-else-if="error" class="order-list-feedback" role="alert">
        <p>{{ error }}</p>
        <button class="btn btn-sm" type="button" @click="loadPage()">重试</button>
      </div>
      <template v-else-if="table?.items.length">
        <div class="table-wrap">
          <table class="data-table order-list-table">
            <thead>
              <tr>
                <th scope="col">序号</th><th scope="col">订单编号</th><th scope="col">下单俱乐部</th>
                <th scope="col">下单用户</th><th scope="col">商品明细</th><th scope="col">订单金额</th>
                <th scope="col">支付方式</th><th scope="col">支付状态</th>
                <th scope="col" :title="accountTask.error.value">账期预警</th><th scope="col">折扣</th><th scope="col">应付金额</th>
                <th scope="col">发货仓</th><th scope="col">订单状态</th><th scope="col">发票</th>
                <th scope="col" class="op-cell">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(order, index) in table.items" :key="order.orderNo">
                <td class="idx">{{ (table.page - 1) * table.size + index + 1 }}</td>
                <td><strong>{{ order.orderNo }}</strong><small class="order-cell-note">{{ formatCatalogTime(order.createdAt) }}</small></td>
                <td>{{ order.clubName || '—' }}</td>
                <td>{{ order.buyerName || '—' }}</td>
                <td class="order-goods-cell">
                  <strong>{{ order.goods.productName || '—' }}</strong>
                  <small class="order-cell-note">
                    {{ order.goods.quantity }} 件<template v-if="order.goods.categoryName"> · {{ order.goods.categoryName }}</template>
                  </small>
                  <button v-if="canRun(order, 'VIEW_ORDER')" type="button" class="link-btn" @click="openDetail(order)">完整明细</button>
                </td>
                <td class="money">{{ formatOrderAmount(order.goodsAmount) }}</td>
                <td><span class="chip" :class="chipTone(order.settlementMode)">{{ statusText(labels.payMode, order.settlementMode) }}</span></td>
                <td><span class="chip" :class="chipTone(order.paymentStatus)">{{ statusText(labels.paymentStatus, order.paymentStatus) }}</span></td>
                <td class="order-warning-cell">
                  <small v-if="order.settlementMode === 'CREDIT' && (order.termCode || order.creditDays)" class="order-cell-note">
                    {{ [order.termCode, order.creditDays ? `${order.creditDays} 天` : null].filter(Boolean).join(' · ') }}
                  </small>
                  <template v-for="warning in [creditWarning(order)]" :key="order.orderNo">
                    <span v-if="warning" class="order-warning" :style="{ '--warning-color': warning.color }" :title="order.dueDate || undefined">
                      <i v-if="warning.color" aria-hidden="true" />{{ warning.label }} <small v-if="warning.days">{{ warning.days }}</small>
                    </span>
                    <span v-else class="order-warning">—</span>
                  </template>
                </td>
                <td>
                  <b :class="{ 'order-discount': order.discountRateBps != null && order.discountRateBps < 10000 }">
                    {{ order.discountSource === 'NONE' ? statusText(labels.discountSource, order.discountSource) : formatOrderDiscount(order.discountRateBps) }}
                  </b>
                  <small v-if="order.discountSource === 'SALES_OVERRIDE'" class="order-cell-note">{{ statusText(labels.discountSource, order.discountSource) }}</small>
                </td>
                <td class="money">{{ formatOrderAmount(order.payableAmount) }}</td>
                <td class="order-tags">
                  <span
                    v-for="warehouse in order.warehouseNames" :key="warehouse" class="chip"
                    :class="warehouse === '总部仓' ? 'chip-brand' : 'chip-muted'"
                  >{{ warehouse }}</span>
                  <span v-if="!order.warehouseNames.length" class="chip chip-muted">待分仓</span>
                </td>
                <td><span class="chip" :class="chipTone(order.displayStatus)">{{ statusText(labels.orderStatus, order.displayStatus) }}</span></td>
                <td>
                  <span v-if="order.invoiceStatus" class="chip" :class="chipTone(order.invoiceStatus)">{{ statusText(labels.invoiceStatus, order.invoiceStatus) }}</span>
                  <template v-else>—</template>
                </td>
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
        <Pager :page="table.page" :total="table.total" :size="table.size" @change="loadPage($event)" />
      </template>
      <p v-else class="empty-state" role="status">暂无符合条件的订单。</p>
    </section>

    <OrderDetailDialog
      v-if="selectedOrder" :key="selectedOrder.orderNo" :order-no="selectedOrder.orderNo" :mode="selectedOrder.mode" :labels="labels"
      @close="selectedOrder = undefined" @saved="onPriceSaved"
    />
    <CashDiscountDialog :labels="labels" v-if="settings === 'cash' && can('orders.cashRules')" @close="settings = undefined" @changed="loadPage()" />
    <OrderAccountSettingsDialog v-if="settings === 'account' && (can('orders.accountRules') || can('orders.contractTemplates'))"
      @close="settings = undefined" @saved="accountRules = $event" />
    <EditorDialog v-if="removing" title="删除订单" eyebrow="ORDER DELETE" size="sm" @close="closeDelete">
      <p>确定删除订单 <strong>{{ removing.orderNo }}</strong>？删除后该订单将从列表中移除。</p>
      <p v-if="deleteError" class="order-action-error" role="alert">{{ deleteError }}</p>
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
.order-list-table { min-width: 1280px; }
.order-list-table th:first-child { width: 56px; }
.order-list-table .op-cell { min-width: 80px; }
.order-toolbar, .order-toolbar-buttons, .order-row-actions { display: flex; flex-wrap: wrap; gap: 7px; }
.order-toolbar { align-items: center; justify-content: space-between; padding: 12px 16px; background: var(--surface-2); }
.order-sales-hint { margin: 0; padding: 13px 14px; color: var(--warn); background: var(--warn-soft); border: 1px solid var(--warn); border-radius: 11px; }
.tab-count { margin-left: 4px; padding: 2px 6px; border-radius: 99px; background: var(--brand-soft); color: var(--brand-ink); font-size: 10px; }
.order-row-actions .link-btn { white-space: nowrap; }
.order-warning-cell { min-width: 124px; }
.order-warning { display: inline-flex; align-items: center; gap: 4px; margin-top: 3px; padding: 3px 7px; border: 1px solid var(--line); border-left: 3px solid var(--warning-color, var(--line)); border-radius: 12px; font-size: 11px; white-space: nowrap; }
.order-warning i { width: 7px; height: 7px; border-radius: 50%; background: var(--warning-color); }
.order-warning small { color: var(--text-3); }
.order-danger { color: var(--danger); }
.order-action-error { color: var(--danger); }
.order-action-notice { color: var(--success); }
.order-list-table .order-goods-cell { min-width: 140px; max-width: 245px; white-space: normal; overflow-wrap: anywhere; }
.order-cell-note { display: block; margin-top: 3px; color: var(--text-3); font-size: 11px; }
.order-list-table .link-btn { margin-top: 2px; }
.order-discount { color: var(--danger); }
.order-tags .chip + .chip { margin-left: 4px; }
.order-list-feedback { display: flex; align-items: center; justify-content: center; gap: 10px; padding: 32px 16px; color: var(--danger); }
</style>
