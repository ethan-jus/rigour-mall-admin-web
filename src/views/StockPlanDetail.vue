<script setup lang="ts">
import TrackingButton from '../components/TrackingButton.vue'
import { ref, watch } from 'vue'
import {
  exportPlan, reviewPlan, type Decision, type Plan, type PlanDetail, type PlanItem,
} from '../api/stockPlans'
import { newRequestKey } from '../api/supply'
import { useTask } from '../task'
import type { PagePositions } from './supplyMemory'
import SupplyPages from '../components/SupplyPages.vue'
import EditorDialog from '../components/EditorDialog.vue'
import EvidencePhotos from '../components/EvidencePhotos.vue'
import CopyNumber from '../components/CopyNumber.vue'
import StockApplicant from './StockApplicant.vue'
import StockBatchForm from './StockBatchForm.vue'
import StockOrderSource from './StockOrderSource.vue'
import StockProduct from './StockProduct.vue'
import StockQuantity from './StockQuantity.vue'
import StockReceiptHistory from './StockReceiptHistory.vue'
import {
  batchDetails, limitHandling, modeTitles, progress, purchaseAction, purchaseRows, saveIfCurrent,
  statuses, timestamp, type BatchDetails, type PlanMode,
} from './stockPlan'

const { detail: original, warehouseId, arrivals, mode, canViewOrder, positions } = defineProps<{
  detail: PlanDetail
  positions?: PagePositions
  warehouseId?: string
  arrivals: boolean
  mode: PlanMode | 'linked' | 'source'
  canViewOrder?: boolean
}>()
const emit = defineEmits<{
  close: []
  saved: [message: string]
  invalidate: [message: string]
  open: [row: Plan, mode: PlanMode | 'edit']
  order: [plan: Plan]
  cancelOrder: []
}>()
const { busy, run } = useTask()
const missingComment = ref(false)
const detail = limitHandling(original, warehouseId)
const selectedWarehouse = warehouseId && detail.items.find(item => item.receivingWarehouseId === warehouseId)
const { plan } = detail
const fromOrder = mode === 'linked'
const linked = fromOrder || mode === 'source'
const approved = plan.status === 'APPROVED'
const reviewing = mode === 'review' && plan.actions.includes('stockPlans.review')
const purchasing = mode === 'purchase'
// 兼任销售或审批的人员可能看到更多明细。采购办理只呈现其实际获准采购的行与批次。
const purchase = purchasing ? purchaseRows(detail) : null
const { items, deliveries } = purchase ?? detail
const totals = purchase ?? plan
const partialScope = items.length !== detail.items.length
const receiving = mode === 'arrival'
const batchList = receiving || (arrivals && mode === 'view')
const exportCode = approved ? 'stockPlans.export' : 'stockPlans.reviewExport'
const exporting = !linked && !arrivals && plan.actions.includes(exportCode) &&
  items.some(row => row.actions.includes(exportCode))
