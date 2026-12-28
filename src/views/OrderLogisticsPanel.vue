<script setup lang="ts">
import TrackingButton from '../components/TrackingButton.vue'
import { computed } from 'vue'
import { formatCatalogTime } from '../api/catalogTime'
import { afterSaleLines, shippingWarehouses, statusText, type OrderLabels } from '../api/orderDisplay'
import type { OrderDetail } from '../api/orders'
import SupplyPages from '../components/SupplyPages.vue'

const props = defineProps<{
  orderNo?: string
  logistics?: OrderDetail['logistics']
  fulfillment?: OrderDetail['fulfillment']
  afterSales: OrderDetail['afterSales']
  labels: OrderLabels
  supply?: boolean
}>()

const legs = computed(() => props.logistics?.legs ?? [])
const warehouses = computed(() => shippingWarehouses(props.logistics?.warehouseNames).join('、'))
const tasks = computed(() => {
  if (props.logistics?.taskNo) return props.logistics.taskNo
  const numbers = props.fulfillment?.lines?.map(line => line.taskNo).filter(Boolean)
  return [...new Set(numbers)].join('、') || '—'
})
// 只有配送单能证明已经从某仓出库。任务仓可能只是尚未出库的默认仓。
const relay = computed(() => {
  const [first, last] = legs.value
  // 只有一段明确的调拨和接续的客户配送才是两段路线。并行的配送批次不能相互拼接。
  if (legs.value.length !== 2 || first?.legType !== 'WAREHOUSE_TRANSFER' || last?.legType !== 'CUSTOMER_DELIVERY'
      || !first.fromName?.trim() || !first.toName?.trim() || first.toName.trim() !== last.fromName?.trim()) return null
  return {
    origin: first.fromName.trim(),
    via: first.toName.trim(),
    forwarded: !!first.arrivedAt && !!last.outboundAt && Date.parse(first.arrivedAt) <= Date.parse(last.outboundAt),
  }
})
const sources = computed(() => relay.value ? [relay.value.origin]
  : [...new Set(legs.value.map(leg => leg.fromName?.trim()).filter(Boolean))])
const signed = computed(() => props.logistics?.signStatus === 'SIGNED')
</script>

