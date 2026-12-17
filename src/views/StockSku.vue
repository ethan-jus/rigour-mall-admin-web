<script setup lang="ts">
import { currentPrice, type StockActivity } from '../api/inventory'
import type { Sku } from '../api/supply'
import ProductPhoto from '../components/ProductPhoto.vue'

defineProps<{
  sku?: Sku
  id: string
  photo?: boolean
  detail?: boolean
  snapshot?: StockActivity['taskLine']
}>()
</script>

<template>
  <div class="stock-sku">
    <ProductPhoto v-if="photo" :src="sku?.imageKey" :name="sku?.productName || id" />
    <div>
      <b>{{ snapshot?.productName || sku?.productName || 'SKU ' + id }}</b>
      <span v-if="snapshot" class="cell-sub">接单规格 {{ snapshot.skuCode }}</span>
      <template v-if="sku">
        <span v-if="!snapshot" class="cell-sub">{{ sku.productCode }} · {{ sku.skuCode }}</span>
        <span v-else-if="detail || sku.productName !== snapshot.productName || sku.skuCode !== snapshot.skuCode" class="cell-sub">
          当前商品 {{ sku.productName }} · {{ sku.productCode }} · {{ sku.skuCode }}
        </span>
        <span v-if="sku.specSummary" class="cell-sub">{{ sku.specSummary }}</span>
        <span v-if="detail" class="cell-sub">
          {{ sku.categoryName || '未分类' }} · {{ sku.supplierName || sku.supplierCode || '未设默认供应商' }}
          <template v-if="sku.unitName"> · 单位 {{ sku.unitLabel || sku.unitName }}</template>
          · 当前售价 {{ currentPrice(sku) }}
        </span>
      </template>
    </div>
  </div>
</template>

<style scoped>
.stock-sku { display: flex; gap: 10px; align-items: center; overflow-wrap: anywhere; }
.stock-sku > div { min-width: 0; }
</style>
