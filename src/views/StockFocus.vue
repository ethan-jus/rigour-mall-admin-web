<script setup lang="ts">
import { computed, ref } from 'vue'
import type { PlanItem } from '../api/stockPlans'
import SupplyPages from '../components/SupplyPages.vue'
import EvidencePhotos from '../components/EvidencePhotos.vue'
import TrackingButton from '../components/TrackingButton.vue'
import StockProduct from './StockProduct.vue'
import StockReceiptHistory from './StockReceiptHistory.vue'
import StockOrderSource from './StockOrderSource.vue'
import StockApplicant from './StockApplicant.vue'
import { statuses } from './stockPlan'
import { canDispatch, canInspect, initialShipment, inspectionResult, quantities, type DeskDetail } from './stockDesk'

const { record, warehouseId, linked, keyword = '' } = defineProps<{
  record: DeskDetail
  warehouseId?: string
  keyword?: string
  linked: boolean
  canViewOrder?: boolean
}>()
const emit = defineEmits<{
  dispatch: [item: PlanItem]
  inspect: []
  edit: []
  review: []
  order: []
  jump: [id: string, keyword: string]
}>()
const { items, detail, batch } = record
const { plan } = detail
const delivery = batch?.batch
const approved = plan.status === 'APPROVED'
const counts = quantities(record)
const allowed = items.filter(item => canDispatch(plan, item))
const initial = initialShipment(items, allowed, keyword)
const firstId = ref(initial?.id ?? '')
const start = computed(() => allowed.find(i => i.id === firstId.value))
const receipt = canInspect(record)
const shipping = allowed.reduce((sum, row) => sum + row.remainingQty, 0)
const warehouses = [...new Set(items.map(i => i.receivingWarehouseName))]
const deliveries = detail.deliveries.filter(d => detail.deliveryItems.some(l =>
  d.id === l.deliveryId && items.some(item => item.id === l.planItemId)))
const sourceAllowed = plan.actions.includes('stockPlans.purchase') && batch?.lines.some(l =>
  l.item?.actions.includes('stockPlans.purchase'))
const metrics = [
  { name: '已入库', qty: counts.qualified, color: 'var(--success)' },
  { name: batch ? '待验收' : '已发待验', qty: counts.pending, color: 'var(--brand)' },
  batch ? { name: '拒收', qty: counts.rejected, color: 'var(--warn)' }
    : { name: '可发货', qty: counts.remaining, color: 'var(--line-strong)' },
]
const focus = computed(() => {
  if (batch) {
    if (!counts.pending) return ['本批' + inspectionResult(counts.qualified, counts.rejected).status,
      counts.rejected ? '拒收件不入库，请采购核对可补发数量。' : '合格件已入库，无需手工入库。']
    return ['本批待验 ' + counts.pending + ' 件', receipt
      ? '仓管清点实物后，只填写本次到仓的件数。' : '当前账号或收货仓暂不可办理，请联系有权限的仓管核对。']
  }
  if (plan.status === 'PENDING_REVIEW') return ['等待审批', '请审批人核对整张计划，批准后采购才能登记发货。']
  if (plan.status === 'DRAFT') return ['申请尚未提交', '请申请人补充商品和收货信息后提交。']
  if (plan.status === 'REJECTED') return ['审批未通过', detail.reviews.find(r => r.revision === plan.revision)?.comment || '请申请人核对审批意见。']
  if (!approved) return ['计划已停止', '保留历史记录，无需继续办理。']
  if (shipping) return ['还可登记发货 ' + shipping + ' 件', '采购拿到运单后，按供应商实发件数登记。' +
    (shipping < counts.remaining ? '仅限有发货权限的明细。' : '')]
  if (counts.remaining) return ['还有 ' + counts.remaining + ' 件可发', '当前账号或收货仓暂不可登记，请由有权限的采购跟进。']
  if (counts.pending) return ['等待仓库验收', '已发待验 ' + counts.pending + ' 件。采购暂时无需操作。']
  if (counts.qualified === counts.total) return [warehouseId ? '本仓已到齐' : '可见商品已到齐', '合格件已入库。']
  return ['暂无可发商品', '请核对原订单缺口，其他入库也可能已补齐缺货。']
})
</script>