<template>
  <div class="logistics">
    <div v-if="logistics" class="shipping-head">
      <div class="shipping-route">
        <span>{{ sources.length ? sources.join('、') + '发货' : '发货仓　' + warehouses }}</span>
        <strong>{{ logistics.routeName || '—' }}</strong>
        <small v-if="logistics.flowNo">总部仓流向单 {{ logistics.flowNo }}</small>
        <small v-else>依据履约单 {{ tasks }}</small>
      </div>
      <div class="sign-result" :class="{ signed }">
        <i aria-hidden="true">{{ signed ? '✓' : '·' }}</i>
        <div>
          <small>签收状态</small>
          <strong>{{ statusText(labels.signStatus, logistics.signStatus) }}</strong>
          <small v-if="logistics.signedAt">{{ formatCatalogTime(logistics.signedAt) }}</small>
          <small v-if="logistics.signatureNo" class="receipt">签收回执编号 {{ logistics.signatureNo }}</small>
        </div>
      </div>
    </div>
    <SupplyPages :disabled="!supply" :rows="legs" v-slot="{ part, offset }">
      <div v-if="legs.length || afterSales.length" class="shipping-legs">
        <article v-for="(leg, index) in part" :key="leg.shipmentNo || offset + index" class="shipping-leg">
          <header>
            <span>{{ String(offset + index + 1).padStart(2, '0') }}</span>
            <b v-if="leg.fromName">{{ leg.fromName }} → {{ leg.legType === 'CUSTOMER_DELIVERY' ? '购买人' : leg.toName || '—' }}</b>
            <b v-else>{{ statusText(labels.legType, leg.legType) }}</b>
            <small :class="{ done: leg.signedAt || leg.arrivedAt }">{{ statusText(labels.shipmentStatus, leg.status) }}</small>
          </header>
          <dl>
            <div v-if="leg.legType === 'WAREHOUSE_TRANSFER' || leg.carrierName"><dt>承运公司</dt><dd>{{ leg.carrierName || '—' }}</dd></div>
            <div v-if="leg.legType !== 'WAREHOUSE_TRANSFER'"><dt>配送方式</dt><dd class="highlight">{{ statusText(labels.deliveryMethod, leg.deliveryMethod) }}</dd></div>
            <div>
              <dt>{{ relay ? (index + offset === 0 ? '一次物流单' : '二次物流单') : '物流单号' }}</dt>
              <dd v-if="!leg.trackingNo && ['SELF', 'SELF_DELIVERY'].includes(leg.deliveryMethod || '')" class="done">自送（无快递单号）</dd>
              <dd v-else class="tracking highlight">{{ leg.trackingNo || '—' }}</dd>
            </div>
            <div><dt>{{ relay && index + offset === 0 ? relay.origin + '发货时间' : '出库时间' }}</dt><dd>{{ formatCatalogTime(leg.outboundAt) }}</dd></div>
            <div v-if="leg.legType === 'WAREHOUSE_TRANSFER' || leg.arrivedAt"><dt>{{ relay ? '到仓 / 收货确认' : '到仓时间' }}</dt><dd>{{ formatCatalogTime(leg.arrivedAt) }}</dd></div>
            <div v-if="leg.legType === 'CUSTOMER_DELIVERY'"><dt>{{ relay ? '最终收件人' : '收货人' }}</dt><dd class="receiver">{{ leg.toName || '—' }}</dd></div>
            <div v-if="leg.shipmentNo"><dt>配送批次</dt><dd>{{ leg.shipmentNo }}</dd></div>
            <div v-if="leg.signedAt || leg.legType === 'CUSTOMER_DELIVERY'"><dt>签收确认</dt><dd>{{ formatCatalogTime(leg.signedAt) }}</dd></div>
            <div v-if="leg.acceptanceNo && leg.acceptanceNo !== logistics?.signatureNo"><dt>签收回执编号</dt><dd class="receipt">{{ leg.acceptanceNo }}</dd></div>
          </dl>
          <TrackingButton v-if="leg.shipmentNo && leg.trackingNo && leg.legType === 'CUSTOMER_DELIVERY'"
            kind="CUSTOMER" :no="leg.shipmentNo" :order-no="orderNo" :carrier="leg.carrierName" :tracking-no="leg.trackingNo" />
        </article>
        <aside v-if="afterSales.length" class="after-express">
          <header><b>售后商品快递</b><small>共 {{ afterSales.length }} 条售后记录</small></header>
          <div v-for="(row, index) in afterSales" :key="row.afterSaleNo + ':' + index">
            <div class="sale-item">
              <strong v-for="(line, i) in afterSaleLines(row)" :key="i">{{ line }}</strong>
              <span v-if="row.stage">{{ statusText(labels.afterSaleStage, row.stage) }}</span>
              <b v-if="row.result">{{ statusText(labels.afterSaleResult, row.result) }}</b>
              <slot name="review" :number="row.afterSaleNo" />
            </div>
            <dl>
              <div><dt>售后单号</dt><dd>{{ row.afterSaleNo }}</dd></div>
              <div><dt>售后类型 / 状态</dt><dd>{{ statusText(labels.afterSaleType, row.requestedType) }} · {{ statusText(labels.afterSaleStatus, row.status) }}</dd></div>
              <div><dt>退回快递</dt><dd class="tracking highlight">{{ row.logistics || '—' }}</dd></div>
              <div v-if="row.taskNo"><dt>关联履约单</dt><dd>{{ row.taskNo }}</dd></div>
            </dl>
          </div>
        </aside>
      </div>
      <p v-else class="empty">{{ logistics ? '暂无物流记录。' : '暂无物流信息。' }}</p>
    </SupplyPages>
    <small v-if="relay?.forwarded">↻ {{ relay.via }}到仓后已二次出库</small>
    <dl v-if="logistics" class="shipping-foot">
      <div><dt>履约单号</dt><dd>{{ tasks }}</dd></div>
      <div><dt>发货仓</dt><dd>{{ warehouses }}</dd></div>
      <div><dt>处理人</dt><dd class="handler">{{ logistics.handlerName || '—' }}</dd></div>
      <div><dt>自动签收兜底</dt><dd>{{ logistics.autoSignHours == null ? '—' : logistics.autoSignHours + ' 小时' }}</dd></div>
    </dl>
  </div>
