<script setup lang="ts">
import { computed } from 'vue'
import type { FulfillmentTask } from '../api/inventory'
import CopyNumber from '../components/CopyNumber.vue'
import EvidencePhotos from '../components/EvidencePhotos.vue'
import SupplyPages from '../components/SupplyPages.vue'
import TrackingButton from '../components/TrackingButton.vue'
import { acceptanceTotals } from './receiptRecord'
import { timestamp } from './stockPlan'

const { task, mayViewProof } = defineProps<{ task: FulfillmentTask; mayViewProof: boolean }>()
const totals = computed(() => acceptanceTotals(task.lines))
</script>

<template>
  <section class="receipt" aria-label="本批签收明细">
    <div class="result" :class="{ attention: totals.rejected !== 0 }">
      <div>
        <h3>{{ totals.label }}</h3>
        <span :title="task.acceptedAt || undefined">签收时间（北京时间）　{{ timestamp(task.acceptedAt) }}</span>
      </div>
      <div class="quantities">
        <span>实发（件）<b>{{ task.lines.length ? totals.shipped : '—' }}</b></span>
        <span>实签（件）<b>{{ totals.accepted ?? '—' }}</b></span>
        <span>拒收（件）<b>{{ totals.rejected ?? '—' }}</b></span>
      </div>
    </div>
    <SupplyPages :rows="task.lines" :disabled="task.lines.length <= 10" v-slot="{ part }">
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>商品 / SKU</th><th>类型</th><th>实发</th><th>实签</th><th>拒收</th></tr></thead>
          <tbody>
            <tr v-for="line in part" :key="line.itemKind + ':' + line.lineId" :class="{ refused: (line.rejectedQty ?? 0) > 0 }">
              <td>{{ line.productName }}<span class="cell-sub">{{ line.skuCode }}</span></td>
              <td>{{ line.itemKind === 'GIFT' ? '赠品' : '实购' }}</td>
              <td>{{ line.shippedQty }}</td>
              <td>{{ line.acceptedQty ?? '—' }}</td>
              <td><b>{{ line.rejectedQty ?? '—' }}</b></td>
            </tr>
          </tbody>
        </table>
      </div>
    </SupplyPages>
    <div class="columns">
      <div>
        <h3>配送信息</h3>
        <div>配送批次　<CopyNumber :value="task.shipmentNo" /></div>
        <div>{{ task.carrierName || '运单号' }}　<CopyNumber :value="task.trackingNo" />
          <TrackingButton v-if="task.shipmentNo && task.trackingNo" kind="CUSTOMER"
            :no="task.shipmentNo" :carrier="task.carrierName" :tracking-no="task.trackingNo" />
        </div>
        <span :title="task.shippedAt || undefined">出库时间　{{ timestamp(task.shippedAt) }}</span>
      </div>
      <div>
        <h3>签收登记</h3>
        <div>登记单号　<CopyNumber :value="task.acceptanceNo" /></div>
        <template v-if="mayViewProof">
          <EvidencePhotos v-if="task.proofKeys?.length" :model-value="task.proofKeys" readonly inline-preview />
          <span v-else>暂无签收凭证</span>
        </template>
      </div>
    </div>
    <p v-if="task.blockedReason" class="inline-note">{{ task.blockedReason }}</p>
    <details>
      <summary>查看出库明细 · {{ task.taskNo }}</summary>
      <SupplyPages :rows="task.lines" :disabled="task.lines.length <= 10" v-slot="{ part }">
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>商品 / SKU</th><th>订单行</th><th>需求</th><th>预占</th><th>缺货</th><th>加急备货单号</th></tr></thead>
            <tbody>
              <tr v-for="line in part" :key="line.itemKind + ':' + line.lineId">
                <td>{{ line.productName }}<span class="cell-sub">{{ line.skuCode }}</span></td>
                <td>{{ line.itemKind === 'GIFT' ? '赠品' : '实购' }} · {{ line.lineId }}</td>
                <td>{{ line.quantity }}</td><td>{{ line.reservedQty }}</td><td>{{ line.shortageQty }}</td>
                <td>{{ line.urgentPlanNo || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </SupplyPages>
    </details>
  </section>
</template>

<style scoped>
.receipt { display: grid; gap: 15px; color: var(--text-2); font-size: 12px; }
.receipt > *, .columns > * { min-width: 0; }
h3 { margin: 0; color: var(--text-1); font-size: 14px; }
.result, .quantities { display: flex; align-items: center; flex-wrap: wrap; gap: 14px 24px; }
.result { justify-content: space-between; padding: 15px 18px; background: var(--success-soft); border-radius: 12px; }
.result h3 { color: var(--success); font-size: 17px; margin-bottom: 6px; }
.result.attention, .data-table .refused td { background: var(--warn-soft); }
.attention h3, .refused b, .attention .quantities span:last-child b { color: var(--warn); }
.quantities { text-align: center; }
.quantities b { display: block; font-size: 21px; color: var(--text-1); margin-top: 4px; }
.columns { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(300px, 100%), 1fr)); gap: 14px; }
.columns > div { display: grid; align-content: start; gap: 10px; padding: 15px; border: 1px solid var(--line); border-radius: 12px; }
.data-table { min-width: 0; }
.data-table td { white-space: normal; overflow-wrap: anywhere; }
summary { cursor: pointer; color: var(--brand-ink); margin-bottom: 8px; }
</style>