<template>
  <header>
    <div class="row">
      <h2 v-if="delivery">{{ delivery.trackingNo || delivery.deliveryNo }}</h2>
      <h2 v-else>{{ items.length === 1 ? items[0].productName : '备货计划 · ' + items.length + ' 项商品' }}</h2>
      <span class="chip chip-info">{{ delivery ? delivery.carrierName || '未记录承运商' : statuses[plan.status] }}</span>
      <TrackingButton v-if="delivery?.trackingNo" kind="PURCHASE" :no="delivery.deliveryNo" :plan-id="plan.id"
        :tracking-no="delivery.trackingNo" :carrier="delivery.carrierName" arrivals />
    </div>
    <div class="row meta">
      <template v-if="delivery && batch">
        <span>批次 {{ delivery.deliveryNo }}</span>
        <span>{{ batch.lines[0].item?.receivingWarehouseName }}</span>
        <span v-if="delivery.shippedOn">{{ delivery.shippedOn }} 发出</span>
        <button v-if="linked && sourceAllowed" class="link-btn" @click="emit('jump', plan.id, plan.planNo)">来源计划 {{ plan.planNo }} ↗</button>
        <span v-else>来源计划 {{ plan.planNo }}</span>
      </template>
      <template v-else>
        <span>{{ plan.planNo }}</span><span>{{ warehouses.join('、') }}</span>
        <StockApplicant :plan="plan" />
      </template>
    </div>
    <StockOrderSource v-if="plan.sourceOrderNo" :plan="plan" :openable="canViewOrder" @open="emit('order')" />
    <p v-if="plan.sourceCancelled && approved" class="inline-note">原订单已撤销，已批准的计划仍可登记发货和验收。</p>
  </header>
  <div class="next" :class="{
    done: approved && !counts.pending && counts.qualified === counts.total,
    refused: batch && !counts.pending && counts.rejected,
  }">
    <div>
      <h2>{{ focus[0] }}</h2>
      <p>{{ focus[1] }}</p>
      <template v-if="batch">
        <button v-if="receipt" class="btn btn-primary" @click="emit('inspect')">
          {{ batch.history.length ? '继续验收' : '到货验收' }}
        </button>
      </template>
      <template v-else-if="allowed.length">
        <label v-if="allowed.length > 1 || !initial" class="field">
          <span>先选择本次发货商品，同仓同品类可一起登记</span>
          <select v-model="firstId" aria-label="本次发货商品">
            <option disabled value="">请选择本次实际发货的商品</option>
            <option v-for="item in allowed" :key="item.id" :value="item.id">
              {{ item.receivingWarehouseName }} · {{ item.productName }} {{ item.specSummary }} · {{ item.skuCode }} · 可发 {{ item.remainingQty }} 件
            </option>
          </select>
        </label>
        <button class="btn btn-primary" :disabled="!start" @click="start && emit('dispatch', start)">登记供应商发货</button>
      </template>
      <button v-else-if="plan.actions.includes('stockPlans.review')" class="btn btn-primary" @click="emit('review')">审批备货计划</button>
      <button v-else-if="plan.actions.includes('stockPlans.submit')" class="btn btn-primary" @click="emit('edit')">
        {{ plan.status === 'REJECTED' ? '修改重提' : '编辑申请' }}
      </button>
    </div>
    <svg v-if="batch" viewBox="0 0 144 108" aria-hidden="true">
      <path fill="currentColor" opacity=".18" d="m27 33 43-22 43 22v45l-43 22-43-22Z" />
      <path fill="currentColor" opacity=".35" d="m27 33 43 22v45L27 78Z" />
      <path stroke="currentColor" fill="none" stroke-width="2" d="m27 33 43-22 43 22v45l-43 22-43-22Z M27 33l43 22 43-22M70 55v45" />
      <path fill="currentColor" d="m43 25 43 22v15l10-5V42L53 20Z" />
      <circle cx="110" cy="76" r="18" fill="currentColor" />
      <path d="m101 76 7 7 12-14" fill="none" stroke="var(--surface)" stroke-width="4" />
    </svg>
    <svg v-else viewBox="0 0 144 108" aria-hidden="true">
      <path fill="currentColor" opacity=".18" d="M17 29 62 9l38 17v42L55 88 17 71Z" />
      <path fill="currentColor" opacity=".4" d="M17 29 55 46V88L17 71Z" />
      <path stroke="currentColor" fill="none" stroke-width="1.8" d="M17 29 62 9l38 17v42L55 88 17 71Z M17 29l38 17 45-20M55 46v42 M35 37v41M2 45h11M5 52h8" />
      <path fill="currentColor" d="m71 56 29-13 18 8 14 23v9L90 101l-19-9Z" />
      <path fill="var(--surface)" d="m92 67 23-11 10 16-29 13ZM75 61l11 5v10l-11-5Z" />
      <g stroke="var(--brand-soft)" stroke-width="3" fill="currentColor"><circle cx="34" cy="80" r="9"/><circle cx="82" cy="94" r="9"/></g>
    </svg>
  </div>
  <section v-if="approved && counts.total">
    <div class="row between">
      <h3>{{ batch ? '本批验收进度' : warehouseId ? '本仓备货进度' : '备货进度（可见明细）' }}</h3>
      <span>{{ batch ? '本批发货' : '计划' }} {{ counts.total }} 件</span>
    </div>
    <div class="bar" aria-hidden="true">
      <span v-for="m in metrics" :key="m.name" :style="{ width: m.qty / counts.total * 100 + '%', background: m.color }"></span>
    </div>
    <div class="row between">
      <div v-for="m in metrics" :key="m.name"><i :style="{ background: m.color }"></i>{{ m.name }} <b>{{ m.qty }} 件</b></div>
    </div>
    <p v-if="!batch && counts.rejected" class="rejected">累计拒收 {{ counts.rejected }} 件，补发前请核对当前可发数量。</p>
  </section>
  <template v-if="batch && delivery">
    <section>
      <h3>本批商品</h3>
      <SupplyPages :rows="batch.lines" v-slot="{ part }">
        <div v-for="line in part" :key="line.id" class="row between line">
          <StockProduct v-if="line.item" :item="line.item" />
          <span>发货 {{ line.shippedQty }} · 合格 {{ line.qualifiedQty }} · 拒收 {{ line.rejectedQty }} · 待验 {{ line.pendingQty }} 件</span>
        </div>
      </SupplyPages>
      <p v-if="delivery.remark">发货备注　{{ delivery.remark }}</p>
      <EvidencePhotos v-if="delivery.photoKeys?.length" :model-value="delivery.photoKeys" readonly />
    </section>
    <StockReceiptHistory :history="batch.history" />
  </template>
  <template v-else>
    <section v-if="deliveries.length">
      <h3>发货记录 · {{ deliveries.length }} 批</h3>
      <SupplyPages :rows="deliveries" v-slot="{ part }">
        <div v-for="d in part" :key="d.id" class="line">
          <div class="row between">
            <b>{{ d.carrierName }} · {{ d.trackingNo || d.deliveryNo }}</b>
            <button v-if="linked && plan.actions.includes('arrivals') && detail.deliveryItems.some(l =>
              l.deliveryId === d.id && items.some(i => i.id === l.planItemId && i.actions.includes('arrivals')))"
              class="link-btn" @click="emit('jump', d.id, d.deliveryNo)">查看批次 ↗</button>
          </div>
          <small>{{ d.deliveryNo }} · {{ d.shippedOn }} · {{ d.status === 'RECEIVED' ? '已验完' : d.status === 'PARTIAL_RECEIVED' ? '部分验收' : '已发待验' }}</small>
        </div>
      </SupplyPages>
    </section>
    <section>
      <h3>计划商品</h3>
      <SupplyPages :rows="items" v-slot="{ part }">
        <div v-for="item in part" :key="item.id" class="row between line">
          <StockProduct :item="item" />
          <div>
            {{ item.receivingWarehouseName }} · 申请 {{ item.requestedQty }} 件
            <small v-if="item.expectedOn">期望 {{ item.expectedOn }} 到货</small>
            <small v-if="approved">合格 {{ item.qualifiedQty }} · 待验 {{ item.pendingQty }} · 可发 {{ item.remainingQty }} 件</small>
          </div>
        </div>
      </SupplyPages>
    </section>
  </template>