</template>

<style scoped>
.logistics { display: grid; grid-template-columns: minmax(0,1fr); gap: 10px; font-size: 11.5px; overflow-wrap: anywhere; }
.shipping-head { display: grid; grid-template-columns: minmax(0, 1.45fr) minmax(0, 1fr); gap: 10px; }
.shipping-head > div { border: 1px solid var(--line); border-radius: 11px; padding: 10px 12px; background: var(--surface-2); }
.shipping-route, .sign-result > div { display: grid; align-content: center; justify-items: start; gap: 4px; }
.shipping-route span { color: var(--brand-ink); border: 1px solid var(--line-strong); background: var(--brand-soft); border-radius: 20px; padding: 3px 8px; font-weight: 700; font-size: 10px; }
small, dt { color: var(--text-3); font-size: 9.5px; }
.shipping-head .sign-result { display: flex; align-items: center; gap: 9px; background: var(--warn-soft); color: var(--warn); }
.shipping-head .signed { background: var(--success-soft); color: var(--success); }
.sign-result i { flex: none; display: grid; place-items: center; width: 26px; height: 26px; background: var(--warn); color: white; border-radius: 50%; font: bold 16px/1 system-ui; }
.signed i { background: var(--success); }
.sign-result strong { font-size: 14px; }
.shipping-legs { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(148px,100%),1fr)); gap: 8px; }
article, aside { display: flex; flex-direction: column; min-width: 0; border: 1px solid var(--line); border-radius: 11px; overflow: hidden; }
.shipping-leg { background: var(--surface-2); }
header { display: flex; align-items: center; gap: 7px; padding: 8px 10px; background: var(--brand-soft); }
header span { flex: none; white-space: nowrap; padding: 2px 5px; border-radius: 6px; color: var(--brand-ink); background: var(--surface); border: 1px solid var(--line-strong); font-size: 10px; }
header small { margin-left: auto; color: var(--warn); flex-shrink: 0; max-width: 34%; }
.done { color: var(--success); }
dl { margin: 0; display: grid; flex: 1; }
dl > div { padding: 7px 10px; border-top: 1px solid var(--line); min-width: 0; }
dd { margin: 2px 0 0; font-size: 10.5px; font-weight: 600; line-height: 1.45; }
.highlight, .sale-item b { color: var(--brand-ink); }
.shipping-foot { grid-template-columns: repeat(4,minmax(0,1fr)); border: 1px dashed var(--line-strong); border-radius: 10px; }
.shipping-foot div { border-top: none; }
.after-express { border: 1px dashed var(--line-strong); }
.after-express header { background: var(--surface-2); }
.after-express header small { color: var(--text-3); max-width: 50%; }
.after-express > div { border-top: 1px dashed var(--line-strong); }
.sale-item { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; padding: 10px; font-size: 10.5px; }
.sale-item strong { width: 100%; font-size: 12px; }
.sale-item span { padding: 3px 7px; background: var(--warn-soft); color: var(--warn); border-radius: 12px; }
.empty { padding: 12px; margin: 0; color: var(--text-3); }
@media (max-width: 740px) {
  .shipping-head { grid-template-columns: minmax(0,1fr); }
  .shipping-foot { grid-template-columns: repeat(2,minmax(0,1fr)); }
}
</style>
