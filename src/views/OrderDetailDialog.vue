<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { formatCatalogTime } from '../api/catalogTime'
import { newRequestKey } from '../api/http'
import {
  afterSaleLabels, chipTone, formatOrderAmount, formatOrderDiscount, invoiceLabels, orderStatusLabels, paymentLabels,
  settlementLabels, statusText,
} from '../api/orderDisplay'
import { exportOrders, getOrder, saveOrderPrice, type OrderDetail, type OrderPriceAdjustment } from '../api/orders'
import { getOrderContract, type OrderContract } from '../api/orderSettings'
import EditorDialog from '../components/EditorDialog.vue'
import { hasGlobalPermission as can, staff } from '../router'
import { useTask } from '../task'

const props = defineProps<{ orderNo: string; mode?: 'view' | 'edit' | 'discount' }>()
const emit = defineEmits<{ close: []; saved: [] }>()
const detail = ref<OrderDetail | null>(null)
const unviewableImages = ref(new Set<string>())
const { busy, error, run } = useTask()
const action = useTask()
const contractTask = useTask()
const selectedDiscount = ref('')
const reason = ref('')
const contractOpen = ref(false)
const contract = ref<OrderContract>()
let saveAttempt: { payload: string; key: string } | undefined

const nodeLabels = { DONE: '已完成', CURRENT: '当前节点', WAITING: '待处理', PROCESSING: '处理中', BLOCKED: '暂缓', REJECTED: '已驳回' }
const nodeTones: Readonly<Record<string, string>> = { DONE: 'done', CURRENT: 'current', PROCESSING: 'processing', BLOCKED: 'processing', REJECTED: 'rejected' }
const nodeIcons: Readonly<Record<string, string>> = { DONE: '✓', CURRENT: '•', PROCESSING: '!', BLOCKED: '!', REJECTED: '×' }
const signLabels = { WAITING: '待签收', PART_SIGNED: '部分签收', SIGNED: '已签收' }
const deliveryLabels = { EXPRESS: '快递配送', SELF: '自送' }
const legLabels = { WAREHOUSE_TRANSFER: '仓间调拨', CUSTOMER_DELIVERY: '客户配送' }
const financeLabels = { NOT_CONFIRMED: '待财务确认', CONFIRMED: '已财务确认' }
const contractLabels = { PENDING: '待签署', PENDING_SIGN: '待签署', UNSIGNED: '待签署', SIGNED: '已签署', CANCELED: '已取消', CANCELLED: '已取消' }
const afterSaleTypes = { RETURN: '退货', EXCHANGE: '换货' }
const afterSaleStages = { PENDING: '待售后', DONE: '已售后', REJECTED: '已驳回' }
const afterSaleResults = { RETURN: '已登记退货', EXCHANGE: '已登记换货' }
const itemStatusLabels = { ...orderStatusLabels, PENDING_AFTER_SALE: '待售后', AFTER_SALE_COMPLETED: '已售后' }

