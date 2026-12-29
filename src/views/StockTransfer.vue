<script setup lang="ts">
import { computed, ref } from 'vue'
import { checkRows, type RowLocator } from '../api/rowError'
import {
  inspected, pending, pendingTotal, signTransfer, stockTime, transferStatus,
  type Inspection, type Transfer,
} from '../api/inventory'
import { newRequestKey, type Sku } from '../api/supply'
import type { Warehouse } from '../api/warehouses'
import { useTask } from '../task'
import SupplyPages from '../components/SupplyPages.vue'
import EditorDialog from '../components/EditorDialog.vue'
import EvidencePhotos from '../components/EvidencePhotos.vue'
import StockSku from './StockSku.vue'
import StockChecklist from './StockChecklist.vue'
import StockLogistics from './StockLogistics.vue'

const props = defineProps<{
  transfer: Transfer
  transfers: Transfer[]
  warehouse: Warehouse
  skus: Map<string, Sku>
  itemId?: string
  sign?: boolean
}>()
const emit = defineEmits<{ close: []; saved: [message: string] }>()
const { run, busy } = useTask()
const logistics = ref(false)
const mode = ref<'sign' | 'shortage'>()
const exceptions = ref(false)
const fields = computed(() => exceptions.value
  ? ['qualifiedQty', 'damagedQty', 'rejectedQty'] as const
  : ['qualifiedQty'] as const)
const requestKey = newRequestKey()
const photoKeys = ref<string[]>([])
const uploading = ref(false)
const { warehouse, transfer } = props
const can = (action: string) => warehouse.actions.includes('warehouseDetail.' + action)
const awaiting = transfer.items.filter(item =>
  (props.itemId === undefined || item.id === props.itemId) && pending(item) > 0)
const incoming = transfer.toWarehouseId === warehouse.id && awaiting.length > 0
const directSign = props.sign && incoming && can('sign')
const locator = ref<RowLocator>()
const rows = ref<Inspection[]>([])
const products = new Map(transfer.items.map((item) => [item.id, item]))
const sku = (itemId: string) => props.skus.get(products.get(itemId)!.skuId)
const remaining = (itemId: string) => pending(products.get(itemId)!)
const focused = props.itemId ? products.get(props.itemId) : undefined
const count = computed(() => rows.value.reduce((sum, row) => sum + inspected(row), 0))
const locked = computed(() => busy.value || uploading.value)

