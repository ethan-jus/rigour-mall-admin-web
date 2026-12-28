<script setup lang="ts">
import { states as logisticsStates } from '../api/tracking'
import TrackingButton from '../components/TrackingButton.vue'
import { ref, shallowRef } from 'vue'
import { box, money, type GoodsDetail, type Movement } from '../api/overview'
import { formatCatalogTime as time } from '../api/catalogTime'
import { sourceNames } from '../api/inventory'
import { loadOrderLabels, type OrderLabels } from '../api/orderDisplay'
import { hasGlobalPermission } from '../router'
import { useTask } from '../task'
import EditorDialog from '../components/EditorDialog.vue'
import EvidencePhotos from '../components/EvidencePhotos.vue'
import ProductPhoto from '../components/ProductPhoto.vue'
import OrderDetailDialog from './OrderDetailDialog.vue'

const { detail: d } = defineProps<{ detail: GoodsDetail }>()
const emit = defineEmits<{ close: [] }>()
const { row: r, goods: g, warehouse: wh } = d
const { busy, run } = useTask()
const labels = shallowRef<OrderLabels>()
const order = ref(false)
const allowed = g.verified && hasGlobalPermission('orders')
function fullOrder() {
  if (!allowed) return
  void run(async () => {
    labels.value ??= await loadOrderLabels()
    order.value = true
  })
}
const unique = (values: (string | undefined)[]) => [...new Set(values.filter(Boolean))].join('、')
const sources = (field: keyof Movement) => unique(d.history.map(h => h[field] ? String(h[field]) : undefined))
const receipts = unique(d.history.map(h => h.inboundAt && time(h.inboundAt)))
const shipped = unique(d.deliveries.map(del => time(del.shippedAt)))
const signed = unique(d.deliveries.map(del => del.acceptedAt && time(del.acceptedAt)))
const photoKeys = (kind: 'deliveryPhotos' | 'acceptancePhotos') =>
  [...new Set(d.deliveries.flatMap(a => a[kind]?.split(',').filter(Boolean) ?? []))]
const shippingPhotos = photoKeys('deliveryPhotos')
const signingPhotos = photoKeys('acceptancePhotos')
const nodes = [['入库登记', receipts], ['出库记录', shipped], ['签收记录', signed], ['当前状态', '待出货']]
const photos = d.images.length ? d.images : r.imageKey ? [r.imageKey] : []
const saleUnit = g.saleUnit === 'CASE' ? g.saleQuantity + ' 箱，' + box(r) : '单个'
const invoiceState = unique(d.invoices.map(i => i.status))
const pay = g.payMode === 'CREDIT' ? '账期支付' : g.payMode === 'CASH' ? '现金支付' : '—'
const afterStatus: Record<string,string> = {
  PENDING_REVIEW: '待审核', APPROVED: '审核通过', RETURNING: '退回中', INSPECTING: '验收中',
  COMPLETED: '已完成', REJECTED: '已拒绝', CANCELLED: '已取消',
}
const after = d.afterSales.map(a =>
  [a.number, (a.type === 'EXCHANGE' ? '换货' : '退货退款') + ' × ' + a.quantity, afterStatus[a.status] || a.status].join(' · ')).join('、')
const buyer = [
  ['买家用户', g.buyer], ['订单联系电话', g.buyerPhone], ['收货人（台账）', r.receiver],
  ['收货电话（台账）', r.phone], ['收货俱乐部（台账）', r.club], ['配送目的地', g.address], ['收货地址（台账）', g.address],
]
const origin = [
  ['入库时间', receipts], ['入库方式', unique(d.history.map(h => h.sourceType && sourceNames[h.sourceType]))],
  ['来源备货计划', sources('plan')], ['来源到货单', sources('delivery')], ['入库批次', sources('lot')],
  ['来源库存编号', sources('sourceLot')], ['来源调拨单', sources('transfer')], ['台账操作人', sources('operator')],
  ['当前状态说明', '本仓商品尚未完成出库。'], ['关联售后概要', after || '暂无精确关联售后记录'],
]
const delivery = (mode?: string) => mode === 'SELF' ? '自己配送 / 自送' : mode === 'EXPRESS' ? '快递配送' : mode || '未登记'
</script>