const buyerFacts = computed(() => {
  const buyer = detail.value?.buyerAndShipping
  return [
    ['买家用户', buyer?.buyerName], ['联系电话', buyer?.buyerPhone], ['所属俱乐部', buyer?.clubName],
    ['收货人', buyer?.receiverName], ['收货电话', buyer?.receiverPhone], ['买家等级', buyer?.buyerLevelName],
    ['历史订单数', buyer?.buyerOrderCount == null ? null : `${buyer.buyerOrderCount} 单`], ['注册来源', buyer?.registrationSource],
  ] as const
})
const orderTimeline = computed(() => {
  const nodes = detail.value?.statusNodes
  return [
    { label: '订单状态', steps: nodes?.orderSteps ?? [] },
    { label: '售后与发票', steps: nodes?.serviceSteps ?? [] },
  ].filter(({ steps }) => steps.length > 0)
})
const moneyRows = computed(() => {
  const amount = detail.value?.amounts
  const receivable = detail.value?.receivable
  return [
    { label: '商品总额', value: amount?.goodsAmount },
    { label: '优惠金额', value: amount?.discountAmount },
    { label: '运费', value: amount?.freightAmount },
    { label: '已收金额', value: receivable?.receivedAmount ?? amount?.receivedAmount },
    { label: '应付金额', value: amount?.payableAmount, primary: true },
    { label: '未收金额', value: receivable?.outstandingAmount ?? amount?.outstandingAmount },
  ]
})
const logisticsFacts = computed(() => {
  const data = detail.value?.logistics
  return [
    ['发货路径', data?.routeName], ['履约单号', data?.taskNo], ['发货仓', joinNames(data?.warehouseNames)],
    ['总部仓流向单号', data?.flowNo], ['签收状态', statusText(signLabels, data?.signStatus)],
    ['签收时间', formatCatalogTime(data?.signedAt)], ['签收台账编号', data?.signatureNo], ['处理人', data?.handlerName],
  ] as const
})
const paymentFacts = computed(() => {
  const order = detail.value?.order
  const payment = detail.value?.payment
  const facts = [
    ['支付方式', statusText(settlementLabels, order?.settlementMode)],
    ['支付状态', statusText(paymentLabels, payment?.paymentStatus ?? order?.paymentStatus)],
    ['财务确认', statusText(financeLabels, payment?.financialStatus)],
  ]
  if (order?.settlementMode === 'CREDIT') facts.push(['账期到期日', formatCatalogTime(payment?.dueAt)])
  return facts
})
const contractUrl = computed(() => {
  return detail.value?.order.settlementMode === 'CREDIT' ? safeFileUrl(detail.value.contractFile?.url) : ''
})
const invoicePreview = computed(() => safeFileUrl(detail.value?.invoice?.previewRef?.url))
const invoiceDownload = computed(() => safeFileUrl(detail.value?.invoice?.downloadRef?.url))
const editing = computed(() => props.mode === 'edit' || props.mode === 'discount')
const discount = computed(() => detail.value?.salesDiscount)
const canSave = computed(() => can('orders.priceAdjust') && Boolean(detail.value?.order.allowedActions?.some(
  (entry) => entry === 'EDIT_ORDER' || entry === 'SET_SALES_DISCOUNT',
)))
const priceOption = computed(() => selectedDiscount.value === '' ? undefined
  : discount.value?.options[Number(selectedDiscount.value)])
const previewPayable = computed(() => selectedDiscount.value === 'restore'
  ? discount.value?.originalPayableAmount : priceOption.value?.previewPayableAmount ?? detail.value?.amounts.payableAmount)
const canExport = computed(() => can('orders.export') && detail.value?.order.allowedActions?.includes('EXPORT_ORDER'))

function safeFileUrl(value?: string | null) {
  if (!value) return ''
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? value : ''
  } catch {
    return ''
  }
}

function joinNames(names?: string[] | null) {
  return names?.length ? names.join('、') : '—'
}

function loadDetail() {
  return run(async () => { detail.value = await getOrder(props.orderNo) })
}

function save() {
  if (!detail.value || !canSave.value || !selectedDiscount.value) return
  const body: OrderPriceAdjustment = { version: detail.value.order.version, action: 'RESTORE', reason: reason.value.trim() || undefined }
  if (selectedDiscount.value === 'restore') {
    if (!discount.value?.canRestore) return
  } else {
    const option = priceOption.value
    if (!discount.value?.eligible || !option) return
    body.action = 'APPLY'
    body.ruleId = option.ruleId
    body.rateBps = option.rateBps
  }
  void action.run(async () => {
    const payload = JSON.stringify(body)
    if (saveAttempt?.payload !== payload) saveAttempt = { payload, key: newRequestKey() }
    await saveOrderPrice(props.orderNo, body, saveAttempt.key)
    emit('saved')
  })
}

function download() {
  if (!canExport.value) return
  void action.run(() => exportOrders({}, props.orderNo), '订单明细已导出。')
}

function openContract() {
  if (!can('orders') || detail.value?.order.settlementMode !== 'CREDIT') return
  contract.value = undefined
  contractOpen.value = true
  void contractTask.run(async () => {
    const current = await getOrderContract(props.orderNo)
    if (current.orderNo !== props.orderNo || !contractOpen.value) return
    contract.value = current
    if (detail.value) detail.value.contractFile = current.contractFile
  })
}

function close() {
  if (!action.busy.value) emit('close')
}

onMounted(loadDetail)
</script>

