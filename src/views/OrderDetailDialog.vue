<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { orderViewRetired } from './orderViewVersion'
import { toast } from '../toast'
import { formatCatalogTime } from '../api/catalogTime'
import { ApiError, newRequestKey } from '../api/http'
import { invoiceText, type InvoiceStage } from '../api/invoices'
import { type SaleTarget } from '../api/afterSale'
import AfterSaleDialog from './AfterSaleDialog.vue'
import { orderSaleActions } from './orderAfterSales'
import {
  chipTone, formatDiscountAmount, formatOrderAmount, formatOrderDiscount, formatRefundAmount, invoiceStatusCode, itemPricing, itemReturn, itemExchange, paymentModeLabel,
  afterSaleLines, shippingWarehouses, statusText, type OrderLabels,
} from '../api/orderDisplay'
import { exportOrders, getOrder, saveOrderPrice, type OrderDetail, type OrderPriceAdjustment } from '../api/orders'
import InvoiceFileActions from './InvoiceFileActions.vue'
import OrderFulfillmentPanel from './OrderFulfillmentPanel.vue'
import OrderLogisticsPanel from './OrderLogisticsPanel.vue'
import OrderContractDialog from './OrderContractDialog.vue'
import { useOrderRead } from './useOrderRead'
import SupplyPages from '../components/SupplyPages.vue'
import EditorDialog from '../components/EditorDialog.vue'
import { hasGlobalPermission as can, staff } from '../router'
import { useTask } from '../task'
import OrderSalesPanel from './OrderSalesPanel.vue'
import { canOpenOrder, canOutputOrder, type OrderMode } from './orderSales'
import { orderTimelineGroups } from './orderTimeline'
import { printFields } from './orderPrint'
import OrderPrintPreview from './OrderPrintPreview.vue'
import StockPlanDetail from './StockPlanDetail.vue'
import {
  loadLinkedPlan, locateSource, planLink, scrollToSource, useLinkedDetail, useSourceOrder, type FulfillmentLine, type OrderSource,
} from './urgentPlan'

const props = defineProps<{
  orderNo: string
  focusAfterSaleNo?: string
  manageAfterSales?: boolean
  labels: OrderLabels
  mode?: OrderMode
  source?: OrderSource
  readonly?: boolean
  invoiceStage?: InvoiceStage
  supply?: boolean
}>()
const emit = defineEmits<{ close: []; saved: []; refresh: [] }>()
const detail = ref<OrderDetail | null>(null)
const unviewableImages = ref(new Set<string>())
const itemKey = (item: OrderDetail['items'][number]) => `${item.itemKind}:${item.orderItemId}`
const { busy, error, run } = useTask()
const action = useTask()
const readOnly = computed(() => props.readonly || !!props.source)
const sourceOrder = readOnly.value ? useSourceOrder(props.orderNo) : undefined
const mode = computed<OrderMode>(() => readOnly.value ? 'view' : props.mode ?? 'view')
const focus = computed(() => detail.value && props.source ? locateSource(detail.value, props.source) : undefined)
const detailBody = ref<HTMLElement>()
const focusedSale = computed(() => props.focusAfterSaleNo)
const revealAfterSales = ref(false)
watch(detailBody, element => {
  if (element && props.source) scrollToSource(element)
  else if (element && focusedSale.value) {
    element.querySelector('.current-after-sale')?.scrollIntoView({ block: 'center', inline: 'nearest' })
  } else if (element && revealAfterSales.value) {
    element.querySelector('.after-sales')?.scrollIntoView({ block: 'start', inline: 'nearest' })
  }
}, { flush: 'post' })
const { current: linkedPlan, open: readPlan, close: closePlan } = useLinkedDetail<Awaited<ReturnType<typeof loadLinkedPlan>>>()
watch([busy, action.busy], closePlan)
const canSeePlans = computed(() => can('orders') && can('stockPlans'))
const planScope = computed(() => {
  const grants = staff.value?.permissions
  return [canSeePlans.value, grants?.arrivals, grants?.['stockPlans.review'], grants?.['stockPlans.purchase']].join('|')
})
watch(planScope, () => {
  if (linkedPlan.value) toast('备货权限已变更，请重新打开订单', 'error')
  closePlan()
})
const salesPanel = ref<InstanceType<typeof OrderSalesPanel>>()
const stale = ref(false)
const viewRetired = ref(false)
const contractCard = ref<InstanceType<typeof OrderContractDialog>>()
let saveAttempt: { payload: string; key: string } | undefined

const nodeTones: Readonly<Record<string, string>> = { DONE: 'done', CURRENT: 'current', PROCESSING: 'processing', BLOCKED: 'waiting', REJECTED: 'rejected' }
const nodeIcons: Readonly<Record<string, string>> = { DONE: '✓', CURRENT: '•', PROCESSING: '!', BLOCKED: '—', REJECTED: '×' }

const deferred = computed(() => detail.value?.order.settlementMode === 'CREDIT' && can('orders'))
const payMode = computed(() => {
  const order = detail.value?.order
  return order ? paymentModeLabel(props.labels, order.settlementMode, order.termCode, order.creditDays) : '—'
})
const buyerFacts = computed(() => {
  const buyer = detail.value?.buyerAndShipping
  return [
    ['买家用户', buyer?.buyerName], ['联系电话', buyer?.buyerPhone], ['所属俱乐部', buyer?.clubName],
    ['收货人', buyer?.receiverName], ['收货电话', buyer?.receiverPhone], ['买家等级', buyer?.buyerLevelName],
    ['历史订单数', buyer?.buyerOrderCount == null ? null : `${buyer.buyerOrderCount} 单`], ['注册来源', buyer?.registrationSource],
  ] as const
})
const orderTimeline = computed(() => detail.value ? orderTimelineGroups(detail.value, props.labels, focusedSale.value) : [])
// 接口的操作记录按发生时间正序，最近一次处理置顶，明细中的售后商品优先展示。
const newestLogs = computed(() => detail.value?.logs?.slice().reverse() ?? [])
const isCurrentAfterSale = (no?: string | null) => !!focusedSale.value && no === focusedSale.value
const visibleAfterSales = computed(() => {
  const rows = detail.value?.afterSales ?? []
  const selected = rows.find(row => isCurrentAfterSale(row.afterSaleNo))
  return selected ? [selected, ...rows.filter(row => row !== selected)] : rows
})
const visibleItems = computed(() => {
  const items = detail.value?.items ?? []
  return items.map(item => {
    const focused = (item.itemKind === 'SALE' || (!!props.manageAfterSales && item.itemKind === 'GIFT')) && isCurrentAfterSale(item.afterSaleNo)
    const hasService = !!item.afterSaleStatus || item.itemStatus === 'PENDING_AFTER_SALE' || item.itemStatus === 'AFTER_SALE_COMPLETED'
    return { item, pricing: itemPricing(item), returned: itemReturn(item), exchanged: itemExchange(item), focused, priority: focused ? 0 : hasService ? 1 : 2 }
  }).sort((a, b) => a.priority - b.priority)
})
// 订单列表及财务反查共用本单只读范围。仓库来源继续按原入口裁剪。
const orderFacts = computed(() => !props.supply && !props.source && !stale.value && can('orders') &&
  detail.value?.order.orderNo === props.orderNo &&
  canOpenOrder('view', detail.value.order.allowedActions, can))