const shipping = purchasing && items.some(row => row.actions.includes('arrivals.ship') && row.remainingQty > 0)
const canReceive = plan.actions.includes('arrivals.receive') && plan.pendingQty > 0
function dialogTitle() {
  if (mode === 'source') return '来源备货计划'
  if (mode === 'linked') return '加急备货详情'
  if (purchasing && !shipping) return '采购明细与记录'
  if (batchList && !(receiving && canReceive)) return '到货批次与验收记录'
  return modeTitles[mode]
}
const eyebrow = {
  source: '库存关联 · 只读',
  linked: '订单关联 · 只读',
  view: arrivals ? 'RECORD DETAIL · 到货情况' : 'RECORD DETAIL · 备货计划',
  items: 'STOCK PLAN · LIVE ITEMS', review: 'STOCK PLAN APPROVAL',
  purchase: 'PURCHASE · PER PRODUCT / MULTIPLE BATCHES', arrival: 'ARRIVAL · GROUPED SHIPMENTS',
}
const batchStatus = { SHIPPED: '待验收', PARTIAL_RECEIVED: '部分验收', RECEIVED: '已验收' }
const comment = ref('')
const requestKey = newRequestKey()
const operation = ref<{ ship: PlanItem } | { receive: BatchDetails }>()
watch([busy, operation], () => emit('cancelOrder'))
const batches = deliveries.map(batch => batchDetails(detail, batch))
const groups = [...new Set(items.map(row => row.categoryName))].map(category => {
  const rows = items.filter(row => row.categoryName === category)
  return {
    category, rows,
    exportable: exporting && !!category?.trim() && rows.some(row => row.actions.includes(exportCode)),
    batches: batches.filter(({ lines }) => lines[0]?.item?.categoryName === category),
  }
})
// 按商品和批次计页，跨页的品类仍展示全类合计及原来的导出入口。
const groupedItems = groups.flatMap(group => group.rows)
const groupedBatches = groups.flatMap(group => group.batches)
function pageGroups<T>(part: readonly T[], key: 'rows' | 'batches') {
  const visible = new Set<unknown>(part)
  let index = 0
  return groups.flatMap(group => {
    const rows = group.rows.filter(row => visible.has(row))
    const batches = group.batches.filter(entry => visible.has(entry))
    const count = key === 'rows' ? rows.length : batches.length
    const start = index
    index += count
    return count ? [{ ...group, start, total: group[key].length, rows, batches }] : []
  })
}
const reviews = (purchasing || batchList || (linked && arrivals) ? [] : detail.reviews).map(review => ({
  ...review,
  snapshot: review.snapshotJson ? JSON.parse(review.snapshotJson) as Pick<PlanDetail, 'plan' | 'items'> : null,
}))
function review(decision: Decision) {
  missingComment.value = decision === 'REJECTED' && !comment.value.trim()
  if (missingComment.value) return
  void run(async () => {
    const change = reviewPlan(plan, requestKey, decision, comment.value)
    if (!await saveIfCurrent(change, message => emit('invalidate', message))) return
    const rejected = plan.sourceOrderNo ? '加急计划已驳回' : '备货计划已驳回，申请人可修改后重提'
    emit('saved', decision === 'APPROVED' ? '备货计划已批准' : rejected)
  })
}
function download(selection?: { itemId?: string; categoryName?: string }) {
  void run(() => exportPlan(plan, selection), '备货计划已导出')
}
</script>

