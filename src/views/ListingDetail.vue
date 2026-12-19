<script setup lang="ts">
import { computed } from 'vue'
import { listingCasePackQty, type Listing } from '../api/listings'
import { listingProductStatus } from '../api/listingExport'
import { productUnitLabel, type ListingLabels } from '../api/listingDisplay'
import ListingImagePreview from '../components/ListingImagePreview.vue'

const props = defineProps<{ listing: Listing; labels: ListingLabels }>()
const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', maximumFractionDigits: 4 })

const facts = computed(() => {
  const row = props.listing
  return [
    ['商品名称', row.productName],
    ['商品编码', row.productCode],
    ['在售编号', row.saleProductNo],
    ['SKU 编码', row.skuCode],
    ['规格', row.spec || '—'],
    ['单位方式', props.labels.unit[row.saleUnitMode] ?? '—'],
    ['品类', row.categoryName],
    ['基础单位售价', currency.format(row.baseSalePrice)],
    ['供应商', row.supplierName || '—'],
    ['基础单位', productUnitLabel(props.labels.productUnit, row.baseUnit) || '—'],
    ['整箱数量', listingCasePackQty(row) ?? '—'],
    ['状态', props.labels.status[listingProductStatus(row)] ?? '—'],
    ['效果图', `${row.images.length}张`],
    ['商品描述', row.description || '—'],
  ]
})
</script>

<template>
  <dl class="listing-detail-grid">
    <div v-for="[label, value] in facts" :key="label">
      <dt>{{ label }}</dt>
      <dd>{{ value }}</dd>
    </div>
  </dl>
  <h3 class="listing-gallery-heading">效果图（点击预览）</h3>
  <ul v-if="listing.images.length" class="listing-gallery" aria-label="商品效果图">
    <li v-for="(image, index) in listing.images" :key="image.file_key">
      <ListingImagePreview
        :image="image" :alt="listing.productName"
        :caption="index === 0 ? '主图' : '效果图' + (index + 1)"
      />
    </li>
  </ul>
  <p v-else class="listing-gallery-empty">暂无效果图</p>
</template>

<style scoped>
.listing-detail-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px;
  margin: 0 0 24px;
}
.listing-detail-grid dt { margin-bottom: 6px; color: var(--text-3); font-size: 13px; }
.listing-detail-grid dd { margin: 0; font-size: 14px; font-weight: 700; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
.listing-gallery-heading { margin: 0 0 20px; font-size: 16px; }
.listing-gallery { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin: 0; padding: 0; list-style: none; }
.listing-gallery-empty { margin: 0; color: var(--text-3); }
@media (max-width: 650px) {
  .listing-detail-grid { grid-template-columns: 1fr; }
  .listing-gallery { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