const refunds = computed(() => orderFacts.value ? detail.value?.payment?.refunds ?? [] : [])
const showRefundTotals = computed(() => {
  const payment = detail.value?.payment
  return orderFacts.value && !!payment && (refunds.value.length > 0 || !!payment.refundNo ||
    (!!payment.refundStatus && payment.refundStatus !== 'NOT_REQUIRED'))
})
type MoneyRow = { label: string; value?: number | null; discount?: boolean; refund?: boolean; primary?: boolean }
const moneyRows = computed<MoneyRow[]>(() => {
  const amount = detail.value?.amounts
  const receivable = detail.value?.receivable
  // 固定六行只用于仓库与备货来源。订单授权变化或改价冲突时不回退到旧金额。
  if (!props.supply && !props.source && !orderFacts.value) return []
  if (props.supply || props.source) return [
    { label: '商品总额', value: amount?.goodsAmount },
    { label: '优惠金额', value: amount?.discountAmount, discount: true },
    { label: '运费', value: amount?.freightAmount },
    { label: '已收金额', value: receivable?.receivedAmount ?? amount?.receivedAmount },
    { label: '应付金额', value: amount?.payableAmount, primary: true },
    { label: '未收金额', value: receivable?.outstandingAmount ?? amount?.outstandingAmount },
  ]
  const payment = detail.value?.payment
  const rows: MoneyRow[] = []
  const paid = receivable ? receivable.receivedAmount : amount?.receivedAmount
  const due = amount?.payableAmount
  const outstanding = receivable ? receivable.outstandingAmount : amount?.outstandingAmount
  const adjusted = receivable?.adjustedAmount
  const positive = (n?: number | null) => n != null && n > 0
  if (positive(amount?.discountAmount) || positive(amount?.freightAmount) || amount?.goodsAmount !== due) {
    rows.push({ label: '商品总额', value: amount?.goodsAmount })
  }
  if (positive(amount?.discountAmount)) rows.push({ label: '优惠金额', value: amount?.discountAmount, discount: true })
  if (positive(amount?.freightAmount)) rows.push({ label: '运费', value: amount?.freightAmount })
  const payable: MoneyRow = { label: '应付金额', value: due }
  rows.push(payable)
  const creditAdjustment = detail.value?.order.settlementMode === 'CREDIT' && positive(adjusted)
  const canceled = receivable?.status === 'CLOSED' || detail.value?.order.paymentStatus === 'CANCELED'
  // 账期整单冲减在财务侧关闭应收，支付状态也会取消，需和普通未支付关单区分。
  const fullyReduced = creditAdjustment && receivable?.status === 'CLOSED' &&
    receivable.receivedAmount === 0 && receivable.receivableAmount === due && adjusted === due
  const settledByAdjustment = creditAdjustment && outstanding === 0 && (!canceled || fullyReduced)
  const fullyPaid = !canceled && positive(due) && paid === due && outstanding === 0 &&
    detail.value?.order.paymentStatus === 'PAID'
  // 冲减只减少应收。结清时使用服务端核实的净实收，不重复扣减或用应付额倒算。
  const duplicateReceipt = settledByAdjustment && paid != null && paid === payment?.netReceivedAmount
  if (!duplicateReceipt && (paid == null || paid !== due)) rows.push({ label: '已收金额', value: paid })
  if (creditAdjustment) {
    rows.push({ label: '账期冲减', value: adjusted })
  }
  // 只展示后端已核对的退款合计。旧单汇总不明时保留占位，不拿应付或红冲金额推算。
  const refunded = payment?.refundedAmount
  const pending = payment?.refundingAmount
  const showRefund = positive(refunded) || (showRefundTotals.value && refunded == null)
  const showNet = showRefund || settledByAdjustment || fullyPaid
  if (showRefund) rows.push({ label: '已退金额', value: refunded, refund: positive(refunded) })
  if (positive(pending) || (showRefundTotals.value && pending == null && payment?.refundStatus === 'PROCESSING')) {
    rows.push({ label: '退款中金额', value: pending })
  }
  const unpaid = positive(outstanding) && !canceled
  if (showNet) rows.push({ label: '净实收', value: payment?.netReceivedAmount, primary: !unpaid })
  if (unpaid) rows.push({ label: '未收金额', value: outstanding, primary: true })
  else if (outstanding == null && !showNet && paid == null) rows.push({ label: '未收金额', value: outstanding })
  payable.primary = !showNet && !unpaid
  return rows
})
const paymentFacts = computed(() => {
  const order = detail.value?.order
  const payment = detail.value?.payment
  const cash = order?.settlementMode === 'CASH'
  const state = payment?.financialStatus
  const label = !cash ? state : state === 'CONFIRMED' ? 'AUTO_SETTLED'
    : state === 'NOT_CONFIRMED' && order?.paymentStatus !== 'CANCELED' ? 'AUTO_PENDING' : null
  const facts = [
    ['支付方式', payMode.value, chipTone(order?.settlementMode)],
    ['支付状态', statusText(props.labels.paymentStatus, order?.paymentStatus), chipTone(order?.paymentStatus)],
    [cash ? '系统核销' : '财务确认', statusText(props.labels.financialStatus, label),
      payment?.financialStatus === 'CONFIRMED' ? 'chip-success' : 'chip-warn'],
    [refunds.value.length ? '最新退款状态' : '退款状态', statusText(props.labels.refundStatus, payment?.refundStatus), chipTone(payment?.refundStatus)],
  ] as const
  const showRefund = refunds.value.length || payment?.refundNo || (payment?.refundStatus && payment.refundStatus !== 'NOT_REQUIRED')
  return showRefund ? facts : facts.slice(0, 3)
})
const editing = computed(() => !readOnly.value && mode.value !== 'view')
const title = computed(() => {
  if (props.source) return '原销售订单（只读）'
  if (props.readonly) return '订单详情（只读）'
  return editing.value ? '编辑订单' : '订单详情'
})
const actions = computed(() => detail.value?.order.allowedActions ?? [])
// 从发票详情反查仍可核对原订单合同，保留只读限制。其他只读入口不随之扩大范围。
const canViewContract = computed(() => {
  if (!deferred.value || detail.value?.order.orderNo !== props.orderNo || !canOpenOrder('view', actions.value, can)) return false
  if (!props.readonly) return true
  return !props.source && !props.supply && (props.invoiceStage === 'ISSUED' && can('invoiceDone') ||
    props.invoiceStage === 'PENDING' && can('invoicePending'))
})
const canExport = computed(() => !readOnly.value && canOutputOrder(actions.value, can))
const previewOpen = ref(false)
const printable = computed(() => previewOpen.value && canExport.value && !stale.value && detail.value
  ? printFields(detail.value, props.labels) : null)
