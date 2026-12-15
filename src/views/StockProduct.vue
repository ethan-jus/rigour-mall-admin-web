<script setup lang="ts">
import type { Sku } from '../api/supply'
import ProductPhoto from '../components/ProductPhoto.vue'

defineProps<{ item: Pick<Sku, 'productName' | 'skuCode' | 'specSummary' | 'imageKey' | 'productCode'> }>()
</script>

<template>
  <div class="stock-product">
    <ProductPhoto :src="item.imageKey" :name="item.productName" />
    <div>
      <b>{{ item.productName }}</b>
      <span class="cell-sub">{{ item.productCode }}</span>
      <span class="cell-sub">{{ item.skuCode }} {{ item.specSummary }}</span>
    </div>
  </div>
</template>

<style scoped>
.stock-product { display: flex; align-items: center; gap: 10px; min-width: 148px; overflow-wrap: anywhere; }
</style>