<template>
  <EditorDialog :title="`${editing ? '编辑订单' : '订单详情'} · ${orderNo}`" eyebrow="ORDER DETAIL · 电商后台视图" size="xl" @close="close">
    <p v-if="busy" class="empty-state" role="status">正在加载订单详情…</p>
    <div v-else-if="error" class="order-detail-error" role="alert">
      <p>{{ error }}</p>
      <button class="btn btn-sm" type="button" @click="loadDetail">重试</button>
    </div>
    <div v-else-if="detail" class="order-detail">
      <header class="order-detail-header">
        <div>
          <h3>订单号 <strong>{{ detail.order.orderNo }}</strong></h3>
          <p>
            下单时间 {{ formatCatalogTime(detail.order.createdAt) }}
            <span>· 订单来源 {{ detail.order.sourceName || '—' }}</span>
            <span>· 订单类型 {{ detail.order.orderTypeName || '—' }}</span>
          </p>
          <p v-if="detail.order.closedAt">关单时间 {{ formatCatalogTime(detail.order.closedAt) }}</p>
        </div>
        <div class="order-detail-chips">
          <span class="chip" :class="chipTone(detail.order.displayStatus)">{{ statusText(orderStatusLabels, detail.order.displayStatus) }}</span>
          <span class="chip" :class="chipTone(detail.order.settlementMode)">{{ statusText(settlementLabels, detail.order.settlementMode) }}</span>
          <button v-if="canExport" class="btn btn-sm" type="button" :disabled="action.busy.value" @click="download">导出订单</button>
        </div>
      </header>

      <section v-if="editing || discount?.canRestore" class="detail-section">
        <h3>销售设置折扣</h3>
        <div class="sales-editor">
          <p>现金订单原价 <b>{{ formatOrderAmount(detail.amounts.goodsAmount) }}</b> · 当前应付 <b>{{ formatOrderAmount(detail.amounts.payableAmount) }}</b></p>
          <form v-if="editing && canSave" id="order-sales-form" class="sales-fields" @submit.prevent="save">
            <label class="field">
              <span>销售确认人</span>
              <input :value="staff?.name ?? ''" readonly />
            </label>
            <label class="field">
              <span>本单销售折扣</span>
              <select v-model="selectedDiscount" required :disabled="action.busy.value">
                <option value="">请选择折扣</option>
                <option v-if="discount?.canRestore" value="restore">恢复原订单折扣</option>
                <option v-for="(option, index) in discount?.options ?? []" :key="`${option.ruleId}:${option.rateBps}`" :value="String(index)">
                  {{ formatOrderDiscount(option.rateBps) }} · {{ option.ruleName }}
                </option>
              </select>
            </label>
            <div class="sales-preview"><span>预计应付（保存后生效）</span><strong>{{ formatOrderAmount(previewPayable) }}</strong></div>
            <label class="field sales-reason">
              <span>调整原因</span>
              <input v-model="reason" maxlength="255" :disabled="action.busy.value" placeholder="填写业务说明（选填）" />
            </label>
          </form>
          <p v-if="discount?.reason" class="detail-placeholder" role="status">{{ discount.reason }}</p>
          <p v-if="editing && canSave" class="detail-placeholder">按订单原价计算，销售折扣替换原订单折扣。保存时重新核验交易状态和规则。</p>
        </div>
      </section>

      <section class="detail-section timeline-section">
        <header class="timeline-heading">
          <h3>订单状态节点</h3>
          <span v-if="detail.statusNodes.currentNodeName" class="current-node">当前节点 <b>{{ detail.statusNodes.currentNodeName }}</b></span>
        </header>
        <div v-for="group in orderTimeline" :key="group.label" class="timeline-group">
          <h4>{{ group.label }}</h4>
          <ol :class="['timeline-nodes', { 'service-nodes': group.label === '售后与发票' }]">
            <li v-for="(node, index) in group.steps" :key="index" :class="['order-node', nodeTones[node.status]]">
              <span class="node-icon" aria-hidden="true">{{ nodeIcons[node.status] ?? index + 1 }}</span>
              <div>
                <strong>{{ node.title }}</strong>
                <small v-if="node.occurredAt">{{ formatCatalogTime(node.occurredAt) }}</small>
                <small v-if="node.summary">{{ node.summary }}</small>
              </div>
              <span class="node-status">{{ statusText(nodeLabels, node.status) }}</span>
            </li>
          </ol>
        </div>
        <p v-if="!orderTimeline.length" class="detail-placeholder">暂无状态节点。</p>
      </section>

      <section class="detail-section">
        <h3><span class="section-index" aria-hidden="true">01</span>买家与收货信息</h3>
        <dl class="detail-facts buyer-facts">
          <div v-for="[label, value] in buyerFacts" :key="label"><dt>{{ label }}</dt><dd>{{ value || '—' }}</dd></div>
          <div class="wide"><dt>收货地址</dt><dd>{{ detail.buyerAndShipping?.shippingAddress || '—' }}</dd></div>
        </dl>
      </section>

      <section class="detail-section">
        <h3><span class="section-index" aria-hidden="true">02</span>商品明细 · SKU 级</h3>
        <div class="detail-goods">
          <div v-if="detail.items.length" class="table-wrap goods-overflow">
            <table class="data-table goods-table">
              <thead>
                <tr>
                  <th scope="col">商品图</th><th scope="col">商品名称 / 品类</th><th scope="col">SKU 编码 / 规格</th>
                  <th scope="col">单价</th><th scope="col">数量</th><th scope="col">折扣</th>
                  <th scope="col">小计</th><th scope="col">供应商 / 发货仓</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="item in detail.items" :key="item.orderItemId">
                  <td>
                    <img
                      v-if="item.image?.url && !unviewableImages.has(item.orderItemId)" :src="item.image.url"
                      :alt="item.productName + '商品图'" class="thumb" loading="lazy" referrerpolicy="no-referrer"
                      @error="unviewableImages.add(item.orderItemId)"
                    />
                    <span v-else class="thumb goods-photo-missing">无商品图</span>
                  </td>
                  <td class="wrap-cell">
                    <b>{{ item.productName }}</b>
                    <span v-if="item.itemKind === 'GIFT'" class="chip chip-brand gift-tag">赠品</span>
                    <small class="cell-sub">{{ item.categoryName || '—' }}</small>
                    <span v-if="item.afterSaleStatus" class="chip" :class="chipTone(item.afterSaleStatus)">{{ statusText(afterSaleLabels, item.afterSaleStatus) }}</span>
                    <span v-else-if="item.itemStatus" class="chip" :class="chipTone(item.itemStatus)">{{ statusText(itemStatusLabels, item.itemStatus) }}</span>
                  </td>
                  <td><b>{{ item.skuCode || '—' }}</b><small class="cell-sub">{{ item.skuSpec || '—' }}</small></td>
                  <td class="money">{{ formatOrderAmount(item.unitPrice) }}</td>
                  <td>{{ item.quantity }} {{ item.saleUnitName ?? '' }}</td>
                  <td>{{ formatOrderDiscount(item.discountRateBps) }}</td>
                  <td class="money">{{ formatOrderAmount(item.subtotal) }}</td>
                  <td>{{ joinNames(item.supplierNames) }}<small class="cell-sub">{{ joinNames(item.warehouseNames) }}</small></td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-else class="detail-placeholder">暂无订单商品明细。</p>
          <dl class="amount-summary" aria-label="金额汇总">
            <div v-for="row in moneyRows" :key="row.label" :class="{ 'summary-total': row.primary }">
              <dt>{{ row.label }}</dt>
              <dd>{{ row.label === '优惠金额' && row.value != null && row.value > 0 ? '− ' : '' }}{{ formatOrderAmount(row.value) }}</dd>
            </div>
          </dl>
        </div>
      </section>

      <div class="detail-grid">
        <section class="detail-section">
          <h3><span class="section-index" aria-hidden="true">03</span>物流信息</h3>
          <template v-if="detail.logistics">
            <dl class="detail-facts">
              <div v-for="[label, value] in logisticsFacts" :key="label"><dt>{{ label }}</dt><dd>{{ value || '—' }}</dd></div>
            </dl>
            <ol v-if="detail.logistics.legs?.length" class="detail-list">
              <li v-for="(leg, index) in detail.logistics.legs" :key="leg.shipmentNo || index">
                <header><b>{{ statusText(legLabels, leg.legType) }}</b><span>{{ leg.statusName || '—' }}</span></header>
                <p v-if="leg.fromName || leg.toName">{{ leg.fromName || '—' }} → {{ leg.toName || '—' }}</p>
                <dl class="detail-facts">
                  <div><dt>配送方式</dt><dd>{{ statusText(deliveryLabels, leg.deliveryMethod) }}</dd></div>
                  <div><dt>承运公司 / 单号</dt><dd>{{ leg.carrierName || '—' }} / {{ leg.trackingNo || '—' }}</dd></div>
                  <div><dt>发货时间</dt><dd>{{ formatCatalogTime(leg.outboundAt) }}</dd></div>
                  <div><dt>到仓时间</dt><dd>{{ formatCatalogTime(leg.arrivedAt) }}</dd></div>
                  <div><dt>签收确认</dt><dd>{{ formatCatalogTime(leg.signedAt) }}</dd></div>
                </dl>
              </li>
            </ol>
            <p v-else class="detail-placeholder">暂无物流记录。</p>
          </template>
          <p v-else class="detail-placeholder">暂无物流信息。</p>
        </section>

        <section class="detail-section">
          <h3><span class="section-index" aria-hidden="true">04</span>收款和发票确认</h3>
          <h4 class="detail-subheading">收款</h4>
          <dl class="detail-facts">
            <div v-for="[label, value] in paymentFacts" :key="label"><dt>{{ label }}</dt><dd>{{ value }}</dd></div>
          </dl>
          <h4 class="detail-subheading">发票确认</h4>
          <dl class="detail-facts">
            <div>
              <dt>发票状态</dt>
              <dd><span v-if="detail.invoice?.status" class="chip" :class="chipTone(detail.invoice.status)">{{ statusText(invoiceLabels, detail.invoice.status) }}</span><template v-else>—</template></dd>
            </div>
            <div><dt>申请时间</dt><dd>{{ formatCatalogTime(detail.invoice?.appliedAt) }}</dd></div>
            <div><dt>开票时间</dt><dd>{{ formatCatalogTime(detail.invoice?.issuedAt) }}</dd></div>
            <div v-if="detail.invoice?.blockedReason"><dt>暂缓原因</dt><dd>{{ detail.invoice.blockedReason }}</dd></div>
            <div v-if="invoicePreview || invoiceDownload">
              <dt>发票查看</dt>
              <dd class="invoice-links">
                <a v-if="invoicePreview" :href="invoicePreview" class="link-btn" target="_blank" rel="noopener noreferrer">查看发票</a>
                <a v-if="invoiceDownload" :href="invoiceDownload" class="link-btn" target="_blank" rel="noopener noreferrer">下载发票</a>
              </dd>
            </div>
          </dl>
        </section>

        <section class="detail-section">
          <h3><span class="section-index" aria-hidden="true">06</span>操作日志</h3>
          <ol v-if="detail.logs?.length" class="detail-list">
            <li v-for="(entry, index) in detail.logs" :key="index">
              <header><b>{{ entry.title }}</b><span>{{ statusText(nodeLabels, entry.status) }}</span></header>
              <p v-if="entry.summary">{{ entry.summary }}</p>
              <small v-if="entry.occurredAt || entry.actorName">{{ formatCatalogTime(entry.occurredAt) }}<template v-if="entry.actorName"> · {{ entry.actorName }}</template></small>
            </li>
          </ol>
          <p v-else class="detail-placeholder">暂无操作日志。</p>
        </section>

        <section class="detail-section">
          <h3><span class="section-index" aria-hidden="true">05</span>售后信息</h3>
          <ul v-if="detail.afterSales?.length" class="detail-list">
            <li v-for="row in detail.afterSales" :key="row.afterSaleNo">
              <header>
                <b>{{ row.afterSaleNo }}</b>
                <span class="chip" :class="chipTone(row.status)">{{ statusText(afterSaleLabels, row.status) }}</span>
              </header>
              <dl class="detail-facts">
                <div><dt>售后商品</dt><dd>{{ row.goods || '—' }}<template v-if="row.qty != null"> × {{ row.qty }}</template></dd></div>
                <div><dt>售后类型</dt><dd>{{ statusText(afterSaleTypes, row.requestedType) }}</dd></div>
                <div><dt>售后阶段</dt><dd>{{ statusText(afterSaleStages, row.stage) }}</dd></div>
                <div><dt>处理结果</dt><dd>{{ statusText(afterSaleResults, row.result) }}</dd></div>
                <div v-if="row.logistics"><dt>售后快递单号</dt><dd>{{ row.logistics }}</dd></div>
                <div v-if="row.taskNo"><dt>关联履约单</dt><dd>{{ row.taskNo }}</dd></div>
              </dl>
            </li>
          </ul>
          <p v-else class="detail-placeholder">暂无售后记录。</p>
        </section>
      </div>
    </div>
    <template #footer>
      <small class="order-detail-id">订单编号 {{ orderNo }}</small>
      <span v-if="action.error.value" class="sales-error" role="alert">{{ action.error.value }}</span>
      <span v-if="action.notice.value" role="status">{{ action.notice.value }}</span>
      <template v-if="editing">
        <button class="btn" type="button" :disabled="action.busy.value" @click="close">取消</button>
        <button class="btn btn-primary" form="order-sales-form" type="submit" :disabled="action.busy.value || !canSave || !selectedDiscount">
          {{ action.busy.value ? '正在保存…' : '保存销售设置' }}
        </button>
      </template>
      <template v-else>
        <a v-if="contractUrl" :href="contractUrl" class="btn" target="_blank" rel="noopener noreferrer">电子合同文件</a>
        <button v-if="can('orders') && detail?.order.settlementMode === 'CREDIT'" class="btn" type="button" @click="openContract">电子合同</button>
        <button class="btn btn-primary" type="button" :disabled="action.busy.value" @click="close">关闭</button>
      </template>
    </template>
  </EditorDialog>
  <EditorDialog v-if="contractOpen" title="电子合同" eyebrow="ORDER CONTRACT" size="lg" @close="contractOpen = false">
    <p v-if="contractTask.busy.value" role="status">正在读取电子合同…</p>
    <p v-else-if="contractTask.error.value" class="sales-error" role="alert">{{ contractTask.error.value }}</p>
    <article v-else-if="contract" class="contract-document">
      <h3>{{ contract.title }}</h3>
      <p>{{ contract.contractNo }} · {{ contractLabels[contract.status as keyof typeof contractLabels] ?? contract.status }}</p>
      <p>订单 {{ contract.orderNo }} · {{ contract.creditDays ?? '—' }} 天 · 到期 {{ contract.dueDate || '—' }} · {{ formatOrderAmount(contract.amount) }}</p>
      <a v-if="safeFileUrl(contract.contractFile?.url)" :href="safeFileUrl(contract.contractFile?.url)"
        class="btn" target="_blank" rel="noopener noreferrer">电子合同文件</a>
      <h4>下单时的合同模板正文 · 第 {{ contract.versionNo }} 版</h4>
      <pre>{{ contract.content }}</pre>
    </article>
    <template #footer><button class="btn" type="button" @click="contractOpen = false">关闭</button></template>
  </EditorDialog>