watch([canExport, stale, detail], () => { previewOpen.value = false })
const downloading = ref(false)
const showSales = computed(() => !readOnly.value && can('orders.priceAdjust') && !!detail.value?.salesDiscount)
const writable = computed(() => editing.value && !stale.value && !!detail.value?.salesDiscount &&
  (detail.value.salesDiscount.eligible || detail.value.salesDiscount.canRestore) &&
  canOpenOrder(mode.value === 'edit' ? 'edit' : 'discount', actions.value, can))

// 订单侧只提供售后查询。即使同时持有仓库、审核或改价权限，也不能从本窗口办理售后。
const saleTarget = shallowRef<SaleTarget>()
const readSales = computed(() => orderFacts.value && mode.value === 'view')
const saleDetails = computed(() => {
  const numbers = new Set<string>()
  if (readSales.value) {
    for (const [no, ops] of orderSaleActions(visibleAfterSales.value, can, () => false)) {
      if (ops.includes('DETAIL')) numbers.add(no)
    }
  }
  return numbers
})

function viewSale(no: string) {
  if (busy.value || action.busy.value || saleTarget.value || !saleDetails.value.has(no)) return
  saleTarget.value = { orderNo: props.orderNo, action: 'DETAIL', afterSaleNo: no }
}

watch(saleDetails, numbers => {
  if (saleTarget.value && !numbers.has(saleTarget.value.afterSaleNo ?? '')) {
    saleTarget.value = undefined
    toast('售后权限或进度已变化，请刷新后核对。', 'error')
  }
})

function refreshAfterSales() {
  if (!readSales.value || saleTarget.value || busy.value || action.busy.value) return
  revealAfterSales.value = true
  emit('refresh')
  void loadDetail()
}

function joinNames(names?: string[] | null) {
  return names?.length ? names.join('、') : '—'
}

function canOpenPlan(line: FulfillmentLine) {
  const link = planLink(line)
  return !readOnly.value && canSeePlans.value && !!link && (link.view === 'stock-plans' || !!staff.value?.permissions.arrivals)
}

function openPlan(line: FulfillmentLine) {
  if (!canOpenPlan(line)) return
  void readPlan(signal => loadLinkedPlan(props.orderNo, line, signal))
}

// 弹窗关闭后废弃详情读取，避免慢请求的失败提示出现在下一单上。
const detailRead = useOrderRead()

// 相同授权的另一名员工不能沿用上个会话已打开的办理窗口或签收选项。
watch(() => staff.value?.username, () => {
  if (props.supply || props.source) return
  saleTarget.value = undefined
  detailRead.cancel()
  detail.value = null
  emit('close')
})

function loadDetail() {
  return run(async () => {
    detail.value = null
    const saleNo = focusedSale.value
    const current = await detailRead.load(async signal => {
      const [order, retired] = await Promise.all([
        sourceOrder ? sourceOrder.load() : getOrder(props.orderNo, signal, saleNo),
        import.meta.env.PROD && !props.supply && !props.source && orderViewRetired(import.meta.url, signal),
      ])
      if (retired && !signal.aborted) {
        viewRetired.value = true
        throw new Error('订单详情版本已更新，请刷新页面后重新查看订单。')
      }
      return order
    })
    if (current === undefined) return
    if (current.order.orderNo !== props.orderNo || !canOpenOrder('view', current.order.allowedActions, can)) {
      throw new Error('订单编号或查看权限发生变化，请返回列表重新选择')
    }
    if (saleNo && current.afterSales?.filter(row => row.afterSaleNo === saleNo).length !== 1) {
      throw new Error('未能唯一定位本次售后单，请返回售后记录核对单号。')
    }
    detail.value = current
    stale.value = false
  })
}

function save(body: OrderPriceAdjustment) {
  if (!editing.value || !writable.value || body.version !== detail.value?.order.version) return
  void action.run(async () => {
    const payload = JSON.stringify(body)
    if (saveAttempt?.payload !== payload) saveAttempt = { payload, key: newRequestKey() }
    try {
      await saveOrderPrice(props.orderNo, body, saveAttempt.key)
    } catch (cause) {
      if (cause instanceof ApiError && [403, 404, 409].includes(cause.status)) stale.value = true
      throw cause
    }
    saveAttempt = undefined
    emit('saved')
    await loadDetail()
  }, body.action === 'RESTORE' ? '已恢复原订单折扣。' : '销售折扣已保存。')
}

function previewOrder() {
  if (canExport.value && detail.value && !stale.value && !action.busy.value) previewOpen.value = true
}

function download() {
  if (!canExport.value || stale.value || action.busy.value) return
  downloading.value = true
  void action.run(() => exportOrders({}, props.orderNo), '订单明细已导出。')
    .finally(() => { downloading.value = false })
}

function close() {
  if (saleTarget.value) return
  if (action.busy.value) {
    toast(downloading.value ? '正在导出，请稍后关闭。' : '正在保存，请稍后关闭。', 'info')
    return
  }
  sourceOrder?.close()
  closePlan()
  emit('close')
}

onMounted(loadDetail)
</script>

