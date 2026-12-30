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
import {
  canDispatch, canInspect, initialShipment, inspectionResult, planBatches, quantities, submissionLabel, type DeskDetail,
} from './stockDesk'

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
const initial = initialShipment(record, allowed, keyword)
const firstId = ref(initial?.id ?? '')
const start = computed(() => allowed.find(i => i.id === firstId.value))
const receipt = canInspect(record)
const shipping = allowed.reduce((sum, row) => sum + row.remainingQty, 0)
const warehouses = [...new Set(items.map(i => i.receivingWarehouseName))]
const deliveries = batch ? [] : planBatches(record)
const awaiting = !batch && approved && counts.pending > 0
const pending = deliveries.filter(row => row.pending > 0)
const targets = pending.filter(row => row.trackable)
const selectedBatch = ref(targets.length === 1 ? targets[0].delivery.id : '')
const target = computed(() => targets.find(row => row.delivery.id === selectedBatch.value))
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
        <span>{{ submissionLabel(plan) }}</span>
      </template>
    </div>
    <StockOrderSource v-if="plan.sourceOrderNo" :plan="plan" :openable="canViewOrder" @open="emit('order')" />
    <p v-if="plan.sourceCancelled && approved" class="inline-note">原订单已撤销，已批准的计划仍可登记发货和验收。</p>
  </header>
  <div class="next" :class="{
    done: approved && !counts.pending && counts.qualified === counts.total,
    refused: batch && !counts.pending && counts.rejected,
    split: awaiting && counts.remaining,
  }">
    <div v-if="!awaiting || counts.remaining">
      <h2>{{ focus[0] }}</h2>
      <p>{{ focus[1] }}</p>
      <template v-if="batch">
        <button v-if="receipt" class="btn btn-primary" @click="emit('inspect')">
          {{ batch.history.length ? '继续验收' : '到货验收' }}
        </button>
      </template>
      <p v-else-if="allowed.length && items.length === 1 && !start">
        当前商品与搜索结果不一致，请重新查询后核对发货商品。
      </p>
      <template v-else-if="allowed.length">
        <label v-if="items.length > 1" class="field">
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
    <div v-if="awaiting">
      <h2>等待仓库验收 · {{ counts.pending }} 件</h2>
      <p>
        {{ pending.length === 1 ? pending[0].warehouse + ' · ' : '' }}{{ pending.length }} 个批次，含运输途中商品。实物到仓后由收货仓管验收。
        <template v-if="!counts.remaining && plan.sourceOrderNo && !plan.sourceCancelled">当前无需追加发货。</template>
      </p>
      <template v-if="linked && targets.length">
        <label v-if="targets.length > 1" class="field">
          <span>选择待验批次（{{ targets.length }}）</span>
          <select v-model="selectedBatch" aria-label="选择待验批次">
            <option disabled value="">请按收货仓和运单选择</option>
            <option v-for="row in targets" :key="row.delivery.id" :value="row.delivery.id">
              {{ row.warehouse }} · {{ row.delivery.trackingNo }} · {{ row.delivery.deliveryNo }} · 待验 {{ row.pending }} 件
            </option>
          </select>
        </label>
        <div v-if="target" class="row">
          <span v-if="pending.length > 1 && targets.length === 1">{{ target.warehouse }} · {{ target.delivery.deliveryNo }}</span>
          <button class="btn btn-primary" @click="emit('jump', target.delivery.id, target.delivery.deliveryNo)">
            {{ target.receivable ? '前往验收' : '查看到货情况' }} ↗
          </button>
          <TrackingButton v-if="target.delivery.trackingNo" :key="target.delivery.id" kind="PURCHASE" :no="target.delivery.deliveryNo"
            :plan-id="plan.id" :tracking-no="target.delivery.trackingNo" :carrier="target.delivery.carrierName" />
        </div>
      </template>
      <small v-else>请联系收货仓管在「到货情况」按运单核对。</small>
    </div>
    <svg v-else-if="batch" viewBox="0 0 144 108" aria-hidden="true">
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
      <h3>发货及验收记录 · {{ deliveries.length }} 批</h3>
      <SupplyPages :rows="deliveries" v-slot="{ part }">
        <div v-for="{ delivery: d, batch: entry, trackable, warehouse, pending: qty } in part" :key="d.id" class="line">
          <div class="row between">
            <b>{{ d.carrierName || '未记录承运商' }} · {{ d.trackingNo || d.deliveryNo }}</b>
            <div class="row">
              <TrackingButton v-if="entry && d.trackingNo" kind="PURCHASE" :no="d.deliveryNo"
                :plan-id="plan.id" :tracking-no="d.trackingNo" :carrier="d.carrierName" />
              <button v-if="linked && trackable" class="link-btn" @click="emit('jump', d.id, d.deliveryNo)">查看批次 ↗</button>
            </div>
          </div>
          <small>{{ warehouse }} · {{ d.deliveryNo }} · {{ d.shippedOn || '发货日期未记录' }} · {{ qty ? '待验 ' + qty + ' 件' : '已验完' }}</small>
          <details v-if="entry">
            <summary>本批商品（{{ entry.lines.length }} 项）及验收记录（{{ entry.history.length }} 次）</summary>
            <p v-if="d.remark">发货备注　{{ d.remark }}</p>
            <SupplyPages :rows="entry.lines" v-slot="{ part: lines }">
              <div v-for="line in lines" :key="line.id" class="row between">
                <span>{{ line.item?.productName }} · {{ line.item?.skuCode }} {{ line.item?.specSummary }}</span>
                <span>发货 {{ line.shippedQty }} · 合格 {{ line.qualifiedQty }} · 拒收 {{ line.rejectedQty }} · 待验 {{ line.pendingQty }} 件</span>
              </div>
            </SupplyPages>
            <StockReceiptHistory :history="entry.history" />
          </details>
          <small v-else>本批收货仓与明细不一致，请在原版核对计划。</small>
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
.next { background: var(--brand-soft); padding: 16px; border-radius: 13px; display: flex; align-items: center; gap: 16px; }
.next.split { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 275px), 1fr)); align-items: start; }
.next.done { background: var(--success-soft); }
.next.refused { background: var(--warn-soft); }
.next.refused svg { color: var(--warn); }
.next > div { flex: 1; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); justify-items: start; gap: 9px; }
.next > svg { color: var(--brand); width: min(20%, 94px); }
.next.done svg { color: var(--success); }
.next .field, select { min-width: 0; max-width: 100%; }
.next .btn { margin-top: 4px; }
.bar { display: flex; border-radius: 10px; overflow: hidden; height: 9px; margin: 12px 0; background: var(--surface-3); }
i { display: inline-block; width: 9px; height: 9px; margin-right: 6px; border-radius: 3px; }
b { color: var(--text-1); }
.rejected { margin-top: 9px; font-size: 12px; color: var(--text-2); }
.line { margin-top: 10px; padding: 12px; border: 1px solid var(--line); border-radius: 10px; }
summary { cursor: pointer; color: var(--brand-ink); margin-top: 7px; }
details .row { margin: 7px 0; }
small { display: block; font-size: 12px; }
</style>