</template>

<style scoped>
h2, h3, p { margin: 0; }
h2 { font-size: 20px; color: var(--text-1); }
h3 { font-size: 15px; color: var(--text-1); }
.row { display: flex; align-items: center; flex-wrap: wrap; gap: 9px 14px; }
.row > * { min-width: 0; }
.between { justify-content: space-between; }
section, p, .meta, small { font-size: 13px; color: var(--text-2); line-height: 1.7; }
.meta, small { margin-top: 7px; }
.next { background: var(--brand-soft); padding: 20px; border-radius: 13px; display: flex; align-items: center; gap: 12px; }
.next.done { background: var(--success-soft); }
.next.refused { background: var(--warn-soft); }
.next.refused svg { color: var(--warn); }
.next > div { flex: 1; min-width: 0; display: grid; justify-items: start; gap: 9px; }
.next > svg { color: var(--brand); width: min(24%, 146px); }
.next.done svg { color: var(--success); }
.next .field, select { min-width: 0; max-width: 100%; }
.next .btn { margin-top: 4px; }
.bar { display: flex; border-radius: 10px; overflow: hidden; height: 9px; margin: 12px 0; background: var(--surface-3); }
i { display: inline-block; width: 9px; height: 9px; margin-right: 6px; border-radius: 3px; }
b { color: var(--text-1); }
.rejected { margin-top: 9px; font-size: 12px; color: var(--text-2); }
.line { margin-top: 10px; padding: 12px; border: 1px solid var(--line); border-radius: 10px; }
small { display: block; font-size: 12px; }
</style>
