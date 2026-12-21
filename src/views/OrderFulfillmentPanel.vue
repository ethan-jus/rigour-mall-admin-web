<script setup lang="ts">
import { computed } from 'vue'
import SupplyPages from '../components/SupplyPages.vue'
import type { OrderDisplayStatus, OrderFulfillment } from '../api/orders'
import { statusText, type OrderLabels } from '../api/orderDisplay'
import type { FulfillmentLine, locateSource } from './urgentPlan'

const props = defineProps<{
  collapsible?: boolean
  status: OrderDisplayStatus | null
  progress?: OrderFulfillment | null
  itemKinds: OrderLabels['itemKind']
  focus?: ReturnType<typeof locateSource>
  hidePlans?: boolean
  supply?: boolean
  canOpenPlan?: (line: FulfillmentLine) => boolean
  busy?: boolean
}>()
// 已配送时先看物流。备货、仓库查单和加急来源定位仍直接展示逐行数据。
const fold = computed(() => props.collapsible && !props.focus && !props.supply && !!props.progress?.lines?.length)
defineEmits<{ openPlan: [line: FulfillmentLine] }>()
</script>

<template>
  <component :is="fold ? 'details' : 'section'" v-if="focus || (status && (progress || status === 'PENDING_OUTBOUND' || status === 'PARTIAL_OUTBOUND'))"
    class="fulfillment" aria-label="仓库履约进度">
    <component :is="fold ? 'summary' : 'header'">
      <strong>仓库履约进度</strong>
      <span v-if="progress" class="stage">{{ progress.stageLabel?.trim() || '—' }}</span>
      <span v-else>暂无法获取备货进度</span>
      <small v-if="progress?.lines?.length">按基础件计</small>
    </component>
    <p v-if="focus?.message" class="warning">{{ focus.message }}</p>
    <SupplyPages v-if="progress?.lines?.length" :disabled="!supply"
      :focus-index="progress.lines.findIndex(line => line === focus?.line)"
      :rows="progress.lines" v-slot="{ part, offset }">
      <ul>
        <li v-for="(line, index) in part" :key="`${line.itemKind}:${line.lineId}:${line.taskNo}`"
          :class="{ 'source-line': line === focus?.line }">
          <div class="product">
            <span class="kind">{{ statusText(itemKinds, line.itemKind) }}</span>
            <strong><template v-if="supply">{{ offset + index + 1 }}. </template>{{ line.productName || '—' }}</strong>
            <span>{{ line.skuCode }}</span>
            <span v-if="line === focus?.line" class="chip chip-warn">本次加急商品</span>
          </div>
          <div class="task">
            <span>发货仓　{{ line.warehouseName?.trim() || line.warehouseCode || '-' }}</span>
            <span>履约单号　{{ line.taskNo || '—' }}</span>
            <span v-if="!hidePlans && line.urgentPlanNo" class="warning">加急备货单号
              <button v-if="canOpenPlan?.(line)" class="link-btn" type="button" :disabled="busy" @click="$emit('openPlan', line)">
                {{ line.urgentPlanNo }} ↗
              </button>
              <template v-else>{{ line.urgentPlanNo }}</template>
            </span>
          </div>
          <dl>
            <div><dt>应发</dt><dd>{{ line.quantity ?? '—' }}</dd></div>
            <div><dt>已预占</dt><dd>{{ line.reservedQty ?? '—' }}</dd></div>
            <div :class="{ warning: line.shortageQty > 0 }"><dt>缺货</dt><dd>{{ line.shortageQty ?? '—' }}</dd></div>
            <div><dt>客户已发</dt><dd>{{ line.shippedQty ?? '—' }}</dd></div>
          </dl>
        </li>
      </ul>
    </SupplyPages>
  </component>
</template>

<style scoped>
.fulfillment { padding: 12px; border-bottom: 1px dashed var(--line); overflow-wrap: anywhere; color: var(--text-2); font-size: 11.5px; }
details.fulfillment { border-top: 1px dashed var(--line); border-bottom: none; padding: 0; }
summary { cursor: pointer; padding: 10px 12px; }
summary::before { content: '›'; font-size: 15px; color: var(--brand-ink); }
details[open] summary::before { transform: rotate(90deg); }
details ul { margin: 0 10px 10px; }
summary, header, .product, .task { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 9px; }
strong, dd { color: var(--text-1); }
small { margin-left: auto; color: var(--text-3); }
.stage, .kind { background: var(--brand-soft); color: var(--brand-ink); border-radius: 6px; padding: 2px 6px; }
ul { display: grid; gap: 8px; list-style: none; margin: 8px 0 0; padding: 0; max-height: 330px; overflow: auto; }
li { min-width: 0; padding: 9px 10px; border: 1px solid var(--line); border-radius: 9px; background: var(--surface-2); }
.source-line { background: var(--warn-soft); border-color: var(--warn); }
.link-btn { font-weight: 700; }
.task { margin: 5px 0 8px; font-size: 10.5px; }
dl { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 5px; margin: 0; }
dd { font-weight: 650; margin: 2px 0 0; font-variant-numeric: tabular-nums; }
.warning, .warning dd { color: var(--warn); }
</style>