<template>
  <EditorDialog :title="'商品详情 · ' + r.name" eyebrow="WAREHOUSE DETAIL · 电商后台视图" size="xl" @close="emit('close')">
    <div class="archive">
      <div class="top">
        <div><span class="eyebrow">WAREHOUSE DETAIL · 商品履约档案</span>
          <h4>{{ r.name }} <b>{{ r.id }}</b></h4>
          <p>{{ wh.name }} · {{ r.category || '未分类' }} · {{ g.verified ? '关联订单 ' + r.orderNo : '台账订单号 ' + r.orderNo + '（商品关联待核验）' }}</p>
        </div>
        <span class="chip chip-brand">待出货</span>
      </div>
      <section>
        <h4>商品状态节点 <small>以本商品台账记录为准</small></h4>
        <div class="track"><b>仓库履约</b>
          <div v-for="([name, value], i) in nodes" :key="name" :class="{ current: i === 3, done: value && i !== 3 }">
            <i>{{ i === 3 ? '•' : value ? '✓' : '—' }}</i><strong>{{ name }}</strong><small>{{ value || '未登记' }}</small>
          </div>
        </div>
      </section>
      <section>
        <h4><b>01</b> 商品明细</h4>
        <div class="table-wrap">
          <table>
            <thead><tr><th v-for="title in ['商品图','商品 / 编码','规格与单位','台账数量','进货单价','售卖单价','供应商 / 仓库']" :key="title">{{ title }}</th></tr></thead>
            <tbody><tr>
              <td><template v-if="photos.length"><ProductPhoto :src="photos[0]" :name="r.name" /><small>查看大图</small></template><template v-else>暂无图片</template></td>
              <td><strong>{{ r.name }}</strong><small>{{ r.code || r.skuCode }} · {{ r.category || '未分类' }}</small></td>
              <td>{{ g.spec || '未登记独立规格' }}<small>{{ r.unit }} · {{ saleUnit }}</small></td>
              <td>{{ r.quantity }} {{ r.unit }}</td><td>{{ money(g.cost) }}</td><td>{{ money(g.price) }}</td>
              <td>{{ g.supplier || '—' }}<small>{{ wh.name }}</small></td>
            </tr></tbody>
          </table>
        </div>
        <dl class="goods">
          <div><dt>库存编号</dt><dd>{{ r.id }}</dd></div><div><dt>SKU / 商品标识</dt><dd>{{ r.skuCode }}</dd></div>
          <div><dt>计量换算</dt><dd>{{ box(r) || '未登记箱规' }}</dd></div>
          <div class="wide"><dt>商品描述</dt><dd>{{ g.description || '—' }}</dd></div>
          <div v-if="photos.length > 1" class="wide"><dt>全部商品图片</dt><dd>
            <ProductPhoto v-for="src in photos" :key="src" :src="src" :name="r.name" />
          </dd></div>
        </dl>
      </section>
      <div class="pair">
        <section>
          <h4><b>02</b> 买家与收货信息</h4>
          <p>收货资料取自当前商品的仓库台账，买家资料仅在订单关联核验通过后展示。</p>
          <dl><div v-for="[title,value] in buyer" :key="title" :class="{ wide: title === '收货地址（台账）' }"><dt>{{ title }}</dt><dd>{{ value || '—' }}</dd></div></dl>
        </section>
        <section>
          <h4><b>03</b> 金额账款与发票</h4>
          <dl>
            <div><dt>当前售价参考金额</dt><dd>{{ g.price == null ? '—' : money(g.price * r.quantity) }}</dd></div>
            <div><dt>数量口径</dt><dd>当前台账数量 × 当前售卖单价</dd></div>
            <template v-if="g.verified">
              <div><dt>已核验订单</dt><dd>{{ r.orderNo }}</dd></div><div><dt>支付方式</dt><dd>{{ pay }}</dd></div>
              <div><dt>订单支付状态</dt><dd>{{ g.paid == null ? '未登记' : g.paid ? '已支付' : '未支付' }}</dd></div>
              <div><dt>整单原金额</dt><dd>{{ money(g.goodsAmount) }}</dd></div><div><dt>整单应付金额</dt><dd>{{ money(g.payable) }}</dd></div>
              <div><dt>订单发票状态</dt><dd>{{ invoiceState || (hasGlobalPermission('invoiceDone') && hasGlobalPermission('invoicePending') ? '未申请' : '—') }}</dd></div>
            </template>
          </dl>
          <template v-if="g.verified">
            <template v-if="hasGlobalPermission('receivables')">
              <h5>关联收款记录（整单）</h5>
              <div class="table-wrap"><table>
                <thead><tr><th>账款编号</th><th>应收金额</th><th>已收金额</th><th>账款状态</th></tr></thead>
                <tbody><tr v-for="a in d.receipts" :key="a.number"><td>{{ a.number }}</td><td>{{ money(a.amount) }}</td><td>{{ money(a.received) }}</td><td>{{ a.status }}</td></tr>
                  <tr v-if="!d.receipts.length"><td colspan="4">暂无记录</td></tr></tbody>
              </table></div>
            </template>
            <template v-if="hasGlobalPermission('invoicePending') && hasGlobalPermission('invoiceDone')">
              <h5>关联发票记录（整单）</h5>
              <div class="table-wrap"><table>
                <thead><tr><th>申请编号</th><th>抬头</th><th>发票金额</th><th>状态 / 号码</th></tr></thead>
                <tbody><tr v-for="i in d.invoices" :key="i.number"><td>{{ i.number }}</td><td>{{ i.title }}</td><td>{{ money(i.amount) }}</td><td>{{ i.status }}<small>{{ i.invoiceNo }}</small></td></tr>
                  <tr v-if="!d.invoices.length"><td colspan="4">暂无记录</td></tr></tbody>
              </table></div>
            </template>
          </template>
          <p v-else>未关联可核验的销售订单，支付、收款及发票资料暂不展示。当前售价参考金额不代表订单成交或已收款金额。</p>
        </section>
      </div>
      <section>
        <h4><b>04</b> 物流与签收信息</h4>
        <div class="top"><div>{{ delivery(d.deliveries[0]?.mode) }} · {{ wh.name }}<small>配送记录来源：当前库存商品台账</small></div>
          <div>签收记录 <strong>{{ signed ? '已登记签收' : '未登记签收' }}</strong><small>{{ signed || '—' }}</small></div>
        </div>
        <dl class="goods">
          <div><dt>配送方式</dt><dd>{{ unique(d.deliveries.map(a => delivery(a.mode))) || '未登记' }}</dd></div>
          <div><dt>承运商</dt><dd>{{ unique(d.deliveries.map(a => a.carrier)) || '—' }}</dd></div>
          <div><dt>物流单号</dt><dd>{{ unique(d.deliveries.map(a => a.tracking)) || '—' }}</dd></div>
          <div><dt>出库时间</dt><dd>{{ shipped || '—' }}</dd></div><div><dt>签收时间</dt><dd>{{ signed || '—' }}</dd></div>
          <div><dt>中转仓库</dt><dd>—</dd></div><div class="wide"><dt>配送照片</dt><dd><EvidencePhotos v-if="shippingPhotos.length" :model-value="shippingPhotos" readonly /><template v-else>—</template></dd></div><div class="wide"><dt>签收照片</dt><dd><EvidencePhotos v-if="signingPhotos.length" :model-value="signingPhotos" readonly /><template v-else>—</template></dd></div>
        </dl>
        <template v-for="delivery in d.deliveries" :key="delivery.shipmentNo">
          <div v-if="delivery.shipmentNo && delivery.tracking">
            {{ delivery.tracking }}
            <TrackingButton kind="CUSTOMER" :no="delivery.shipmentNo" :carrier="delivery.carrier" :tracking-no="delivery.tracking" />
          </div>
        </template>
        <p v-if="!d.deliveries.some(a => a.state)">暂无已登记物流轨迹。</p>
        <p v-for="i in d.deliveries.filter(a => a.state)" :key="i.shipmentNo || i.tracking">{{ logisticsStates[i.state || ''] || i.state }} · {{ time(i.syncedAt) }}</p>
      </section>
      <div class="pair">
        <section>
          <h4><b>05</b> 入库与流转来源</h4>
          <dl><div v-for="([title,value],i) in origin" :key="title" :class="{ wide: i > 7 }"><dt>{{ title }}</dt><dd>{{ value || '—' }}</dd></div></dl>
        </section>
        <section>
          <h4><b>06</b> 操作记录</h4><p>本商品台账已记录 {{ d.history.length }} 条流转</p>
          <div v-for="(entry, i) in d.history" :key="i" class="log">
            <strong>{{ sourceNames[entry.type] || entry.type }}</strong> · {{ time(entry.time) }}
            <small>{{ entry.number }} · {{ entry.quantity }} {{ r.unit }}</small><small>操作人：{{ entry.operator || '—' }}</small>
          </div>
          <p v-if="!d.history.length">暂无已登记的商品操作记录。</p>
        </section>
      </div>
      <p>本页按库存编号展示商品、收货、配送及售后资料。关联订单与整单账款单独核验，查看不会改变库存或业务状态。</p>
    </div>
    <template #footer>
      <span class="muted">库存编号：{{ r.id }}</span><span class="spacer" />
      <button class="btn" @click="emit('close')">关闭</button>
      <button v-if="allowed" class="btn" :disabled="busy" @click="fullOrder">查看完整订单</button>
    </template>
  </EditorDialog>
  <OrderDetailDialog v-if="order && labels && allowed" :labels="labels" :order-no="r.orderNo" mode="view" @close="order = false" />
