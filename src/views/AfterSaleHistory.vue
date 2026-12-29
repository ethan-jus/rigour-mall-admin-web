<script setup lang="ts">
import { computed } from 'vue'
import { orderQuantity, saleSource } from '../api/orderDisplay'
import type { OrderDetail } from '../api/orders'
import TrackingButton from '../components/TrackingButton.vue'
import { actionLabels, delivery, qualities, type Action, type Detail } from '../api/afterSale'
import { stockTime } from '../api/inventory'
import AfterSaleImages from './AfterSaleImages.vue'

const props = defineProps<{
  warehouseId?: string
  orderItems?: OrderDetail['items']
  detail: Detail
  renew?: (url: string) => Promise<string>
  lineLabels: Map<string, string>
}>()
const sources = computed(() => new Map(props.detail.items.map(({ itemId, goods }) =>
  [itemId, saleSource(props.orderItems, goods?.itemKind, goods?.sourceId)])))
function eventQuantity(itemId: string | undefined, qty: number) {
  if (!props.orderItems) return qty + ' 件'
  return orderQuantity(itemId ? sources.value.get(itemId) : undefined, qty)
}
const photoLabels: Partial<Record<Action, string>> = {
  RETURN_SHIP: '退回凭证', WAREHOUSE_CHECK: '核收凭证', EXCHANGE_SHIP: '新商品照片',
}
const pastLabels: Partial<Record<Action, string>> = {
  RETURN_SHIP: '已登记退回', WAREHOUSE_CHECK: '仓库核收', RESERVE: '已重新预占',
  EXCHANGE_SHIP: '换货已补发', EXCHANGE_RECEIPT: '换货已签收', SETTLE: '已提交清算', CLOSE: '销售已结案',
}
function progress(entry: Detail['history'][number]) {
  const exchange = entry.stage === 'EXCHANGE_SHIP'
  return props.detail.history.filter(row => row === entry || row.stage === 'CLOSE' ||
    (exchange ? row.stage === 'EXCHANGE_RECEIPT' && row.itemId === entry.itemId : row.stage === 'WAREHOUSE_CHECK'))
    .map(row => ({ label: pastLabels[row.stage] || actionLabels[row.stage], time: row.time }))
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time))
}
</script>

<template>
  <section>
    <h3>办理记录</h3>
    <ol v-if="detail.history.length">
      <li v-for="(entry, index) in detail.history" :key="index">
        <header>
          <strong v-if="entry.stage === 'REVIEW'">{{ detail.status === 'REJECTED' ? '审核驳回' : '审核通过' }}</strong>
          <strong v-else>{{ pastLabels[entry.stage] || actionLabels[entry.stage] || entry.stage }}</strong>
          <time>{{ stockTime(entry.time) }}</time>
        </header>
        <p>
          {{ entry.operator }}
          <template v-if="entry.itemId && lineLabels.has(entry.itemId)"> · {{ lineLabels.get(entry.itemId) }}</template>
        </p>
        <p v-if="entry.quantity != null || entry.quality">
          {{ entry.quality && qualities[entry.quality] }}
          <template v-if="entry.quantity != null">{{ eventQuantity(entry.itemId, entry.quantity) }}</template>
        </p>
        <p v-if="entry.mode">{{ [delivery[entry.mode], entry.carrier, entry.trackingNo].filter(Boolean).join(' · ') }}</p>
        <TrackingButton v-if="entry.trackingNo && (entry.stage === 'RETURN_SHIP' || entry.stage === 'EXCHANGE_SHIP')"
          :progress="progress(entry)" :kind="entry.stage" :no="detail.afterSaleNo" :item-id="entry.itemId" :order-no="detail.orderNo"
          :warehouse-id="warehouseId" :carrier="entry.carrier" :tracking-no="entry.trackingNo" />
        <p v-if="entry.remark && entry.stage !== 'APPLY'" class="note">{{ entry.remark }}</p>
        <template v-if="entry.stage !== 'APPLY' && entry.photos?.length">
          <p>{{ photoLabels[entry.stage] || '办理凭证' }}</p>
          <AfterSaleImages :title="photoLabels[entry.stage] || '办理凭证'" :urls="entry.photos" :renew="renew" />
        </template>
      </li>
    </ol>
    <p v-else>暂无可查看的办理记录</p>
  </section>
</template>

<style scoped>
h3 { font-size: 14px; margin: 0 0 14px; }
ol { padding: 0 0 0 5px; margin: 0; list-style: none; }
li { position: relative; padding: 0 0 16px 16px; border-left: 1px solid var(--line-strong); }
li::before { position: absolute; content: ''; top: 5px; left: -4.5px; width: 8px; height: 8px;
  border-radius: 50%; background: var(--line-strong); box-shadow: 0 0 0 3px var(--surface); }
li:last-child { border-color: transparent; padding-bottom: 0; }
li:last-child::before { background: var(--brand); box-shadow: 0 0 0 3px var(--brand-soft); }
header { display: flex; align-items: baseline; justify-content: space-between; gap: 5px; flex-wrap: wrap; font-size: 13px; }
time { color: var(--text-3); font-size: 11px; }
p { margin: 4px 0; color: var(--text-2); line-height: 1.55; }
.note { margin: 6px 0; padding: 8px 10px; border-radius: 7px; background: var(--surface-2); white-space: pre-wrap; }
</style>
