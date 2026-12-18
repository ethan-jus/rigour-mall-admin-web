<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { checkRows, type RowLocator } from '../api/rowError'
import {
  receiveDelivery, shipPlan, type PlanDetail, type PlanItem, type Shipment,
} from '../api/stockPlans'
import { listCarriers, newRequestKey } from '../api/supply'
import { useTask } from '../task'
import SupplyPages from '../components/SupplyPages.vue'
import EditorDialog from '../components/EditorDialog.vue'
import EvidencePhotos from '../components/EvidencePhotos.vue'
import CopyNumber from '../components/CopyNumber.vue'
import StockProduct from './StockProduct.vue'
import StockOrderSource from './StockOrderSource.vue'
import StockQuantity from './StockQuantity.vue'
import StockReceiptHistory from './StockReceiptHistory.vue'
import {
  boxSummary, checkShipment, receiptLines, receiptRows, receiptSummary, saveIfCurrent, shipmentOptions, today, type BatchDetails,
} from './stockPlan'

const { detail, operation } = defineProps<{ detail: PlanDetail; operation: { ship: PlanItem } | { receive: BatchDetails } }>()
const emit = defineEmits<{ close: []; saved: [message: string]; invalidate: [message: string] }>()
const { busy, error, run } = useTask()
const uploading = ref(false)
const item = 'ship' in operation ? operation.ship : undefined
const entry = 'receive' in operation ? operation.receive : undefined
const delivery = entry?.batch
const carriers = ref<string[]>([])
onMounted(async () => {
  if (item) {
    try { carriers.value = await listCarriers() }
    catch { error.value = '物流公司列表加载失败，可手动填写物流公司名称' }
  }
})
const requestKey = newRequestKey()
const quantity = ref(item?.remainingQty ?? 0)
const additional = ref(item ? shipmentOptions(item, detail.items) : [])
const shipment = reactive<Shipment>({ carrierName: '', trackingNo: '', shippedOn: today(), photoKeys: [], remark: '' })
const remark = ref('')
const rows = ref(receiptRows(entry?.lines ?? []))
const receivingNames = [...new Set(rows.value.filter(row => row.enabled).map(row => row.line.item?.receivingWarehouseName))]
const rejected = computed(() => rows.value.some(r => r.rejectedQty > 0))
const locator = ref<RowLocator>()
const confirmed = ref(false)
const range = ref({ offset: 0, size: 10 })
function updateRange(offset: number, size: number) {
  range.value = { offset, size }
  confirmed.value = false
}
const otherRows = computed(() => rows.value.filter((row, index) =>
  (index < range.value.offset || index >= range.value.offset + range.value.size) &&
  row.enabled && (row.qualifiedQty || row.rejectedQty)))
const handling = computed(() => rows.value.filter(row => row.enabled && (row.qualifiedQty || row.rejectedQty)))
const extraRows = computed(() => additional.value.filter(row => row.selected))
const extraQty = computed(() => extraRows.value.reduce((n, row) => n + Number(row.shippedQty), 0))
watch(rows, () => { confirmed.value = false }, { deep: true })

function submit() {
  if (uploading.value) return
  void run(async () => {
    if (item) {
      if (!shipment.carrierName || !shipment.trackingNo) throw new Error('请填写物流公司和物流单号')
      checkShipment(item, quantity.value)
      const extra = extraRows.value.map(row => {
        try {
          checkShipment(row.item, row.shippedQty)
        } catch (cause) {
          locator.value?.reveal(additional.value.indexOf(row))
          throw cause
        }
        return { planItemId: row.item.id, shippedQty: row.shippedQty }
      })
      const change = shipPlan(detail.plan, requestKey, shipment, item.id, quantity.value, extra)
      if (!await saveIfCurrent(change, message => emit('invalidate', message))) return
      emit('saved', '已登记发货批次，收货仓可按批验收')
    } else if (delivery) {
      const lines = checkRows(locator.value, () => receiptLines(rows.value, remark.value))
      if (otherRows.value.length && !confirmed.value) throw new Error('请先确认其他页的验收数量')
      const change = receiveDelivery(detail.plan, requestKey, delivery.id, lines, remark.value)
      if (!await saveIfCurrent(change, message => emit('invalidate', message))) return
      const accepted = lines.reduce((total, row) => total + row.qualifiedQty, 0)
      emit('saved', '本次验收已登记，合格入库 ' + accepted + ' 件')
    }
  })
}
</script>