<template>
  <EditorDialog class="order-detail-modal" :title="title + ' · ' + orderNo"
    eyebrow="ORDER DETAIL · 电商后台视图" size="xl" @close="close">
    <p v-if="busy" class="empty-state" role="status">正在加载订单详情…</p>
    <div v-else-if="error" class="order-detail-error" role="alert">
      <span>{{ error }}</span>
      <button v-if="!viewRetired" class="btn btn-sm" type="button" @click="loadDetail">重试</button>
    </div>
    <div v-else-if="detail" ref="detailBody" class="order-detail">
      <OrderSalesPanel :labels="props.labels"
        v-if="mode === 'discount' && showSales" ref="salesPanel" :detail="detail" editing
        :writable="writable" :pending="action.busy.value" @save="save"
      />
      <header class="order-detail-header">
        <div>
          <span class="eyebrow">ORDER DETAIL · 电商后台订单详情</span>
          <h3>订单号 <strong>{{ detail.order.orderNo }}</strong></h3>
          <p>
            下单时间 {{ formatCatalogTime(detail.order.createdAt) }}
            <span>· 订单来源 {{ detail.order.sourceName || '—' }}</span>
            <span>· 订单类型 {{ statusText(props.labels.orderType, detail.order.orderType) }}</span>
          </p>
          <p v-if="detail.order.closedAt">关单时间 {{ formatCatalogTime(detail.order.closedAt) }}</p>
        </div>
        <div class="order-detail-chips">
          <span class="chip" :class="chipTone(detail.order.displayStatus)">{{ statusText(props.labels.orderStatus, detail.order.displayStatus) }}</span>
          <span class="chip" :class="chipTone(detail.order.settlementMode)">{{ statusText(props.labels.payMode, detail.order.settlementMode) }}</span>
          <span class="chip" :class="chipTone(detail.order.paymentStatus)">{{ statusText(props.labels.paymentStatus, detail.order.paymentStatus) }}</span>
          <button v-if="canExport" class="btn btn-sm" type="button" :disabled="action.busy.value || stale" @click="previewOrder">打印订单</button>
          <button v-if="canExport" class="btn btn-sm btn-soft" type="button" :disabled="action.busy.value || stale" @click="download">
            {{ downloading ? '正在导出…' : '导出明细' }}
          </button>
        </div>
      </header>

      <section class="detail-section timeline-section">
        <header class="timeline-heading">
          <h3>订单状态节点</h3>
          <small>节点时间与状态取自订单、履约、账款、售后及发票记录</small>
          <div class="timeline-legend">
            <span v-for="code in ['DONE', 'CURRENT', 'WAITING', 'PROCESSING']" :key="code" :class="nodeTones[code]">{{ statusText(props.labels.nodeStatus, code) }}</span>
          </div>
          <span v-if="detail.statusNodes.currentNodeName" class="current-node">当前节点 <b>{{ detail.statusNodes.currentNodeName }}</b></span>
        </header>
        <div v-for="group in orderTimeline" :key="group.label" class="timeline-group">
          <h4>{{ group.label }}</h4>
          <ol :class="['timeline-nodes', { 'service-nodes': group.service }]">
            <li v-for="(node, index) in group.steps" :key="index" :class="['order-node', nodeTones[node.status]]">
              <span class="node-icon" aria-hidden="true">{{ nodeIcons[node.status] ?? index + 1 }}</span>
              <div>
                <strong>{{ node.title }}</strong>
                <small v-if="node.summary" :title="node.summary">{{ node.summary }}</small>
              </div>
              <span v-if="node.badge" class="node-status">{{ node.badge }}</span>
            </li>
          </ol>
        </div>
        <p v-if="!orderTimeline.length" class="detail-placeholder">暂无状态节点。</p>
      </section>

      <OrderContractDialog v-if="canViewContract" ref="contractCard" embedded :order-no="orderNo" :detail="stale ? undefined : detail"
        :buyer-name="detail.buyerAndShipping?.buyerName" :labels="props.labels" :allow-export="canExport && !stale" />

      <section class="detail-section">
        <h3><span class="section-index" aria-hidden="true">01</span>买家与收货信息</h3>
        <dl class="detail-facts buyer-facts">
          <div v-for="[label, value] in buyerFacts" :key="label"><dt>{{ label }}</dt><dd>{{ value || '—' }}</dd></div>
          <div class="wide"><dt>收货地址</dt><dd>{{ detail.buyerAndShipping?.shippingAddress || '—' }}</dd></div>
        </dl>
      </section>

      <section class="detail-section">
        <h3><span class="section-index" aria-hidden="true">02</span>商品明细 · {{ supply || source ? 'SKU 级' : '金额汇总' }}</h3>
        <div class="detail-goods">
          <div v-if="detail.items.length" class="goods-pages">
            <SupplyPages :disabled="!supply"
              :focus-index="visibleItems.findIndex(row => row.item === focus?.item)"
              :rows="visibleItems" v-slot="{ part, offset }">
              <div class="table-wrap goods-overflow">
                <table class="data-table goods-table">
                  <thead>
                    <tr>
                      <th v-if="supply" scope="col">序号</th><th scope="col">商品图</th><th scope="col">商品名称 / 品类</th><th scope="col">SKU 编码 / 规格</th><th scope="col">商品状态</th>
                      <th scope="col">单价</th><th scope="col">数量</th><th scope="col">折扣</th>
                      <th scope="col">小计</th><th scope="col">供应商 / 发货仓</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="({ item, pricing, returned, exchanged, focused }, index) in part" :key="itemKey(item)"
                      :class="{ 'after-sale-row': item.afterSaleStatus, 'source-row': item === focus?.item }">
                      <td v-if="supply" class="idx">{{ offset + index + 1 }}</td>
                      <td>
                        <img
                          v-if="item.image?.url && !unviewableImages.has(itemKey(item))" :src="item.image.url"
                          :alt="item.productName + '商品图'" class="thumb" loading="lazy" referrerpolicy="no-referrer"
                          @error="unviewableImages.add(itemKey(item))"
                        />
                        <span v-else class="thumb goods-photo-missing">无商品图</span>
                      </td>
                      <td class="wrap-cell">
                        <b>{{ item.productName }}</b>
                        <span v-if="source || item.itemKind === 'GIFT'" class="chip chip-brand gift-tag">{{ statusText(props.labels.itemKind, item.itemKind) }}</span>
                        <span v-if="item === focus?.item" class="chip chip-warn gift-tag">本次加急商品</span>
                        <span v-if="focused" class="chip chip-brand gift-tag">本次售后</span>
                        <small class="cell-sub">{{ [item.categoryName, item.productCode].filter(Boolean).join(' · ') || '—' }}</small>
                        <span v-if="item.afterSaleStatus && item.afterSaleStatus !== 'RETURNED' && !(exchanged && item.afterSaleStatus === 'EXCHANGED')" class="chip" :class="chipTone(item.afterSaleStatus)">{{ statusText(props.labels.afterSaleStatus, item.afterSaleStatus) }}</span>
                      </td>
                      <td><b>{{ item.skuCode || '—' }}</b><small class="cell-sub">{{ item.skuSpec || '—' }}</small></td>
                      <td>
                        <template v-if="returned">
                          <span class="chip" :class="chipTone('RETURNED')">{{ returned.label }}</span>
                          <small class="cell-sub">{{ returned.note }}</small>
                        </template>
                        <template v-if="exchanged">
                          <span class="chip" :class="chipTone('EXCHANGED')">{{ exchanged.label }}</span>
                          <small class="cell-sub">{{ exchanged.note }}</small>
                        </template>
                        <span v-if="(!returned && !exchanged) || item.itemStatus === 'PENDING_AFTER_SALE'" class="chip"
                          :class="chipTone(item.itemStatus)">{{ statusText(props.labels.itemStatus, item.itemStatus) }}</span>
                      </td>
                      <td class="money">
                        {{ formatOrderAmount(pricing.unitPrice) }}
                        <small v-if="pricing.baseUnitPrice !== undefined" class="cell-sub">基础单价 {{ formatOrderAmount(pricing.baseUnitPrice) }}</small>
                      </td>
                      <td>{{ pricing.quantity }}<small v-if="pricing.note" class="cell-sub">{{ pricing.note }}</small></td>
                      <td :class="{ cut: item.discountRateBps != null && item.discountRateBps < 10000 }">{{ formatOrderDiscount(item.discountRateBps, props.labels.discountSource) }}</td>
                      <td class="money">{{ formatOrderAmount(item.subtotal) }}</td>
                      <td class="warehouse-cell">
                        {{ joinNames(item.supplierNames) }}
                        <small v-for="name in shippingWarehouses(item.warehouseNames)" :key="name" class="cell-sub">{{ name }}</small>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </SupplyPages>
          </div>
          <p v-else class="detail-placeholder">暂无订单商品明细。</p>
          <dl v-if="moneyRows.length" class="amount-summary" aria-label="金额汇总">
            <div v-for="row in moneyRows" :key="row.label" :class="{ 'summary-total': row.primary }">
              <dt>{{ row.label }}</dt>
              <dd :class="{ cut: row.discount || row.refund }">{{ row.discount ? formatDiscountAmount(row.value) : formatOrderAmount(row.value) }}</dd>
            </div>
          </dl>
        </div>
      </section>

      <div class="detail-grid">
        <section class="detail-section">
          <h3><span class="section-index" aria-hidden="true">03</span>物流信息</h3>
          <OrderLogisticsPanel :order-no="orderNo" :logistics="detail.logistics" :fulfillment="detail.fulfillment"
            :after-sales="visibleAfterSales" :labels="props.labels" :supply="supply">
            <template #review="{ number }">
              <button v-if="saleDetails.has(number)" class="link-btn" type="button"
                :disabled="action.busy.value" @click="viewSale(number)">售后详情</button>
            </template>
          </OrderLogisticsPanel>
          <OrderFulfillmentPanel :supply="supply" :progress="detail.fulfillment" :status="detail.order.displayStatus"
            :key="detail.order.orderNo" :collapsible="!!detail.logistics?.legs?.length"
            :item-kinds="props.labels.itemKind" :focus="focus" :hide-plans="!canSeePlans"
            :can-open-plan="canOpenPlan" :busy="action.busy.value" @open-plan="openPlan" />
        </section>

        <section class="detail-section">
          <h3><span class="section-index" aria-hidden="true">04</span>收款和发票确认</h3>
          <h4 class="detail-subheading">收款</h4>
          <dl class="detail-facts finance-facts">
            <div v-for="[label, value, tone] in paymentFacts" :key="label">
              <dt>{{ label }}</dt><dd><span class="chip" :class="tone">{{ value }}</span></dd>
            </div>
            <div v-if="detail.order.paymentWarning?.trim()"><dt>收款说明</dt><dd>{{ detail.order.paymentWarning }}</dd></div>
            <div v-if="deferred"><dt>账期到期日</dt><dd>{{ formatCatalogTime(detail.payment?.dueAt ?? detail.receivable?.dueAt).split(' ')[0] }}</dd></div>
            <div v-if="detail.payment?.refundNo && !refunds.length"><dt>退款单号</dt><dd>{{ detail.payment.refundNo }}</dd></div>
          </dl>
          <template v-if="refunds.length">
            <h4 class="detail-subheading">退款记录（最新在前）</h4>
            <ul class="detail-list">
              <li v-for="refund in refunds" :key="refund.refundNo">
                <header>
                  <b>退款单号　{{ refund.refundNo }}</b>
                  <span class="chip" :class="chipTone(refund.status)">{{ statusText(props.labels.refundStatus, refund.status) }}</span>
                </header>
                <dl class="detail-facts">
                  <div><dt>关联售后单号</dt><dd>{{ refund.afterSaleNo || '-' }}</dd></div>
                  <div><dt>退款金额</dt><dd>{{ formatRefundAmount(refund.amount, refund.currency) }}</dd></div>
                  <div><dt>退款时间</dt><dd>{{ refund.refundedAt ? formatCatalogTime(refund.refundedAt) : '-' }}</dd></div>
                </dl>
              </li>
            </ul>
          </template>
          <h4 class="detail-subheading">发票确认</h4>
          <dl class="detail-facts finance-facts">
            <div>
              <dt>发票状态</dt>
              <dd><span class="chip" :class="chipTone(detail.invoice?.status)">{{ detail.invoice?.fullyReversed ? '已全额红冲' : invoiceText(statusText(props.labels.invoiceStatus, invoiceStatusCode(detail.invoice?.status))) }}</span></dd>
            </div>
            <div v-if="detail.invoice?.fullyReversed"><dt>重开情况</dt>
              <dd>{{ detail.invoice.noReissueNeeded ? '可开票金额为 ¥0.00，无需重开' : '待财务确认是否重开' }}</dd>
            </div>
            <div v-if="detail.invoice?.status === 'PENDING' && detail.invoice.requestNo"><dt>发票申请单</dt><dd>{{ detail.invoice.requestNo }}</dd></div>
            <div><dt>申请时间</dt><dd>{{ invoiceText(formatCatalogTime(detail.invoice?.appliedAt)) }}</dd></div>
            <div><dt>开票时间</dt><dd>{{ invoiceText(formatCatalogTime(detail.invoice?.issuedAt)) }}</dd></div>
            <div>
              <dt>发票查看</dt>
              <dd v-if="orderFacts && !detail.invoice?.fullyReversed && detail.invoice?.status === 'ISSUED' && detail.invoice.requestNo && detail.invoice.hasFile
                && can('invoiceDone') && can('invoiceDone.preview')" class="invoice-links">
                <InvoiceFileActions :request-no="detail.invoice.requestNo" />
              </dd>
              <dd v-else>—</dd>
            </div>
            <div v-if="detail.invoice?.businessType"><dt>业务类型</dt><dd>{{ invoiceText(statusText(props.labels.invoiceBusiness, detail.invoice.businessType)) }}</dd></div>
            <div v-if="detail.invoice?.invoiceType"><dt>发票类型</dt><dd>{{ invoiceText(statusText(props.labels.invoiceType, detail.invoice.invoiceType)) }}</dd></div>
            <div v-if="detail.invoice?.documentType"><dt>票据方向</dt><dd>{{ invoiceText(statusText(props.labels.documentType, detail.invoice.documentType)) }}</dd></div>
            <div v-if="detail.invoice?.blockedReason && detail.invoice.blockedReason !== detail.order.paymentWarning" class="wide"><dt>暂缓原因</dt><dd>{{ detail.invoice.blockedReason }}</dd></div>
          </dl>
        </section>

        <section class="detail-section">
          <h3><span class="section-index" aria-hidden="true">06</span>操作日志</h3>
          <SupplyPages v-if="newestLogs.length" :disabled="!supply" :rows="newestLogs" v-slot="{ part, offset }">
            <ol class="detail-list history">
              <li v-for="(entry, index) in part" :key="offset + index" :class="nodeTones[entry.status]">
                <span class="node-icon" aria-hidden="true">{{ nodeIcons[entry.status] || '·' }}</span>
                <div>
                  <header>
                    <b><template v-if="supply">{{ offset + index + 1 }}. </template>{{ entry.title }}</b>
                    <span class="node-status">{{ statusText(props.labels.nodeStatus, entry.status) }}</span>
                    <span v-if="!offset && !index && entry.occurredAt" class="latest">最新</span>
                    <time v-if="entry.occurredAt">{{ formatCatalogTime(entry.occurredAt) }}</time>
                  </header>
                  <p v-if="entry.actorName || entry.summary">{{ [entry.actorName, entry.summary].filter(Boolean).join(' · ') }}</p>
                </div>
              </li>
            </ol>
          </SupplyPages>
          <p v-else class="detail-placeholder">暂无操作日志。</p>
        </section>

        <section class="detail-section after-sales">
          <h3>
            <span class="section-index" aria-hidden="true">05</span>售后信息
            <span v-if="readSales && manageAfterSales && !readOnly" class="sale-actions">
              <button class="btn btn-sm" type="button" :disabled="action.busy.value" @click="refreshAfterSales">
                刷新进度
              </button>
            </span>
          </h3>
          <section v-if="orderFacts && (detail.giftReviews?.length || detail.items.some(item => item.itemKind === 'GIFT'))"
            class="gift-note" aria-label="赠品回收核对">
            <p>赠品单独核对，不计入退款金额。实购商品按原成交明细自动清算，无需等待赠品核对。</p>
            <ul v-if="detail.giftReviews?.length">
              <li v-for="(gift, index) in detail.giftReviews" :key="index">
                <strong>{{ gift.productName || '未留存名称' }} · {{ gift.skuCode || '未留存 SKU' }}</strong>
                <span>待回收 {{ gift.toRecover == null ? '待核实' : gift.toRecover + ' 件' }}</span>
                <span>已回收 {{ gift.recovered == null ? '待核实' : gift.recovered + ' 件' }}</span>
              </li>
            </ul>
            <small v-else>暂无赠品回收明细，数量待核实。</small>
          </section>
          <SupplyPages v-if="visibleAfterSales.length" :disabled="!supply" :rows="visibleAfterSales" v-slot="{ part, offset }">
            <ul class="detail-list">
              <li v-for="(row, index) in part" :key="row.afterSaleNo + ':' + index"
                :class="{ 'current-after-sale': isCurrentAfterSale(row.afterSaleNo) }">
                <header>
                  <b>
                    <template v-if="supply">{{ offset + index + 1 }}. </template>
                    <template v-if="isCurrentAfterSale(row.afterSaleNo)">本次售后 · </template>{{ row.afterSaleNo }}
                  </b>
                  <span class="chip" :class="chipTone(row.status)">{{ statusText(props.labels.afterSaleStatus, row.status) }}</span>
                </header>
                <dl class="detail-facts">
                  <div><dt>售后商品</dt><dd v-for="(line, i) in afterSaleLines(row)" :key="i">{{ line }}</dd></div>
                  <div><dt>售后类型</dt><dd>{{ statusText(props.labels.afterSaleType, row.requestedType) }}</dd></div>
                  <div><dt>售后阶段</dt><dd>{{ statusText(props.labels.afterSaleStage, row.stage) }}</dd></div>
                  <div><dt>处理结果</dt><dd>{{ statusText(props.labels.afterSaleResult, row.result) }}</dd></div>
                  <div v-if="row.logistics"><dt>售后快递单号</dt><dd>{{ row.logistics }}</dd></div>
                  <div v-if="row.taskNo"><dt>关联履约单</dt><dd>{{ row.taskNo }}</dd></div>
                </dl>
                <div v-if="saleDetails.has(row.afterSaleNo)" class="sale-actions">
                  <button class="btn btn-sm" type="button" :disabled="action.busy.value"
                    @click="viewSale(row.afterSaleNo)">售后详情</button>
                </div>
              </li>
            </ul>
          </SupplyPages>
          <p v-else class="detail-placeholder">暂无售后记录。</p>
        </section>
      </div>
      <OrderSalesPanel :labels="props.labels"
        v-if="mode !== 'discount' && showSales" ref="salesPanel" :detail="detail" :editing="writable"
        :writable="writable" :pending="action.busy.value" @save="save"
      />
      <div class="order-detail-footnote">
        <span aria-hidden="true">i</span>
        <div>
          <template v-if="detail.order.sourceName">订单数据来自{{ detail.order.sourceName }}。</template>
          出库、签收、开票与售后进度以履约、财务和售后模块的实际记录为准。
        </div>
      </div>
    </div>
    <template #footer>
      <small v-if="editing && writable" class="order-detail-id">仅保存本单销售设置，不修改订单商品、原价或历史状态。</small>
      <small v-else class="order-detail-id">订单编号 {{ orderNo }}</small>
      <template v-if="editing">
        <button class="btn" type="button" :disabled="action.busy.value" @click="close">取消</button>
        <button v-if="stale && !error" class="btn" type="button" :disabled="busy" @click="loadDetail">刷新订单</button>
      </template>
      <template v-else>
        <button class="btn" type="button" :disabled="action.busy.value" @click="close">{{ source ? '返回备货' : '关闭' }}</button>
      </template>
      <button v-if="canViewContract" class="btn btn-soft" type="button" :disabled="action.busy.value" @click="contractCard?.open()">电子合同</button>
      <button v-if="editing && showSales && writable" class="btn btn-primary" form="order-sales-form" type="submit" :disabled="!salesPanel?.canSubmit">
        {{ action.busy.value && !downloading ? '正在保存…' : '保存销售设置' }}
      </button>
    </template>
  </EditorDialog>
  <StockPlanDetail v-if="linkedPlan" mode="linked" :detail="linkedPlan.detail" :arrivals="linkedPlan.arrivals"
    @close="closePlan" />
  <OrderPrintPreview v-if="printable" :fields="printable" @close="previewOpen = false" />
  <AfterSaleDialog v-if="saleTarget && readSales" :key="saleTarget.action" :target="saleTarget" :order-items="detail?.items"
    :permitted="['DETAIL']" @close="saleTarget = undefined" />
