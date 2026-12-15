<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { formatCatalogTime } from '../api/catalogTime'
import {
  chipTone, formatOrderAmount, formatOrderDiscount, invoiceLabels, orderStatusLabels, settlementLabels, statusText,
} from '../api/orderDisplay'
import { getOrders, type OrderFilters, type OrderPage, type OrderSummary, type PaymentStage, type SettlementMode } from '../api/orders'
import PageTitle from '../components/PageTitle.vue'
import Pager from '../components/Pager.vue'
import { can } from '../router'
import { useTask } from '../task'
import OrderDetailDialog from '../views/OrderDetailDialog.vue'

interface OrderTab {
  label: string
  mode?: SettlementMode
  stage?: PaymentStage
}

const allOrders: OrderTab = { label: '全部订单' }
const tabs: OrderTab[] = [
  allOrders,
  { label: '待支付 · 现金支付', mode: 'CASH', stage: 'WAITING' },
  { label: '待支付 · 账期支付', mode: 'CREDIT', stage: 'WAITING' },
  { label: '已支付 · 现金支付', mode: 'CASH', stage: 'RELEASED' },
  { label: '已支付 · 账期支付', mode: 'CREDIT', stage: 'RELEASED' },
]
const displayStatuses = [
  'PENDING_PAYMENT', 'PENDING_AUTHORIZATION', 'PENDING_OUTBOUND', 'PARTIAL_OUTBOUND',
  'PENDING_SIGN', 'COMPLETED', 'CANCELED', 'CLOSED',
]
const pageSize = 20
const filters = ref<OrderFilters>({})
const activeTab = shallowRef<OrderTab>(allOrders)
const selectedOrderNo = ref('')
const table = ref<OrderPage | null>(null)
const overview = ref<OrderPage['stats'] | null>(null)
const { busy: loading, error, run } = useTask()
let lastRequest: { page: number; filters: OrderFilters } = { page: 1, filters: {} }