<template>
  <EditorDialog class="supply-dialog batch-dialog"
    :eyebrow="item ? 'PURCHASE SHIPMENT · 发货批次' : 'BATCH RECEIPT · PARTIAL ACCEPTANCE'"
    :title="item ? '登记采购发货 · ' + item.productName : '本批到货验收 · ' + delivery?.deliveryNo"
    @close="!busy && !uploading && emit('close')">
    <form class="form-stack" @input="error = ''" @submit.prevent="submit">
      <StockOrderSource :plan="detail.plan" />
      <template v-if="item">
        <StockProduct :item="item" />
        <dl class="facts">
          <dt>计划编号</dt><dd>{{ detail.plan.planNo }}</dd>
          <dt>商品类型</dt><dd>{{ item.categoryName?.trim() || '未记录品类，仅可逐行发货' }}</dd>
          <dt>收货仓库</dt><dd>{{ item.receivingWarehouseName }}</dd>
          <dt>收货地址</dt><dd>{{ item.receivingAddress }}</dd>
          <dt>批准数量</dt><dd>{{ item.approvedQty }} 件</dd>
          <dt>本次最多发货</dt><dd><b>{{ item.remainingQty }} 件</b></dd>
          <dt>箱装换算</dt><dd>1 箱 = {{ item.packQty }} 件</dd>
          <dt>期望到货日</dt><dd>{{ item.expectedOn || '—' }}</dd>
        </dl>
        <div class="form-grid">
          <label class="field">
            <span>本批发货数量（件）*</span>
            <input v-model.number="quantity" type="number" required min="1" :max="item.remainingQty" step="1" />
            <small>{{ boxSummary(quantity, item.packQty) || '请按件填写发货数量' }}</small>
          </label>
          <label class="field"><span>发货日期 *</span>
            <input v-model="shipment.shippedOn" type="date" min="1000-01-01" :max="today()" required />
          </label>
          <label class="field"><span>物流公司 *</span>
            <input v-model.trim="shipment.carrierName" list="shipment-carriers" required maxlength="128" placeholder="选择或输入物流公司" />
            <datalist id="shipment-carriers">
              <option v-for="carrier in carriers" :key="carrier" :value="carrier" />
            </datalist>
          </label>
          <label class="field"><span>物流单号 *</span>
            <input v-model.trim="shipment.trackingNo" required maxlength="64" placeholder="填写本批物流单号" />
          </label>
        </div>
        <fieldset v-if="additional.length">
          <legend>本批加发 · {{ item.categoryName }} · {{ item.receivingWarehouseName }}</legend>
          <small class="muted">勾选一起发货的商品，共用本批物流信息。未勾选的商品不发货。</small>
          <p>含主商品共 {{ extraRows.length + 1 }} 行 · 本次发货 {{ Number(quantity) + extraQty }} 件</p>
          <SupplyPages ref="locator" :busy="busy" :rows="additional" v-slot="{ part, offset }">
            <div v-for="(row, i) in part" :key="row.item.id" class="extra">
              <label class="check">
                <input v-model="row.selected" type="checkbox" />
                <span>
                  {{ offset + i + 1 }}. {{ row.item.productName }} · {{ row.item.skuCode }} {{ row.item.specSummary }}
                  <small class="cell-sub">可发 {{ row.item.remainingQty }} 件 · 每箱 {{ row.item.packQty }} 件</small>
                </span>
              </label>
              <label class="field">
                <span>加发数量（件）</span>
                <input v-model.number="row.shippedQty" type="number" min="1" step="1" :max="row.item.remainingQty"
                  :disabled="!row.selected" required :aria-label="row.item.skuCode + ' 加发数量'" />
              </label>
            </div>
          </SupplyPages>
        </fieldset>
        <fieldset>
          <legend>本批发货照片（选填）</legend>
          <EvidencePhotos v-model="shipment.photoKeys" @busy="uploading = $event" />
        </fieldset>
        <label class="field"><span>发货备注</span><textarea v-model.trim="shipment.remark" maxlength="500" /></label>
      </template>
      <template v-else-if="entry && delivery">
        <dl class="facts">
          <dt>关联备货计划</dt><dd>{{ detail.plan.planNo }}</dd>
          <dt>本次验收仓库</dt><dd>{{ receivingNames.join('、') || '—' }}</dd>
          <dt>发货批次</dt><dd><CopyNumber :value="delivery.deliveryNo" /></dd>
          <dt>物流公司</dt><dd>{{ delivery.carrierName }}</dd>
          <dt>物流单号</dt><dd><CopyNumber :value="delivery.trackingNo" /></dd>
          <dt>发货日期</dt><dd>{{ delivery.shippedOn || '—' }}</dd>
          <dt>登记人</dt><dd>{{ delivery.createdByName || delivery.createdBy }}</dd>
          <template v-if="delivery.remark"><dt>发货备注</dt><dd>{{ delivery.remark }}</dd></template>
        </dl>
        <EvidencePhotos v-if="delivery.photoKeys?.length" :model-value="delivery.photoKeys" readonly />
        <small v-else class="muted">本批暂无发货照片</small>
        <div class="inline-note">
          默认将本批可验收的待验件全部填为合格。分次验收或拒收时请先调减合格件数，本次不验的行两项都填 0。
          仅合格件入库，优先补占收货仓的订单缺口，余量计入可用库存。
        </div>
        <SupplyPages ref="locator" :busy="busy" @range="updateRange" :rows="rows" v-slot="{ part, offset }">
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>序号</th><th>商品 / 类型</th><th>本批发货</th><th>已合格</th><th>已拒收</th><th>待验收</th>
                  <th>本次合格（件）</th><th>本次拒收（件）</th><th>入库仓库</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(r, i) in part" :key="r.deliveryItemId">
                  <td class="idx">{{ offset + i + 1 }}</td>
                  <td class="wrap-cell"><StockProduct v-if="r.line.item" :item="r.line.item" /><span class="cell-sub">{{ r.line.item?.categoryName }}</span></td>
                  <td><StockQuantity :qty="r.line.shippedQty" :pack="r.line.item?.packQty" /></td>
                  <td><StockQuantity :qty="r.line.qualifiedQty" :pack="r.line.item?.packQty" /></td>
                  <td><StockQuantity :qty="r.line.rejectedQty" :pack="r.line.item?.packQty" /></td>
                  <td><StockQuantity :qty="r.pendingQty" :pack="r.line.item?.packQty" /></td>
                  <td>
                    <label class="field"><input v-model.number="r.qualifiedQty" type="number" min="0" :max="r.pendingQty" step="1"
                      :aria-label="r.line.item?.skuCode + ' 本次合格（件）'" required :disabled="!r.enabled" /></label>
                  </td>
                  <td>
                    <label class="field"><input v-model.number="r.rejectedQty" type="number" min="0" :max="r.pendingQty" step="1"
                      :aria-label="r.line.item?.skuCode + ' 本次拒收（件）'" required :disabled="!r.enabled" /></label>
                  </td>
                  <td class="wrap-cell">{{ r.line.item?.receivingWarehouseName }}<span class="cell-sub">{{ r.line.item?.receivingAddress }}</span></td>
                </tr>
              </tbody>
            </table>
          </div>
        </SupplyPages>
        <p class="receipt-summary" role="status">全部页办理 {{ handling.length }} 行 · {{ receiptSummary(rows) }}</p>
        <label v-if="otherRows.length" class="inline-note">
          <input type="checkbox" v-model="confirmed" :disabled="busy" />
          我已核对并确认一并提交其他页的 {{ otherRows.length }} 行（含默认预填数量）。{{ receiptSummary(otherRows) }}
        </label>
        <label class="field"><span>验收备注 / 拒收原因{{ rejected ? ' *' : '' }}</span>
          <textarea v-model.trim="remark" rows="3" maxlength="500" :required="rejected" placeholder="有拒收时请填写原因" />
        </label>
        <StockReceiptHistory :history="entry.history" />
      </template>
      <div class="form-actions">
        <button type="button" class="btn" :disabled="busy || uploading" @click="emit('close')">
          {{ item ? '取消并返回采购' : '取消并返回批次' }}
        </button>
        <button class="btn btn-primary" :disabled="busy || uploading">{{ item ? '确认发货' : '确认本次验收' }}</button>
      </div>
    </form>
  </EditorDialog>
</template>

<style scoped>
.batch-dialog { width: min(1120px, calc(100% - 24px)); overflow-wrap: anywhere; }
.form-stack { grid-template-columns: minmax(0, 1fr); }
.facts { margin: 0; gap: 1px; padding: 1px; background: var(--line); border-radius: 10px; overflow: hidden; }
.facts dt, .facts dd { padding: 9px; background: var(--surface); font-size: 12px; }
.facts dt { background: var(--surface-2); }
@media (min-width: 780px) {
  .facts { grid-template-columns: 96px 1fr 96px 1fr; }
  .facts dd:nth-child(4n+2):last-child { grid-column: 2 / -1; }
}
td input[type="number"] { min-width: 98px; }
td input:disabled { opacity: .55; }
.form-grid { align-items: start; }
.receipt-summary { margin: 0; color: var(--brand-ink); font-weight: 600; }
fieldset { min-width: 0; }
.extra { display: grid; grid-template-columns: minmax(0, 1fr) 112px; align-items: center; gap: 12px;
  padding-top: 10px; margin-top: 10px; border-top: 1px solid var(--line); }
.extra .field input:disabled { opacity: .45; }
</style>