</template>

<style scoped>
/* 原生对话框仅阻止背景点击。锁定底页并隔离正文滚动，避免触底时模糊背景跟着列表跳动。 */
:global(html:has(dialog.order-detail-modal[open])) { overflow: hidden; overscroll-behavior: none; }
.order-detail-modal :deep(.reference-dialog-body) { overscroll-behavior-y: contain; }
.order-detail { display: grid; gap: 14px; min-width: 0; }
.order-detail-footnote {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 10px 13px;
  border: 1px solid var(--line-strong);
  border-radius: 10px;
  background: var(--brand-soft);
  color: var(--text-2);
  font-size: 11px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
.order-detail-footnote > span {
  display: grid;
  place-items: center;
  flex: 0 0 18px;
  height: 18px;
  border-radius: 6px;
  background: var(--brand-grad);
  color: #fff;
  font-size: 10px;
  font-weight: 800;
}
.order-detail-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 18px;
  background: var(--surface-2);
  border: 1px solid var(--line-strong);
  border-radius: 13px;
  padding: 16px 18px;
  position: relative;
  overflow: hidden;
}
.order-detail-header::before { content: ''; position: absolute; inset: 0 auto 0 0; width: 3px; background: var(--brand-grad); }
.order-detail-header > div { min-width: 0; }
.order-detail-header .eyebrow { font-size: 10px; letter-spacing: .16em; color: var(--brand); }
.order-detail-header h3 { margin: 7px 0 5px; font-size: 17px; overflow-wrap: anywhere; }
.order-detail-header strong { color: var(--brand-ink); }
.order-detail-header p { margin: 0; color: var(--text-3); font-size: 11px; line-height: 1.6; }
.order-detail-chips { display: flex; align-items: center; flex-wrap: wrap; justify-content: flex-end; gap: 7px; }
.detail-section { min-width: 0; overflow: hidden; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); }
.detail-section > h3, .timeline-heading {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 11px 13px;
  border-bottom: 1px solid var(--line);
  border-radius: 12px 12px 0 0;
  background: var(--surface-2);
  font-size: 13px;
}
.section-index { display: inline-grid; width: 24px; height: 24px; place-items: center; border-radius: 7px; background: var(--brand-soft); color: var(--brand-ink); font-size: 10px; }
.timeline-heading { flex-wrap: wrap; justify-content: space-between; }
.timeline-heading small { font-size: 10.5px; color: var(--text-3); }
.timeline-heading h3 { margin: 0; font-size: 13px; }
.timeline-legend { display: flex; flex-wrap: wrap; gap: 4px 10px; font-size: 10px; color: var(--text-3); margin-left: auto; }
.timeline-legend span::before { content: ''; display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 4px; background: var(--point, var(--text-3)); }
.current-node { color: var(--text-2); font-size: 11px; }
.current-node b { color: var(--brand-ink); }
.timeline-group { display: grid; grid-template-columns: 76px minmax(0,1fr); padding: 12px 14px; }
.timeline-group + .timeline-group { border-top: 1px dashed var(--line); }
.timeline-group h4 { margin: 9px 0; color: var(--text-3); font-size: 10.5px; }
.timeline-nodes { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; list-style: none; margin: 0; padding: 0; }
.timeline-nodes.service-nodes { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.service-nodes li:only-child { grid-column: 1 / -1; }
.done { --point: var(--success); --node-bg: var(--success-soft); }
.current { --point: var(--brand); --node-bg: var(--brand-soft); }
.processing { --point: var(--warn); --node-bg: var(--warn-soft); }
.rejected { --point: var(--danger); --node-bg: var(--danger-soft); }
.order-node, .history li {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  padding: 8px 9px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--node-bg, var(--surface-2));
  font-size: 11.5px;
  overflow-wrap: anywhere;
}
.order-node.current, .history li:first-child { border-color: var(--brand); box-shadow: 0 0 0 3px var(--brand-soft); }
.node-icon { display: inline-grid; width: 24px; height: 24px; flex: none; place-items: center; border-radius: 50%; background: var(--point, var(--surface-3)); color: var(--text-3); font-weight: 700; }
:is(.done,.current,.processing,.rejected) .node-icon { color: #fff; }
.order-node > div { min-width: 0; }
.gift-note { margin: 0; padding: 10px 13px; color: var(--text-2); background: var(--brand-soft); line-height: 1.7; font-size: 11px; }
.gift-note p, .gift-note ul { margin: 0; padding: 0; }
.gift-note li { display: flex; gap: 4px 12px; flex-wrap: wrap; margin-top: 8px; padding-top: 6px; border-top: 1px solid var(--line); }
.gift-note strong { margin-right: auto; overflow-wrap: anywhere; }
.order-node small { display: block; margin-top: 2px; color: var(--text-3); font-size: 9.5px; line-height: 1.45; }
.order-node:is(.done, .processing, .rejected) { border-color: transparent; }
.order-node.current { box-shadow: none; }
.order-node.current .node-icon { box-shadow: 0 0 0 3px var(--brand-soft); }
.node-status, .history .latest { background: var(--surface); font-size: 9.5px; border-radius: 9px; padding: 2px 6px; white-space: nowrap; }
.order-node .node-status { margin-left: auto; border: 1px solid var(--line); color: var(--point, var(--text-2)); }
.detail-facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1px; margin: 0; background: var(--line); }
.detail-facts > div { min-width: 0; background: var(--surface); padding: 10px 13px; }
.detail-facts > div:last-child:nth-child(odd) { grid-column: 1 / -1; }
.buyer-facts { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.detail-facts .wide { grid-column: 1 / -1; }
.detail-facts dt, .detail-subheading { color: var(--text-3); font-size: 10.5px; }
.detail-facts dd { margin: 4px 0 0; color: var(--text-1); font-size: 11.5px; font-weight: 600; overflow-wrap: anywhere; line-height: 1.5; }
.invoice-links { display: flex; flex-wrap: wrap; gap: 3px 8px; }
.detail-goods { display: grid; grid-template-columns: minmax(0, 1fr) 232px; gap: 14px; padding: 14px; align-items: start; }
.goods-pages { min-width: 0; }
.goods-overflow { max-height: 336px; overflow: auto; }
.goods-table { min-width: 660px; font-size: 11.5px; }
.goods-table th { position: sticky; top: 0; z-index: 1; font-size: 10.5px; }
.goods-table th, .goods-table td { padding: 9px 7px; }
.goods-table .wrap-cell { min-width: 105px; overflow-wrap: anywhere; }
.goods-table .warehouse-cell { min-width: 116px; max-width: 200px; white-space: normal; overflow-wrap: anywhere; }
.goods-table .cell-sub { font-size: 10px; }
.goods-photo-missing { display: grid; align-items: center; min-width: 40px; text-align: center; color: var(--text-3); font-size: 9px; line-height: 1.2; }
.gift-tag { margin: 4px 0 0 4px; }
.goods-table .after-sale-row { background: var(--brand-soft); }
.goods-table .source-row td { background: var(--warn-soft); }
.goods-table .source-row td:first-child { box-shadow: inset 3px 0 var(--warn); }
.order-detail .cut { color: var(--danger); }
.amount-summary { margin: 0; padding: 12px 14px; border: 1px solid var(--line-strong); border-radius: 11px; background: var(--surface-2); }
.amount-summary > div { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 6px 0; font-size: 11px; }
.amount-summary dt { color: var(--text-2); white-space: nowrap; }
.amount-summary dd { margin: 0; font-weight: 800; text-align: right; overflow-wrap: anywhere; }
.amount-summary .summary-total { margin-top: 8px; padding: 10px 0 2px; border-top: 1px dashed var(--line-strong); color: var(--brand-ink); font-size: 19px; }
.amount-summary .summary-total:first-child { border-top: 0; margin-top: 0; padding-top: 2px; }
.amount-summary .summary-total dt { color: var(--brand-ink); font-size: 12px; font-weight: 700; }
.detail-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; align-items: start; }
.detail-subheading { margin: 12px 0 6px; padding: 0 10px; border-left: 3px solid var(--brand); font-size: 11px; color: var(--text-2); }
.detail-list { list-style: none; display: grid; padding: 13px; margin: 0; gap: 8px; }
.detail-list:not(.history) > li { min-width: 0; border: 1px solid var(--line); border-radius: 9px; background: var(--surface-2); font-size: 11.5px; overflow: hidden; }
.detail-list header { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px; overflow-wrap: anywhere; }
.detail-list:not(.history) header { padding: 7px 10px; background: var(--surface-3); }
.detail-list:not(.history) > li.current-after-sale { border-color: var(--brand); }
.detail-list:not(.history) .current-after-sale header { color: var(--brand); background: var(--brand-soft); }
.after-sales h3 { flex-wrap: wrap; }
.sale-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; margin-left: auto; }
.detail-list .sale-actions { padding: 8px 10px; border-top: 1px solid var(--line); }
.detail-list header > span:not(.chip), .detail-list small { color: var(--text-3); font-size: 10px; }
.detail-list p { margin: 5px 10px; overflow-wrap: anywhere; line-height: 1.55; }
.history { max-height: 356px; overflow: auto; }
.history li > div { min-width: 0; flex: 1; }
.history header { justify-content: flex-start; }
.history .latest { background: var(--brand); color: white; }
.history time { margin-left: auto; color: var(--text-2); font-size: 10px; }
.history p { color: var(--text-2); margin: 4px 0 0; font-size: 10.5px; }
/* 收款与发票的主字段各占一行，附加凭据按有无继续换行。 */
.finance-facts { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0; background: var(--surface); }
.finance-facts > div { box-shadow: inset 0 0 0 0.5px var(--line); }
.finance-facts > div:last-child:nth-child(odd):not(.wide) { grid-column: auto; }
.finance-facts .chip { white-space: normal; }
.detail-placeholder, .order-detail-id { padding: 12px; margin: 0; color: var(--text-3); font-size: 11.5px; }
.order-detail-id { margin-right: auto; padding: 0; overflow-wrap: anywhere; }
.order-detail-error { display: flex; justify-content: center; align-items: center; gap: 8px; color: var(--danger); }
@media (max-width: 930px) {
  .timeline-nodes { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .buyer-facts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 690px) {
  .order-detail-header { flex-direction: column; align-items: flex-start; }
  .order-detail-chips { justify-content: flex-start; }
  .timeline-legend { margin-left: 0; }
  .timeline-group { grid-template-columns: minmax(0,1fr); }
  .detail-grid .detail-facts .chip { white-space: normal; }
  .detail-goods, .detail-grid, .timeline-nodes, .timeline-nodes.service-nodes { grid-template-columns: minmax(0, 1fr); }
}
</style>