</template>

<style scoped>
.archive, .pair, dl, .track { display: grid; gap: 14px; }
.archive { color: var(--text-1); font-size: 12px; line-height: 1.6; grid-template-columns: minmax(0,1fr); }
.top, section { border: 1px solid var(--line); border-radius: 13px; min-width: 0; overflow: hidden; }
.top { padding: 16px 18px; display: flex; align-items: center; justify-content: space-between; gap: 18px; background: var(--surface-2); }
.archive > .top { border-color: var(--line-strong); box-shadow: inset 3px 0 var(--brand); }
section .top { margin: 14px; }
.eyebrow, h4 b { color: var(--brand-ink); }
.eyebrow { font-size: 10px; letter-spacing: .13em; font-weight: 700; }
.top h4 { margin: 5px 0 3px; font-size: 17px; }
section > h4 { display: flex; align-items: center; gap: 9px; background: var(--surface-2); margin: 0; padding: 11px 15px; font-size: 12.5px; border-bottom: 1px solid var(--line); }
section > h4 b { border-radius: 6px; padding: 2px 6px; font-size: 10px; background: var(--brand-soft); }
h5 { margin: 12px 14px 0; font-size: 12px; }
.track { padding: 12px 14px; gap: 10px; grid-template-columns: 65px repeat(4,minmax(0,1fr)); align-items: center; }
.track b { font-size: 11px; color: var(--text-3); }
.track div { display: grid; padding: 8px 9px; grid-template-columns: 24px minmax(0,1fr); align-items: center; gap: 0 9px; background: var(--surface-2); border: 1px solid var(--line); border-radius: 10px; }
.track i { grid-row: span 2; display: grid; place-items: center; width: 24px; height: 24px; background: var(--surface-3); border-radius: 50%; font-style: normal; }
.track .done { background: var(--success-soft); border-color: transparent; }
.done i { background: var(--success); color: white; }
.track .current { background: var(--brand-soft); border-color: var(--brand); }
.current i { background: var(--brand); color: white; }
.track div, dd, .log { overflow-wrap: anywhere; }
.pair { grid-template-columns: repeat(2,minmax(0,1fr)); align-items: start; }
dl { grid-template-columns: repeat(3,minmax(0,1fr)); gap: 1px; background: var(--line); margin: 0; }
dl > div { background: var(--surface); padding: 10px 13px; }
.wide { grid-column: 1/-1; }
dd { margin: 5px 0 0; font-weight: 700; font-size: 11.5px; }
dt, small, p { margin: 0; color: var(--text-3); font-size: 10px; }
section > p { padding: 12px 14px; font-size: 11px; border-bottom: 1px solid var(--line); }
small { display: block; font-weight: 400; }
.table-wrap { padding: 14px; }
table { width: 100%; text-align: left; border-collapse: collapse; }
td, th { padding: 9px; font-size: 11px; }
td { vertical-align: middle; }
th { background: var(--surface-2); color: var(--text-2); white-space: nowrap; }
.log { padding: 10px 12px; margin: 10px 14px; border-left: 2px solid var(--brand); background: var(--surface-2); }
.spacer { flex: 1; }
@media(max-width: 860px) {
  .pair { grid-template-columns: minmax(0,1fr); }
  dl, .track { grid-template-columns: repeat(2,minmax(0,1fr)); }
  .track b { grid-column: 1/-1; }
}
</style>
