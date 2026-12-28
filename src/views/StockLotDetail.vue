<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { getLotSource, ledgerLabel, sourceNames, stockTime, type Inventory, type Lot, type LotSource, type Transfer } from '../api/inventory'
import type { Warehouse } from '../api/warehouses'
import { can } from '../router'
import { sourcePlanViews } from './stockPlan'
import StockSourcePlan from './StockSourcePlan.vue'
import SupplyPages from '../components/SupplyPages.vue'
import CopyNumber from '../components/CopyNumber.vue'
import { useTask } from '../task'
import EditorDialog from '../components/EditorDialog.vue'
import EvidencePhotos from '../components/EvidencePhotos.vue'
import StockLogistics from './StockLogistics.vue'
import StockSku from './StockSku.vue'

const props = defineProps<{ warehouse: Warehouse; lot: Lot; data: Inventory; movable: boolean }>()
defineEmits<{ close: []; transfer: [transfer: Transfer]; action: [adjust: boolean] }>()
const { warehouse, lot, data } = props
const sku = data.skus.find((item) => item.id === lot.skuId)
const history = data.ledger.filter((entry) => entry.lotId === lot.id)
const outgoing = data.transfers.filter((t) => t.fromWarehouseId === warehouse.id && t.items.some((item) => item.lotId === lot.id))
const source = shallowRef<LotSource>()
const incoming = computed(() => data.transfers.find((t) => t.transferNo === source.value?.transferNo))
const receipt = computed(() => incoming.value?.receipts.find((r) => r.receiptNo === source.value?.receiptNo))
const { busy, error, run } = useTask()
const logistics = ref(false)
const planOpen = ref(false)
const load = () => run(async () => { source.value = await getLotSource(warehouse.id, lot.id) })
onMounted(load)
</script>
<template>
  <EditorDialog v-if="!logistics && !planOpen" class="lot-detail supply-dialog" title="库存商品详情" :eyebrow="'STOCK DETAIL · ' + lot.id" @close="$emit('close')">
    <div class="form-stack">
      <div class="button-row">
        <StockSku :id="lot.skuId" :sku="sku" photo detail />
        <span class="chip" :class="lot.remainingQty ? 'chip-success' : 'chip-muted'">{{ lot.remainingQty ? '在库' : '暂无可用' }}</span>
      </div>
      <h3>商品与数量</h3>
      <dl class="facts">
        <dt>库存批次</dt><dd><CopyNumber :value="lot.id" /></dd>
        <dt>当前仓库</dt><dd>{{ warehouse.name }}</dd>
        <dt>原始登记</dt><dd>{{ lot.inputQty }} {{ lot.inputUnit === 'BOX' ? '箱' : '件' }} · 每箱 {{ lot.packQty }} 件</dd>
        <dt>批次可用</dt><dd><b>{{ lot.remainingQty }} 件</b> / 原入库 {{ lot.originalQty }} 件</dd>
        <dt>入库时间</dt><dd>{{ stockTime(lot.receivedAt) }}</dd>
        <dt>入库来源</dt><dd>{{ sourceNames[lot.sourceType] || lot.sourceType }} · <CopyNumber :value="lot.sourceNo" /></dd>
      </dl>
      <h3>来源单据及收货信息</h3>
      <p v-if="busy" role="status" class="muted">正在加载来源单据…</p>
      <button v-if="error" class="btn btn-sm" @click="load">重试</button>
      <dl v-if="source" class="facts">
        <template v-if="source.planNo">
          <dt>备货计划</dt>
          <dd>
            <CopyNumber :value="source.planNo" />
            <button v-if="sourcePlanViews(can).length" class="op-btn" @click="planOpen = true">查看来源计划</button>
          </dd>
        </template>
        <template v-if="source.deliveryNo"><dt>发货单</dt><dd><CopyNumber :value="source.deliveryNo" /></dd></template>
        <template v-if="source.receiptNo"><dt>验收单</dt><dd><CopyNumber :value="source.receiptNo" /></dd></template>
        <template v-if="source.transferNo">
          <dt>调拨单</dt><dd><CopyNumber :value="source.transferNo" />
            <button v-if="incoming" class="op-btn" @click="$emit('transfer', incoming)">查看调拨详情</button>
          </dd>
        </template>
        <template v-if="source.sourceLotId"><dt>来源批次</dt><dd>{{ source.sourceLotId }}</dd></template>
        <template v-if="source.fromName"><dt>调出仓库</dt><dd>{{ source.fromName }}</dd></template>
        <template v-if="source.toName"><dt>收货仓库</dt><dd>{{ source.toName }}</dd></template>
        <template v-if="source.address"><dt>收货地址</dt><dd>{{ source.address }}</dd></template>
        <template v-if="source.trackingNo">
          <dt>物流信息</dt><dd>{{ source.carrierName }} · <CopyNumber :value="source.trackingNo" />
            <button class="op-btn" @click="logistics = true">物流详情</button>
          </dd>
        </template>
        <dt>经办人</dt><dd>{{ source.operatorName || '—' }}</dd>
        <template v-if="source.reason"><dt>入库说明</dt><dd>{{ source.reason }}</dd></template>
        <template v-if="source.photoKeys?.length"><dt>发货凭证</dt><dd><EvidencePhotos :model-value="source.photoKeys" readonly /></dd></template>
        <template v-if="receipt?.photoKeys?.length"><dt>签收凭证</dt><dd><EvidencePhotos :model-value="receipt.photoKeys" readonly /></dd></template>
      </dl>
      <template v-if="outgoing.length">
        <h3>关联转出</h3>
        <SupplyPages :rows="outgoing" v-slot="{ part, offset }">
          <div class="button-row">
            <button v-for="(t, i) in part" :key="t.id" class="btn btn-sm" @click="$emit('transfer', t)">{{ offset + i + 1 }}. {{ t.transferNo }} → {{ t.toName }}</button>
          </div>
        </SupplyPages>
      </template>
      <h3>操作记录</h3>
      <SupplyPages :rows="history" v-slot="{ part, offset }">
        <div>
          <div v-for="(entry, i) in part" :key="offset + i" class="timeline-item done">
            <span class="timeline-dot"></span>
            <div class="timeline-copy">
              <strong>{{ offset + i + 1 }}. {{ ledgerLabel(entry) }} · 可用变动 {{ entry.deltaAvailable }} 件
                <template v-if="entry.deltaReserved"> · 预占变动 {{ entry.deltaReserved }} 件</template>
              </strong>
              <small>{{ stockTime(entry.occurredAt) }} · <CopyNumber :value="entry.bizNo" /> · {{ entry.operatorName || '—' }}</small>
              <small v-if="entry.reason">{{ entry.reason }}</small>
            </div>
          </div>
          <span v-if="!history.length" class="muted">暂无关联记录</span>
        </div>
      </SupplyPages>
      <div class="form-actions">
        <button class="btn" @click="$emit('close')">关闭</button>
        <button v-if="warehouse.actions.includes('warehouseDetail.adjust')" class="btn btn-soft" @click="$emit('action', true)">库存更正</button>
        <button v-if="movable && warehouse.actions.includes('warehouseDetail.transfer')" class="btn btn-primary" @click="$emit('action', false)">调拨出库</button>
      </div>
    </div>
  </EditorDialog>
  <StockSourcePlan v-if="planOpen && source?.planNo" :warehouse-id="warehouse.id"
    :plan-no="source.planNo" @close="planOpen = false" />
  <StockLogistics v-if="logistics && source" :purchase="!source.transferNo && !!source.deliveryNo" :no="source.transferNo || source.deliveryNo || lot.sourceNo" :from-name="source.fromName"
    :to-name="source.toName" :address="source.address" :carrier-name="source.carrierName" :tracking-no="source.trackingNo"
    :dispatched-at="source.dispatchedAt" :shipped-on="source.shippedOn"
    :receipts="[{ receiptNo: source.receiptNo, receivedAt: lot.receivedAt }]" @close="logistics = false" />
</template>
<style scoped>
.lot-detail { width: min(740px, 100% - 24px); }
h3 { font-size: 14px; margin: 4px 0 0; }
.facts { gap: 6px; margin: 0; }
.form-stack { grid-template-columns: minmax(0, 1fr); }
.timeline-copy { overflow-wrap: anywhere; }
.timeline-dot { flex-shrink: 0; }
@media (min-width: 740px) { .facts { grid-template-columns: 82px minmax(0, 1fr) 82px minmax(0, 1fr); } }
</style>