<template>
  <EditorDialog
    class="supply-dialog plan-detail" :eyebrow="eyebrow[mode]" :title="dialogTitle() + ' · ' + plan.planNo"
    @close="!busy && emit('close')"
  >
    <StockOrderSource v-if="plan.sourceOrderNo" :plan="plan" :item="items.length === 1 ? items[0] : undefined" expanded
      :openable="!linked && canViewOrder" :disabled="busy" @open="emit('order', plan)" />
    <dl class="overview">
      <div><dt>计划编号</dt><dd>{{ plan.planNo }}</dd></div>
      <div><dt>计划月份</dt><dd>{{ plan.planMonth }}</dd></div>
      <div><dt>申请人</dt><dd><StockApplicant :plan="plan" /> · {{ timestamp(plan.submittedAt) }}</dd></div>
      <div><dt>审批状态</dt><dd>{{ statuses[plan.status] }}{{ plan.revision ? ' · 第 ' + plan.revision + ' 版' : '' }}</dd></div>
      <div v-if="plan.warehouseName"><dt>计划仓库</dt><dd>{{ plan.warehouseName }}</dd></div>
      <div v-if="plan.deliveryAddress"><dt>收货地址</dt><dd>{{ plan.deliveryAddress }}</dd></div>
      <div><dt>商品项数</dt><dd>{{ items.length }} 项 · {{ groups.length }} 个品类</dd></div>
      <div><dt>备货折合件数</dt><dd>{{ totals.requestedQty }} 件</dd></div>
      <div v-if="approved"><dt>到货状态</dt><dd><template v-if="!partialScope">{{ progress[plan.progress] }} · </template>合格 {{ totals.qualifiedQty }} / {{ totals.approvedQty }} 件</dd></div>
      <div v-if="plan.remark"><dt>备注</dt><dd>{{ plan.remark }}</dd></div>
    </dl>
    <p v-if="approved && warehouseId" class="inline-note">
      <template v-if="selectedWarehouse">发货和验收仅限所选收货仓「{{ selectedWarehouse.receivingWarehouseName }}」。其他仓的授权记录仅供查看。</template>
      <template v-else>当前详情中没有所选收货仓的商品，仅供查看。可返回列表重新筛选。</template>
    </p>
    <p v-if="plan.sourceCancelled && approved" class="inline-note">
      原单履约已撤销。本计划已批准，仍可按原计划登记采购发货和验收，合格件不再补占原订单。
    </p>
    <p v-else-if="plan.sourceOrderNo && !plan.sourceCancelled" class="inline-note">
      合格入库或调拨收货都可能补齐订单。可继续发货件数受当前缺口和待验件数限制，采购进度按本计划的实际发货与验收记录计算。
    </p>
    <div class="toolbar">
      <span v-if="linked">仅展示当前授权范围内的商品、审批与采购记录。</span>
      <span v-else-if="batchList && receiving && canReceive">选择待验批次办理。仅合格件入库，拒收后按剩余可发件数补发。</span>
      <span v-else-if="batchList">查看各批次的发货和验收记录。批次已处理也可能包含拒收件。</span>
      <span v-else-if="purchasing && !shipping">当前没有可登记发货的明细，可查看采购数量和历史批次。</span>
      <span v-else-if="purchasing">仅显示采购授权范围内的明细及批次。同品类、同收货仓的商品可合并发货，拒收后按剩余可发件数补发。</span>
      <span v-else-if="plan.sourceCancelled">原单履约已撤销，本计划保留原审批和到货记录。</span>
      <span v-else-if="plan.sourceOrderNo">加急计划按原订单行的缺货件数自动提交，批准后才可登记采购发货。</span>
      <span v-else>明细按品类分组，按申请时的箱规换算件数。各商品的实际收货仓和地址以明细为准。</span>
      <span class="spacer" />
      <button v-if="exporting" class="btn btn-soft btn-sm" :disabled="busy" @click="download()">下载总Excel</button>
    </div>
    <template v-if="!batchList">
      <SupplyPages :positions="positions" list-key="products" :rows="groupedItems" v-slot="{ part, offset }">
        <section v-for="group in pageGroups(part, 'rows')" :key="group.category" class="panel">
          <div class="panel-heading">
            <h2>{{ group.category?.trim() || '未记录品类' }}</h2><span class="count-badge">{{ group.total }} 项商品</span>
            <div v-if="group.exportable" class="right">
              <button class="btn btn-sm" :disabled="busy" @click="download({ categoryName: group.category })">下载此类Excel</button>
            </div>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>序号</th><th>商品 / 规格</th><th>录入单位</th><th>计划折合</th><th>期望到货日</th><th>实际收货仓 / 地址</th>
                  <template v-if="approved"><th>累计发货</th><th>验收合格</th><th>拒收</th><th>待验收</th><th>可继续发货</th></template>
                  <th v-if="shipping || exporting" class="op-cell">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, i) in group.rows" :key="row.id">
                  <td class="idx">{{ offset + group.start + i + 1 }}</td>
                  <td class="wrap-cell"><StockProduct :item="row" /></td>
                  <td>
                    {{ row.inputQty }} {{ row.unitMode === 'BOX' ? '箱' : '件' }}
                    <span class="cell-sub">{{ row.packQty }} 件 / 箱</span>
                  </td>
                  <td><StockQuantity :qty="row.requestedQty" :pack="row.packQty" /></td><td>{{ row.expectedOn || '—' }}</td>
                  <td class="wrap-cell">{{ row.receivingWarehouseName }}<span class="cell-sub">{{ row.receivingAddress }}</span></td>
                  <template v-if="approved">
                    <td><StockQuantity :qty="row.shippedQty" :pack="row.packQty" /></td>
                    <td><StockQuantity :qty="row.qualifiedQty" :pack="row.packQty" /></td>
                    <td><StockQuantity :qty="row.rejectedQty" :pack="row.packQty" /></td>
                    <td><StockQuantity :qty="row.pendingQty" :pack="row.packQty" /></td>
                    <td><StockQuantity :qty="row.remainingQty" :pack="row.packQty" /></td>
                  </template>
                  <td v-if="shipping || exporting" class="op-cell">
                    <button v-if="exporting && row.actions.includes(exportCode)" class="op-btn" :disabled="busy" @click="download({ itemId: row.id })">下载Excel</button>
                    <button v-if="shipping && row.actions.includes('arrivals.ship') && row.remainingQty > 0" class="btn btn-sm btn-primary" :disabled="busy" @click="operation = { ship: row }">登记采购发货</button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </SupplyPages>
    </template>
    <template v-if="approved && (purchasing || batchList || linked)">
      <h3>采购发货与到货批次</h3>
      <p v-if="!batches.length" class="inline-note">暂无发货批次。</p>
      <SupplyPages :positions="positions" list-key="batches" :rows="groupedBatches" v-slot="{ part, offset: start }">
        <template v-for="group in pageGroups(part, 'batches')" :key="group.category">
          <h4 v-if="group.batches.length">{{ group.category?.trim() || '未记录品类' }} · {{ group.total }} 个批次</h4>
          <section v-for="(entry, index) in group.batches" :key="entry.batch.id" class="panel">
            <div class="panel-heading">
              <div>
                <h2>{{ start + group.start + index + 1 }}. {{ fromOrder ? '批次' : '发货批次' }} <CopyNumber :value="entry.batch.deliveryNo" /> <span class="chip chip-info">{{ batchStatus[entry.batch.status] }}</span></h2>
                <p v-if="fromOrder">{{ entry.batch.carrierName || '未记录承运商' }} · <CopyNumber :value="entry.batch.trackingNo" /> · {{ entry.batch.shippedOn || '—' }} 发货</p>
                <p v-else>承运商　{{ entry.batch.carrierName || '—' }} · 物流单号　<CopyNumber :value="entry.batch.trackingNo" /> · {{ entry.batch.shippedOn || '—' }} 发货</p>
                <TrackingButton v-if="entry.batch.trackingNo"
                  :progress="[{ label: '供应商已发货', time: entry.batch.shippedOn }, { label: batchStatus[entry.batch.status] }]" kind="PURCHASE" :no="entry.batch.deliveryNo"
                  :plan-id="plan.id" :arrivals="arrivals" :tracking-no="entry.batch.trackingNo" :carrier="entry.batch.carrierName" />
                <p>登记人 {{ entry.batch.createdByName || entry.batch.createdBy }} · {{ timestamp(entry.batch.createdAt) }}</p>
                <p v-if="entry.batch.remark">{{ entry.batch.remark }}</p>
              </div>
              <div class="right">
                <span v-if="!entry.lines.some(line => line.pendingQty)" class="chip chip-success">已全部处理</span>
                <button v-else-if="receiving && canReceive && entry.lines.some(line => line.pendingQty && line.item?.actions.includes('arrivals.receive'))"
                  class="btn btn-primary btn-sm" :disabled="busy" @click="operation = { receive: entry }">到货验收</button>
              </div>
            </div>
            <SupplyPages :positions="positions" :list-key="'lines:' + entry.batch.id"
              :rows="entry.lines" v-slot="{ part, offset }">
              <div class="table-wrap">
                <table class="data-table">
                  <thead><tr><th>序号</th><th>商品 / 规格</th><th>本批发货</th><th>累计合格</th><th>累计拒收</th><th>待验收</th><th>入库仓库</th></tr></thead>
                  <tbody>
                    <tr v-for="(line, i) in part" :key="line.id">
                      <td class="idx">{{ offset + i + 1 }}</td>
                      <td class="wrap-cell"><StockProduct v-if="line.item" :item="line.item" /></td>
                      <td><StockQuantity :qty="line.shippedQty" :pack="line.item?.packQty" /></td>
                      <td><StockQuantity :qty="line.qualifiedQty" :pack="line.item?.packQty" /></td>
                      <td><StockQuantity :qty="line.rejectedQty" :pack="line.item?.packQty" /></td>
                      <td><StockQuantity :qty="line.pendingQty" :pack="line.item?.packQty" /></td>
                      <td class="wrap-cell">{{ line.item?.receivingWarehouseName }}<span class="cell-sub">{{ line.item?.receivingAddress }}</span></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </SupplyPages>
            <div class="toolbar">
              <EvidencePhotos v-if="entry.batch.photoKeys?.length" :model-value="entry.batch.photoKeys" readonly />
              <small v-else class="muted">本批暂无发货照片</small>
            </div>
            <StockReceiptHistory :history="entry.history" />
          </section>
        </template>
      </SupplyPages>
    </template>
    <h3 v-if="reviews.length">审批记录</h3>
    <SupplyPages :rows="reviews" v-slot="{ part: versions, offset: start }">
      <div v-for="(review, index) in versions" :key="review.revision" class="record">
        <b>{{ start + index + 1 }}. 第 {{ review.revision }} 版 · {{ statuses[review.decision] }}</b> · {{ review.reviewerName }} · {{ timestamp(review.reviewedAt) }}
        <div v-if="review.comment">审批意见 · {{ review.comment }}</div>
        <details v-if="review.snapshot">
          <summary>查看当次申请</summary>
          <div>{{ review.snapshot.plan.planMonth }} · {{ review.snapshot.plan.warehouseName }} · {{ review.snapshot.plan.deliveryAddress }}</div>
          <div v-if="review.snapshot.plan.remark">{{ review.snapshot.plan.remark }}</div>
          <SupplyPages :rows="review.snapshot.items" v-slot="{ part, offset }">
            <div v-for="(line, i) in part" :key="line.id">
              {{ offset + i + 1 }}. {{ line.productName }} · {{ line.skuCode }} {{ line.specSummary }} ·
              {{ line.inputQty }} {{ line.unitMode === 'BOX' ? '箱' : '件' }}（{{ line.packQty }} 件 / 箱，共 {{ line.requestedQty }} 件）·
              {{ line.expectedOn }} · {{ line.receivingWarehouseName }} · {{ line.receivingAddress }}
            </div>
          </SupplyPages>
        </details>
      </div>
    </SupplyPages>
    <label v-if="reviewing" class="field">
      <span>审批意见（驳回时必填）</span><textarea v-model.trim="comment" rows="3" placeholder="填写审批意见" maxlength="500" :aria-invalid="missingComment" @input="missingComment = false" />
      <small v-if="missingComment" role="alert" class="field-feedback">驳回时请填写审批意见</small>
    </label>
    <div class="form-actions">
      <small v-if="reviewing" class="muted">审批针对本次提交的整张计划</small>
      <small v-else-if="exporting" class="muted">Excel 只包含有导出权限的明细</small>
      <button class="btn" :disabled="busy" @click="emit('close')">
        {{ mode === 'source' ? '返回库存详情' : linked ? '返回订单' : reviewing ? '取消' : '关闭' }}
      </button>
      <button v-if="mode === 'view' && !arrivals && plan.actions.includes('stockPlans.submit')" class="btn btn-primary" :disabled="busy"
        @click="emit('open', plan, 'edit')">编辑该记录</button>
      <button v-if="!linked && !purchasing && purchaseAction(plan)" class="btn btn-primary" :disabled="busy"
        @click="emit('open', plan, 'purchase')">{{ purchaseAction(plan) }}</button>
      <button v-if="!linked && !receiving && approved && (arrivals || plan.actions.includes('arrivals')) && (!batchList || canReceive)"
        class="btn btn-soft" :disabled="busy" @click="emit('open', plan, 'arrival')">
        {{ canReceive ? '分批验收' : '查看分批到货' }}
      </button>
      <template v-if="reviewing">
        <button class="btn btn-danger" :disabled="busy" @click="review('REJECTED')">驳回</button>
        <button class="btn btn-primary" :disabled="busy" @click="review('APPROVED')">整单批准</button>
      </template>
    </div>
  </EditorDialog>
  <StockBatchForm v-if="operation" :detail="detail" :operation="operation" @close="operation = undefined"
    @saved="emit('saved', $event)" @invalidate="emit('invalidate', $event)" />
