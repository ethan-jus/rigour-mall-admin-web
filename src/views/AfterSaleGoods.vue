<script setup lang="ts">
import { computed } from 'vue'
import { orderQuantity, saleSource } from '../api/orderDisplay'
import { saleStage, saleStatuses, type Goods, type SaleLine } from '../api/afterSale'
import { stockTime } from '../api/inventory'
import type { OrderDetail } from '../api/orders'
import type { Sku } from '../api/supply'
import ProductPhoto from '../components/ProductPhoto.vue'
import AfterSaleImages from './AfterSaleImages.vue'

const props = defineProps<{
  goods?: Goods
  row?: SaleLine
  label?: string
  progress?: string[]
  status?: string
  orderItems?: OrderDetail['items']
  skus?: Sku[]
}>()

const source = computed(() => saleSource(props.orderItems, props.goods?.itemKind, props.goods?.sourceId))
const imageUrl = computed(() => source.value?.image?.url)
const count = (qty: number) => props.orderItems ? orderQuantity(source.value, qty) : qty + ' 件'
const imageKey = computed(() => props.skus?.find(sku => sku.skuCode === props.goods?.skuCode)?.imageKey)
const stage = computed(() => saleStage({ status: props.status ?? '', progress: props.row?.progress ?? '' }))
</script>

<template>
  <article class="sale-goods">
    <header>
      <AfterSaleImages v-if="imageUrl" title="商品图片" :urls="[imageUrl]" />
      <ProductPhoto v-else-if="imageKey" :src="imageKey" :name="goods?.productName || '商品'" />
      <span v-else class="missing">
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" aria-hidden="true">
          <path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5V13" />
        </svg>
        暂无商品图
      </span>
      <div>
        <strong><template v-if="label">{{ label }} · </template>{{ goods?.productName || row?.skuCode || '商品待核实' }}</strong>
        <span v-if="goods?.itemKind" class="chip" :class="goods.itemKind === 'GIFT' ? 'chip-warn' : 'chip-brand'">
          {{ goods.itemKind === 'GIFT' ? '赠品' : '实购' }}
        </span>
        <p v-if="goods">{{ [goods.spec, goods.skuCode].filter(Boolean).join(' · ') }}</p>
        <p v-if="goods">{{ goods.warehouseName }}</p>
        <p v-else>原签收关联待核实，仅供查看</p>
      </div>
    </header>
    <div v-if="row" class="stage">
      <span>办理进度</span>
      <b :class="{ alert: ['WAIT_STOCK', 'DIFFERENCE', 'UNKNOWN'].includes(stage) }">
        {{ saleStatuses[stage] || '进度待核实' }}
      </b>
    </div>
    <div v-if="progress?.length" class="milestones">
      <span v-for="name in progress" :key="name" class="chip" :class="name.endsWith('待核实') ? 'chip-warn' : 'chip-success'">
        {{ name }}
      </span>
    </div>
    <dl v-if="row" class="counts">
      <div><dt>申请</dt><dd>{{ count(row.applied) }}</dd></div>
      <div><dt>核准</dt><dd>{{ status === 'PENDING_REVIEW' ? '待审核' : count(row.approved) }}</dd></div>
      <div><dt>累计实收</dt><dd>{{ count(row.received) }}</dd></div>
    </dl>
    <dl v-else-if="goods" class="counts">
      <div><dt>实签</dt><dd>{{ count(goods.signedQty) }}</dd></div>
      <div><dt>已占用</dt><dd>{{ count(goods.signedQty - goods.available) }}</dd></div>
      <div><dt>可申请</dt><dd>{{ count(goods.available) }}</dd></div>
    </dl>
    <p v-if="row && stage === 'DIFFERENCE'" class="alert">
      <template v-if="row.approved > row.received">未收 {{ count(row.approved - row.received) }}，</template>请核对差异记录
    </p>
    <dl v-if="goods" class="receipt">
      <div><dt>配送单号</dt><dd>{{ goods.shipmentNo }}</dd></div>
      <div><dt>签收回执</dt><dd>{{ goods.acceptanceNo }}</dd></div>
      <div><dt>签收时间</dt><dd>{{ stockTime(goods.acceptedAt) }}</dd></div>
      <div v-if="row"><dt>实签数量</dt><dd>{{ count(goods.signedQty) }} · 剩余可申请 {{ count(goods.available) }}</dd></div>
    </dl>
  </article>
</template>

<style scoped>
.sale-goods { border: 1px solid var(--line); border-radius: 13px; overflow: hidden; }
header { display: flex; align-items: center; gap: 13px; padding: 14px; background: var(--surface-2); }
header > div:first-child, .missing, header :deep(.product-thumb) { flex: none; width: 62px; height: 62px; }
.missing { display: grid; place-content: center; justify-items: center; gap: 4px; border: 1px solid var(--line);
  background: var(--surface); color: var(--text-3); font-size: 10px; border-radius: 9px; }
strong { font-size: 14px; margin-right: 7px; }
p { margin: 3px 0 0; line-height: 1.5; color: var(--text-2); }
.stage { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px; padding: 10px 14px 0; color: var(--text-3); }
.stage b, .counts > div:last-child dd { color: var(--brand-ink); }
.milestones { display: flex; flex-wrap: wrap; gap: 5px; padding: 7px 14px 0; }
.stage b.alert, .alert { color: var(--danger); }
p.alert { margin: 0 12px 10px; }
dl, dd { margin: 0; }
dt { color: var(--text-3); }
.counts { display: grid; grid-template-columns: repeat(3, 1fr); text-align: center; padding: 13px 0; }
.counts > div + div { border-left: 1px solid var(--line); }
.counts dd { margin-top: 4px; font-size: 14px; font-weight: 700; }
.receipt { margin: 0 14px; border-top: 1px solid var(--line); padding: 10px 0; line-height: 1.9; }
.receipt > div { display: grid; grid-template-columns: 68px 1fr; gap: 5px; }
</style>
