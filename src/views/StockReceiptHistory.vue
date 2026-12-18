<script setup lang="ts">
import SupplyPages from '../components/SupplyPages.vue'
import { timestamp, type BatchDetails } from './stockPlan'

defineProps<{ history: BatchDetails['history'] }>()
</script>

<template>
  <details v-if="history.length" class="history">
    <summary>验收历史（{{ history.length }} 次）</summary>
    <SupplyPages :rows="history" v-slot="{ part: records, offset: start }">
      <article v-for="(receipt, index) in records" :key="receipt.id">
        <b>{{ start + index + 1 }}. {{ receipt.receiptNo }}</b> · 验收人 {{ receipt.inspectorName || receipt.inspectorId }} · {{ timestamp(receipt.inspectedAt) }}
        <div v-if="receipt.remark">验收备注 · {{ receipt.remark }}</div>
        <SupplyPages :rows="receipt.items" v-slot="{ part, offset }">
          <div v-for="(line, i) in part" :key="line.deliveryItemId">
            {{ offset + i + 1 }}. {{ line.item?.productName }} {{ line.item?.skuCode }} · 本次合格 {{ line.qualifiedQty }} 件 · 本次拒收 {{ line.rejectedQty }} 件
          </div>
        </SupplyPages>
      </article>
    </SupplyPages>
  </details>
  <small v-else class="history muted">暂无本批验收记录</small>
</template>

<style scoped>
.history { display: block; padding: 10px 16px; border-top: 1px solid var(--line); font-size: 12px; line-height: 1.8; }
summary { color: var(--brand-ink); cursor: pointer; }
article { color: var(--text-2); margin: 8px 0; padding: 10px; background: var(--surface-2); border-radius: 8px; }
</style>