</template>

<style scoped>
.plan-detail { width: min(1160px, calc(100% - 24px)); overflow-wrap: anywhere; }
.overview { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr));
  gap: 1px; padding: 1px; background: var(--line); border-radius: 10px; overflow: hidden; }
.overview div { display: grid; grid-template-columns: 92px 1fr; background: var(--surface); }
.overview div:last-child:nth-child(odd) { grid-column: 1 / -1; }
.data-table th, .data-table td { padding-inline: 9px; }
.overview dt, .overview dd { margin: 0; padding: 10px; font-size: 12px; }
.overview dt { color: var(--text-2); background: var(--surface-2); }
.panel { margin-bottom: 14px; border: 1px solid var(--line); }
.panel-heading { background: var(--surface-2); flex-wrap: wrap; }
.panel-heading > div { min-width: 0; }
.panel-heading .right, .form-actions { flex-wrap: wrap; }
.panel-heading h2 { font-size: 13px; }
.op-cell button { display: block; margin: 3px auto; }
h3 { margin-top: 20px; font-size: 15px; }
h4 { color: var(--text-2); }
.form-actions small { margin-right: auto; }
.toolbar { margin-bottom: 10px; border-radius: 9px; font-size: 12px; }
.record { padding: 12px 16px; border-top: 1px solid var(--line); color: var(--text-2); font-size: 12px; line-height: 1.8; }
summary { color: var(--brand-ink); cursor: pointer; }
</style>