</template>

<style scoped>
.order-detail { display: grid; gap: 14px; min-width: 0; }
.sales-editor { display: grid; gap: 10px; padding: 13px; }
.sales-editor p { margin: 0; }
.sales-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; }
.sales-preview { display: grid; align-content: center; gap: 3px; padding: 6px 10px; background: var(--brand-soft); border-radius: 8px; }
.sales-preview strong { color: var(--brand-ink); }
.sales-reason { grid-column: 1 / -1; }
.sales-error { color: var(--danger); }
.contract-document pre { overflow-wrap: anywhere; white-space: pre-wrap; font: inherit; }
.order-detail-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  background: var(--brand-soft);
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 15px 16px;
}
.order-detail-header h3 { margin: 0 0 5px; font-size: 19px; overflow-wrap: anywhere; }
.order-detail-header strong { color: var(--brand-ink); }
.order-detail-header p { margin: 3px 0 0; color: var(--text-2); font-size: 11.5px; }
.order-detail-chips { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 5px; }
.detail-section { min-width: 0; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); }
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
.timeline-heading { justify-content: space-between; }
.timeline-heading h3 { margin: 0; font-size: 13px; }
.current-node { color: var(--text-3); font-size: 11px; }
.current-node b { color: var(--brand-ink); }
.timeline-group { padding: 10px 13px 12px; }
.timeline-group + .timeline-group { border-top: 1px solid var(--line); }
.timeline-group h4, .detail-subheading { margin: 0 0 9px; color: var(--text-2); font-size: 11.5px; }
.timeline-nodes { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; list-style: none; margin: 0; padding: 0; }
.timeline-nodes.service-nodes { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.order-node {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  min-width: 0;
  padding: 9px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: var(--surface-2);
  font-size: 11.5px;
}
.node-icon { display: inline-grid; width: 19px; height: 19px; flex: none; place-items: center; border-radius: 50%; background: var(--surface-3); color: var(--text-3); font-weight: 700; }
.order-node small { display: block; margin-top: 4px; color: var(--text-3); overflow-wrap: anywhere; }
.node-status { margin-left: auto; color: var(--text-3); white-space: nowrap; font-size: 9.5px; }
.order-node.done .node-icon { background: var(--success-soft); color: var(--success); }
.order-node.current { border-color: var(--brand); background: var(--brand-soft); }
.order-node.current .node-icon { background: var(--brand); color: var(--surface); }
.order-node.processing .node-icon { background: var(--warn-soft); color: var(--warn); }
.order-node.rejected .node-icon { background: var(--danger-soft); color: var(--danger); }
.detail-facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 11px 9px; margin: 0; padding: 13px; }
.buyer-facts { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.detail-facts .wide { grid-column: 1 / -1; }
.detail-facts dt, .detail-subheading { color: var(--text-3); font-size: 11px; }
.detail-facts dd { margin: 3px 0 0; color: var(--text-1); font-size: 12px; font-weight: 600; overflow-wrap: anywhere; }
.invoice-links { display: flex; flex-wrap: wrap; gap: 3px 8px; }
.detail-goods { display: grid; grid-template-columns: minmax(0, 1fr) 190px; gap: 12px; padding: 13px; align-items: start; }
.goods-overflow { border: 1px solid var(--line); border-radius: 9px; }
.goods-table { min-width: 650px; }
.goods-table th, .goods-table td { padding: 8px; }
.goods-table .wrap-cell { min-width: 105px; }
.goods-photo-missing { display: grid; align-items: center; min-width: 40px; text-align: center; color: var(--text-3); font-size: 9px; line-height: 1.2; }
.gift-tag { margin: 4px 0 0 4px; }
.amount-summary { margin: 0; padding: 5px 9px; border: 1px solid var(--line); border-radius: 9px; background: var(--surface-2); }
.amount-summary > div { display: flex; justify-content: space-between; gap: 6px; padding: 8px 3px; font-size: 11.5px; }
.amount-summary dt { color: var(--text-2); }
.amount-summary dd { margin: 0; font-weight: 700; text-align: right; }
.amount-summary .summary-total { margin: 2px -2px; padding: 8px 5px; border-radius: 7px; background: var(--brand-soft); color: var(--brand-ink); }
.summary-total dt { color: var(--brand-ink); }
.detail-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; align-items: start; }
.detail-subheading { margin: 12px 13px 0; padding-bottom: 4px; border-bottom: 1px solid var(--line); }
.detail-list { list-style: none; display: grid; padding: 13px; margin: 0; gap: 8px; }
.detail-list > li { padding: 9px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface-2); font-size: 11.5px; }
.detail-list header { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
.detail-list header > span, .detail-list small { color: var(--text-3); }
.detail-list p { margin: 4px 0; overflow-wrap: anywhere; }
.detail-list .detail-facts { padding: 8px 0 0; }
.detail-placeholder, .order-detail-id { padding: 12px; margin: 0; color: var(--text-3); font-size: 11.5px; }
.order-detail-id { margin-right: auto; padding: 0; overflow-wrap: anywhere; }
.order-detail-error { display: flex; justify-content: center; align-items: center; gap: 8px; color: var(--danger); }
@media (max-width: 930px) {
  .timeline-nodes { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .buyer-facts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 690px) {
  .order-detail-header { flex-direction: column; }
  .detail-goods, .detail-grid, .timeline-nodes, .timeline-nodes.service-nodes { grid-template-columns: minmax(0, 1fr); }
}
</style>