const cards = computed(() => {
  const stats = overview.value
  return [
    { label: '订单总数', value: stats?.orderCount, unit: '单', tone: 'violet', icon: '▧', foot: '含待支付' },
    { label: '订单总金额', value: stats && formatOrderAmount(stats.totalPayableAmount), unit: '', tone: 'cyan', icon: '¥', foot: '折后应付' },
    { label: '待支付订单', value: stats?.pendingPaymentOrderCount, unit: '单', tone: 'orange', icon: '○', foot: '现金 / 账期' },
    { label: '已支付订单', value: stats?.paidOrderCount, unit: '单', tone: 'green', icon: '✓', foot: '进入履约链路' },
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
  const mode = filters.value.settlementMode
  const stage = activeTab.value.stage
  if (stage && mode !== activeTab.value.mode) {
    activeTab.value = tabs.find((tab) => tab.stage === stage && tab.mode === mode) ?? allOrders
  }
  void loadPage(1, { ...filters.value, keyword: filters.value.keyword?.trim(), paymentStage: activeTab.value.stage })
}

function selectTab(tab: OrderTab) {
  if (loading.value || activeTab.value === tab) return
  activeTab.value = tab
  filters.value.settlementMode = tab.mode
  applyFilters()
}

function resetFilters() {
  filters.value = { settlementMode: activeTab.value.mode }
  applyFilters()
}

function canView(order: OrderSummary) {
  return can('orders') && order.allowedActions.includes('VIEW_ORDER')
}

function openDetail(order: OrderSummary) {
  if (canView(order)) selectedOrderNo.value = order.orderNo
}

onMounted(() => { if (can('orders')) void loadPage() })
</script>

<template>
  <div class="orders-page">
    <PageTitle eyebrow="MODULE 11 · ORDER CENTER" description="统一查询小程序订单，按支付方式、支付阶段和履约状态查看订单。" />

    <div class="stat-grid">
      <article v-for="card in cards" :key="card.label" :class="['stat-card', 'tone-' + card.tone]">
        <div class="stat-head">
          <span class="stat-label">{{ card.label }}</span><span class="stat-icon" aria-hidden="true">{{ card.icon }}</span>
        </div>
        <div class="stat-value">{{ card.value ?? '—' }}<small v-if="card.unit" class="unit">{{ card.unit }}</small></div>
        <div class="stat-foot">{{ card.foot }}</div>
      </article>
    </div>

    <section class="panel">
      <form class="filter-panel filter-row" aria-label="筛选订单" @submit.prevent="applyFilters">
        <label class="field">
          <span>订单号 / 俱乐部 / 用户</span>
          <input v-model="filters.keyword" type="search" placeholder="请输入订单号或客户" maxlength="100" />
        </label>
        <label class="field">
          <span>支付方式</span>
          <select v-model="filters.settlementMode">
            <option :value="undefined">全部方式</option>
            <option value="CASH">现金支付</option>
            <option value="CREDIT">账期支付</option>
          </select>
        </label>
        <label class="field">
          <span>订单状态</span>
          <select v-model="filters.displayStatus">
            <option :value="undefined">全部状态</option>
            <option v-for="status in displayStatuses" :key="status" :value="status">{{ orderStatusLabels[status] }}</option>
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
          v-for="tab in tabs" :key="tab.label" type="button" class="tab" :class="{ 'is-active': activeTab === tab }"
          :aria-pressed="activeTab === tab" :disabled="loading" @click="selectTab(tab)"
        >
          {{ tab.label }}
        </button>
      </nav>
      <div class="panel-heading">
        <div><span class="eyebrow">DATA LIST</span><h2 id="order-list-title">订单列表清单</h2></div>
        <div class="right"><span class="count-badge">共 {{ error ? '—' : table?.total ?? '—' }} 条</span></div>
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
                <th scope="col">支付方式</th><th scope="col">折扣</th><th scope="col">应付金额</th>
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
                  <button v-if="canView(order)" type="button" class="link-btn" @click="openDetail(order)">完整明细</button>
                </td>
                <td class="money">{{ formatOrderAmount(order.goodsAmount) }}</td>
                <td><span class="chip" :class="chipTone(order.settlementMode)">{{ statusText(settlementLabels, order.settlementMode) }}</span></td>
                <td>
                  <b :class="{ 'order-discount': order.discountRateBps != null && order.discountRateBps < 10000 }">
                    {{ order.discountSource === 'NONE' ? '无折扣' : formatOrderDiscount(order.discountRateBps) }}
                  </b>
                  <small v-if="order.discountSource === 'SALES_OVERRIDE'" class="order-cell-note">销售设置</small>
                </td>
                <td class="money">{{ formatOrderAmount(order.payableAmount) }}</td>
                <td class="order-tags">
                  <span
                    v-for="warehouse in order.warehouseNames" :key="warehouse" class="chip"
                    :class="warehouse === '总部仓' ? 'chip-brand' : 'chip-muted'"
                  >{{ warehouse }}</span>
                  <span v-if="!order.warehouseNames.length" class="chip chip-muted">待分仓</span>
                </td>
                <td><span class="chip" :class="chipTone(order.displayStatus)">{{ statusText(orderStatusLabels, order.displayStatus) }}</span></td>
                <td>
                  <span v-if="order.invoiceStatus" class="chip" :class="chipTone(order.invoiceStatus)">{{ statusText(invoiceLabels, order.invoiceStatus) }}</span>
                  <template v-else>—</template>
                </td>
                <td class="op-cell">
                  <button v-if="canView(order)" type="button" class="btn btn-sm btn-soft" @click="openDetail(order)">查看</button>
                  <template v-else>—</template>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <Pager :page="table.page" :total="table.total" :size="table.size" @change="loadPage($event)" />
      </template>
      <p v-else class="empty-state" role="status">暂无符合条件的订单。</p>
    </section>

    <OrderDetailDialog v-if="selectedOrderNo" :key="selectedOrderNo" :order-no="selectedOrderNo" @close="selectedOrderNo = ''" />
  </div>
</template>

<style scoped>
.order-list-table { min-width: 1130px; }
.order-list-table th:first-child { width: 56px; }
.order-list-table .op-cell { min-width: 80px; }
.order-list-table .order-goods-cell { min-width: 140px; max-width: 245px; white-space: normal; overflow-wrap: anywhere; }
.order-cell-note { display: block; margin-top: 3px; color: var(--text-3); font-size: 11px; }
.order-list-table .link-btn { margin-top: 2px; }
.order-discount { color: var(--danger); }
.order-tags .chip + .chip { margin-left: 4px; }
.order-list-feedback { display: flex; align-items: center; justify-content: center; gap: 10px; padding: 32px 16px; color: var(--danger); }
</style>