function start(action: 'sign' | 'shortage') {
  mode.value = action
  exceptions.value = false
  photoKeys.value = []
  rows.value = awaiting.map((item) => ({
    itemId: item.id, qualifiedQty: 0, damagedQty: 0, rejectedQty: 0, shortQty: 0, reason: '',
  }))
}
if (directSign) start('sign')
function cancel() {
  if (locked.value) return
  if (directSign) emit('close')
  else mode.value = undefined
}
function fill() {
  for (const line of rows.value) {
    line.qualifiedQty = Math.max(0, remaining(line.itemId) - line.damagedQty - line.rejectedQty)
  }
}
function save() {
  if (locked.value || !mode.value) return
  void run(async () => {
    await checkRows(locator.value, () => signTransfer(transfer, requestKey, rows.value, photoKeys.value))
    emit('saved', mode.value === 'sign' ? '签收已登记，合格件优先补占本仓订单缺口，余量计入可用库存' : '短少已确认，已核减目标仓在途数量')
  })
}
</script>
<template>
  <EditorDialog v-if="!mode && !logistics" class="transfer supply-dialog" :title="(incoming ? '待入库商品详情' : '调拨详情') + ' · ' + transfer.transferNo"
    :eyebrow="incoming ? 'INBOUND DETAIL' : 'TRANSFER DETAIL'"
    @close="!locked && emit('close')">
    <div class="form-stack">
      <div class="button-row">
        <StockSku v-if="focused" :id="focused.skuId" :sku="sku(focused.id)" photo detail />
        <b v-else>{{ transfer.fromName }} → {{ transfer.toName }}</b>
        <span class="chip chip-brand">{{ transferStatus[transfer.status] }}</span>
        <span>本单待收 {{ pendingTotal(transfer) }} 件</span>
      </div>
      <h3>商品与数量</h3>
      <SupplyPages :focus-index="transfer.items.findIndex(item => item.id === itemId)" :rows="transfer.items" v-slot="{ part, offset }">
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>序号</th><th>商品 / 规格</th><th>调出批次</th><th>箱规</th><th>转出</th><th>合格</th><th>破损</th><th>拒收</th><th>确认短少</th><th>待收</th></tr>
            </thead>
            <tbody>
              <tr v-for="(item, i) in part" :key="item.id" :class="{ highlight: item.id === itemId }">
                <td class="idx">{{ offset + i + 1 }}</td>
                <td class="wrap-cell">
                  <StockSku :id="item.skuId" :sku="sku(item.id)" photo detail />
                </td>
                <td>{{ item.lotId || '—' }}</td>
                <td>{{ item.packQty ? item.packQty + ' 件/箱' : '—' }}</td>
                <td>{{ item.shippedQty }}</td>
                <td>{{ item.qualifiedQty }}</td>
                <td>{{ item.damagedQty }}</td>
                <td>{{ item.rejectedQty }}</td>
                <td>{{ item.shortQty }}</td>
                <td><b>{{ pending(item) }}</b> 件</td>
              </tr>
            </tbody>
          </table>
        </div>
      </SupplyPages>
      <h3>调拨与收货信息</h3>
      <dl class="facts">
        <dt>调拨仓库</dt><dd>{{ transfer.fromName }} → {{ transfer.toName }}</dd>
        <dt>收货地址</dt><dd>{{ transfer.address || '—' }}</dd>
        <dt>转出时间</dt><dd>{{ stockTime(transfer.dispatchedAt) }}</dd>
        <dt>承运 / 单号</dt><dd>{{ transfer.carrierName }} · {{ transfer.trackingNo }}
          <button class="op-btn" @click="logistics = true">物流详情</button>
        </dd>
      </dl>
      <template v-if="can('export')">
        <h3>线下核货清单</h3>
        <StockChecklist :warehouse="warehouse" :transfer="transfer" :transfers="transfers" :skus="skus" />
      </template>
      <h3>{{ transfer.items.length > 1 ? '批量' : '' }}转出凭证</h3>
      <EvidencePhotos v-if="transfer.photoKeys?.length" :model-value="transfer.photoKeys" readonly />
      <span v-else class="muted">未上传转出凭证</span>
      <h3 v-if="transfer.receipts.length">收货记录</h3>
      <SupplyPages :rows="transfer.receipts" v-slot="{ part: records, offset: start }">
        <details v-for="(receipt, index) in records" :key="receipt.receiptNo">
          <summary>{{ start + index + 1 }}. {{ stockTime(receipt.receivedAt) }} · {{ receipt.receiptNo }} · {{ receipt.items.length }} 项</summary>
          <SupplyPages :rows="receipt.items" v-slot="{ part, offset }">
            <p v-for="(item, i) in part" :key="item.itemId" class="record">
              {{ offset + i + 1 }}. {{ sku(item.itemId)?.skuCode || item.itemId }} · 来源批次 {{ products.get(item.itemId)?.lotId || '—' }}
              · 合格 {{ item.qualifiedQty }} 件，破损 {{ item.damagedQty }} 件，
              拒收 {{ item.rejectedQty }} 件，短少 {{ item.shortQty }} 件
              <span v-if="item.reason"> · {{ item.reason }}</span>
            </p>
          </SupplyPages>
          <EvidencePhotos v-if="receipt.photoKeys?.length" :model-value="receipt.photoKeys" readonly />
        </details>
      </SupplyPages>
      <div class="form-actions">
        <small v-if="incoming">{{ focused ? '仅办理高亮行，整单办理请从调拨记录进入。' : '请先核对商品和数量，再办理本单签收。' }}</small>
        <button class="btn" :disabled="locked" @click="emit('close')">关闭</button>
        <template v-if="incoming">
          <details v-if="can('shortage')">
            <summary>异常处理</summary>
            <button class="btn btn-danger" :disabled="locked" @click="start('shortage')">确认调拨短少</button>
          </details>
          <button v-if="can('sign')" class="btn btn-primary" :disabled="locked" @click="start('sign')">调拨收货</button>
        </template>
      </div>
    </div>
  </EditorDialog>
  <StockLogistics v-if="logistics" :no="transfer.transferNo" :from-name="transfer.fromName" :to-name="transfer.toName"
    :address="transfer.address" :carrier-name="transfer.carrierName" :tracking-no="transfer.trackingNo"
    :dispatched-at="transfer.dispatchedAt" :receipts="transfer.receipts" :status-label="transferStatus[transfer.status]" @close="logistics = false" />
  <EditorDialog v-if="mode" class="transfer supply-dialog" :title="(mode === 'sign' ? '调拨收货' : '确认调拨短少') + ' · ' + transfer.transferNo"
    :eyebrow="mode === 'sign' ? 'INBOUND RECEIPT' : 'SHORTAGE CONFIRMATION'"
    @close="cancel">
    <form class="form-stack" @submit.prevent="save">
      <div class="button-row">
        <b>{{ transfer.fromName }} → {{ transfer.toName }}</b>
        <span>{{ transfer.carrierName }} · {{ transfer.trackingNo }}</span>
        <span v-if="focused" class="chip chip-warn">本行待收 {{ pending(focused) }} 件</span>
        <span v-else class="chip chip-warn">本单待收 {{ pendingTotal(transfer) }} 件</span>
      </div>
      <div v-if="mode === 'sign'" class="button-row">
        <b>本次收货（件）</b>
        <button class="btn btn-sm btn-soft" type="button" :disabled="locked || count > 0" @click="fill">
          {{ focused ? '本行全部收货' : '全部收货（共 ' + rows.length + ' 行）' }}
        </button>
        <button v-if="!exceptions" class="btn btn-sm" type="button" :disabled="locked" @click="exceptions = true">异常登记</button>
        <span class="muted">部分收货请填写实际合格件数，未到部分继续在途。仅合格件入库，优先补占订单缺口。</span>
        <span v-if="exceptions" class="muted">破损、拒收会核减在途，请从合格件数中扣除。最终短少请到调拨详情的「异常处理」登记。</span>
      </div>
      <p v-else class="error">仅登记已核实的最终短少。确认后会核减在途件数，仍可能送达的商品请保持待收。</p>
      <SupplyPages ref="locator" :busy="locked" :rows="rows" v-slot="{ part, offset }">
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>序号</th><th>商品 / 批次</th><th>待收</th>
                <template v-if="mode === 'sign'">
                  <th>本次合格</th>
                  <template v-if="exceptions"><th>破损</th><th>拒收</th></template>
                </template>
                <th v-else>确认短少</th>
                <th>办理后待收</th><th v-if="exceptions || mode === 'shortage'">差异原因</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, i) in part" :key="row.itemId" :class="{ highlight: row.itemId === itemId }">
                <td class="idx">{{ offset + i + 1 }}</td>
                <td class="wrap-cell">
                  <StockSku :id="products.get(row.itemId)!.skuId" :sku="sku(row.itemId)" photo />
                  <span class="cell-sub">批次 {{ products.get(row.itemId)?.lotId }}</span>
                </td>
                <td>{{ remaining(row.itemId) }}</td>
                <template v-if="mode === 'sign'">
                  <td v-for="field in fields" :key="field">
                    <label class="field">
                      <input v-model.number="row[field]" type="number" required min="0" step="1" :max="remaining(row.itemId)"
                        :aria-label="({ qualifiedQty: '合格件数', damagedQty: '破损件数', rejectedQty: '拒收件数' })[field]" />
                    </label>
                  </td>
                </template>
                <td v-else><label class="field">
                  <input v-model.number="row.shortQty" type="number" min="0" required step="1" :max="remaining(row.itemId)" aria-label="确认短少件数" />
                </label></td>
                <td>{{ remaining(row.itemId) - inspected(row) }}</td>
                <td v-if="exceptions || mode === 'shortage'"><label class="field">
                  <input v-model.trim="row.reason" maxlength="500" :required="row.damagedQty + row.rejectedQty + row.shortQty > 0"
                    aria-label="差异原因" placeholder="有差异时必填" />
                </label></td>
              </tr>
            </tbody>
          </table>
        </div>
      </SupplyPages>
      <fieldset :disabled="busy">
        <legend>核货凭证</legend>
        <EvidencePhotos v-model="photoKeys" @busy="uploading = $event" />
      </fieldset>
      <div class="form-actions">
        <button type="button" class="btn" :disabled="locked" @click="cancel">取消</button>
        <button class="btn btn-primary" :disabled="locked || !count">
          {{ mode === 'sign' ? '确认收货' : '确认最终短少' }}（{{ count }} 件）
        </button>
      </div>
    </form>
  </EditorDialog>
</template>
<style scoped>
.transfer { width: min(1020px, 100% - 24px); }
.form-stack { grid-template-columns: minmax(0, 1fr); }
.facts { gap: 6px; margin: 0; }
h3 { font-size: 14px; margin: 6px 0 0; }
.highlight { background: var(--brand-soft); }
@media (min-width: 800px) { .facts { grid-template-columns: 88px minmax(0, 1fr) 88px minmax(0, 1fr); } }
.data-table { min-width: 720px; }
.button-row button { margin-left: auto; }
td input[type=number] { width: 82px; }
td input:not([type]) { width: 150px; }
summary { cursor: pointer; color: var(--brand-ink); }
.record { font-size: 12px; overflow-wrap: anywhere; }
</style>
