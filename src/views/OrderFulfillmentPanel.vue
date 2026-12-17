<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { OrderDisplayStatus, OrderFulfillment } from '../api/orders'
import { statusText, type OrderLabels } from '../api/orderDisplay'
import type { FulfillmentLine, locateSource } from './urgentPlan'

const props = defineProps<{
  status: OrderDisplayStatus | null
  progress?: OrderFulfillment | null
  itemKinds: OrderLabels['itemKind']
  focus?: ReturnType<typeof locateSource>
  hidePlans?: boolean
  canOpenPlan?: (line: FulfillmentLine) => boolean
  busy?: boolean
}>()
defineEmits<{ openPlan: [line: FulfillmentLine] }>()
const panel = ref<HTMLElement>()
onMounted(() => {
  if (!props.focus || !panel.value) return
  const target = panel.value.querySelector('.source-line') ?? panel.value
  target.scrollIntoView({ block: 'center' })
})
</script>

<template>
  <section v-if="focus || (status && (progress || status === 'PENDING_OUTBOUND' || status === 'PARTIAL_OUTBOUND'))"
    ref="panel" class="fulfillment" aria-label="仓库履约进度">
    <header>
      <strong>仓库履约进度</strong>
      <span v-if="progress" class="stage">{{ progress.stageLabel?.trim() || '—' }}</span>
      <span v-else>暂无法获取备货进度</span>
      <small v-if="progress?.lines?.length">按基础件计</small>
    </header>
    <p v-if="focus?.message" class="warning">{{ focus.message }}</p>
    <ul v-if="progress?.lines?.length">
      <li v-for="line in progress.lines" :key="`${line.itemKind}:${line.lineId}:${line.taskNo}`"
        :class="{ 'source-line': line === focus?.line }">
        <div class="product">
          <span class="kind">{{ statusText(itemKinds, line.itemKind) }}</span>
          <strong>{{ line.productName || '—' }}</strong>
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
  </section>
</template>

<style scoped>
.fulfillment { padding: 12px; border-bottom: 1px dashed var(--line); overflow-wrap: anywhere; color: var(--text-2); font-size: 11.5px; }
header, .product, .task { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 9px; }
strong, dd { color: var(--text-1); }
small { margin-left: auto; color: var(--text-3); }
.stage, .kind { background: var(--brand-soft); color: var(--brand-ink); border-radius: 6px; padding: 2px 6px; }
ul { display: grid; gap: 8px; list-style: none; margin: 8px 0 0; padding: 0; max-height: 330px; overflow: auto; }
li { min-width: 0; padding: 9px 10px; border: 1px solid var(--line); border-radius: 9px; background: var(--surface-2); }
/* 履约行定位时给上方成交明细留出空间，短订单可以同时核对两处高亮。 */
.source-line { background: var(--warn-soft); border-color: var(--warn); scroll-margin-block-start: min(40vh, 360px); }
.link-btn { font-weight: 700; }
.task { margin: 5px 0 8px; font-size: 10.5px; }
dl { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 5px; margin: 0; }
dd { font-weight: 650; margin: 2px 0 0; font-variant-numeric: tabular-nums; }
.warning, .warning dd { color: var(--warn); }
</style>
