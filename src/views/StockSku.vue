<script setup lang="ts">
import type { Sku } from '../api/supply'
import ProductPhoto from '../components/ProductPhoto.vue'

defineProps<{ sku?: Sku; id: string; photo?: boolean; detail?: boolean }>()
</script>

<template>
  <div class="stock-sku">
    <ProductPhoto v-if="photo" :src="sku?.imageKey" :name="sku?.productName || id" />
    <div>
      <b>{{ sku?.productName || 'SKU ' + id }}</b>
      <template v-if="sku">
        <span class="cell-sub">{{ sku.productCode }} · {{ sku.skuCode }}</span>
        <span v-if="sku.specSummary" class="cell-sub">{{ sku.specSummary }}</span>
        <span v-if="detail" class="cell-sub">
          {{ sku.categoryName || '未分类' }} · {{ sku.supplierName || '未设默认供应商' }}
          <template v-if="sku.unitName"> · 单位 {{ sku.unitName }}</template>
          · 当前售价 {{ sku.salePrice == null ? '—' : '¥' + sku.salePrice }}
        </span>
      </template>
    </div>
  </div>
</template>

<style scoped>
.stock-sku { display: flex; gap: 10px; align-items: center; overflow-wrap: anywhere; }
.stock-sku > div { min-width: 0; }
</style>
