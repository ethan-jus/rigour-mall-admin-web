<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import type { RowLocator } from '../api/rowError'
import { adjustLot, sendTransfer, sourceNames, stockTime, type Balance, type Lot } from '../api/inventory'
import { listCarriers, listWarehouseOptions, newRequestKey, type Sku, type WarehouseOption } from '../api/supply'
import { useTask } from '../task'
import SupplyPages from '../components/SupplyPages.vue'
import EditorDialog from '../components/EditorDialog.vue'
import EvidencePhotos from '../components/EvidencePhotos.vue'
import StockSku from './StockSku.vue'

const props = defineProps<{
  warehouseId: string
  warehouseName: string
  adjust: boolean
  lots: Lot[]
  skus: Map<string, Sku>
  balances: Balance[]
}>()
const emit = defineEmits<{ close: []; saved: [message: string] }>()
const { busy, error, run } = useTask()
const requestKey = newRequestKey()
const options = ref<WarehouseOption[]>([])
const targetWarehouseId = ref('')
const carriers = ref<string[]>([])
const carrierName = ref('')
const trackingNo = ref('')
const reason = ref('')
const photoKeys = ref<string[]>([])
const uploading = ref(false)
const lot = props.lots[0]
const title = props.adjust ? '库存更正' : props.lots.length > 1 ? '批量调拨出库' : '调拨出库'
const available = new Map(props.balances.map((item) => [item.skuId, item.availableQty]))
const rows = reactive(props.lots.map((item) => {
  const limit = Math.min(available.get(item.skuId) ?? 0, item.remainingQty)
  return { item, limit, qty: props.adjust ? 0 : limit }
}))
const total = computed(() => rows.reduce((sum, line) => sum + Number(line.qty), 0))
const locator = ref<RowLocator>()
const lineError = computed(() => {
  if (props.adjust) return
  const left = new Map(available)
  for (const [index, { item, limit, qty }] of rows.entries()) {
    if (!Number.isInteger(qty) || qty < 1 || qty > limit) return { index, message: '请核对转出件数与本批可用量。' }
    const count = (left.get(item.skuId) ?? 0) - qty
    if (count < 0) return { index, message: '同一商品规格的合计转出量超过当前可用库存，请调整数量。' }
    left.set(item.skuId, count)
  }
})
const invalid = computed(() => {
  if (props.adjust) {
    if (!total.value) return '请填写变化件数，增加填正数，减少填负数。'
    if (total.value < -rows[0].limit) return '减少数量不能超过批次或该规格的可用库存。'
    return ''
  }
  if (!busy.value && !error.value && !options.value.length) return '没有可选的转入仓库，请核对目标仓状态与授权。'
  return ''
})
onMounted(() => {
  if (!props.adjust) void run(async () => {
    const [warehouses, names] = await Promise.all([listWarehouseOptions('TRANSFER'), listCarriers()])
    options.value = warehouses.filter((w) => w.id !== props.warehouseId)
    carriers.value = names
  })
})
function save() {
  if (invalid.value || uploading.value) return
  if (lineError.value) {
    locator.value?.reveal(lineError.value.index)
    return
  }
  void run(async () => {
    if (props.adjust) {
      if (!reason.value.trim()) throw new Error('请填写更正原因')
      await adjustLot(props.warehouseId, requestKey, lot, total.value, reason.value)
      emit('saved', '库存已更正，可在库存流水中查看原因')
      return
    }
    await sendTransfer(props.warehouseId, requestKey, {
      targetWarehouseId: targetWarehouseId.value, carrierName: carrierName.value,
      trackingNo: trackingNo.value, photoKeys: photoKeys.value,
      items: rows.map(({ item, qty }) => ({ lotId: item.id, version: item.version, qty })),
    })
    emit('saved', '已转出 ' + total.value + ' 件，目标仓签收前计入在途')
  })
}
</script>
<template>
  <EditorDialog class="stock-action supply-dialog" :title="title + ' · ' + warehouseName"
    :eyebrow="adjust ? 'STOCK ADJUSTMENT' : lots.length > 1 ? 'BULK TRANSFER' : 'STOCK TRANSFER'"
    @close="!busy && !uploading && emit('close')">
    <form class="form-stack" @submit.prevent="save">
      <div class="button-row">
        <strong>{{ warehouseName }}</strong>
        <span v-if="rows.length > 1" class="chip chip-brand">共 {{ rows.length }} 批 · 合计 {{ total }} 件</span>
        <template v-else>
          <span class="chip" :class="lot.remainingQty ? 'chip-success' : 'chip-muted'">{{ lot.remainingQty ? '在库' : '暂无可用' }}</span>
          <span>{{ stockTime(lot.receivedAt) }} 入库 · {{ lot.inputQty }} {{ lot.inputUnit === 'BOX' ? '箱' : '件' }}</span>
        </template>
      </div>
      <SupplyPages ref="locator" :busy="busy" :rows="rows" v-slot="{ part, offset }">
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>序号</th><th>商品 / 规格</th><th>来源批次</th><th>批次可用</th><th>该规格可用</th>
                <th>{{ adjust ? '更正件数' : '转出件数' }} *</th>
                <th>{{ adjust && total > 0 ? '补占前可用' : '操作后可用' }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(line, i) in part" :key="line.item.id">
                <td class="idx">{{ offset + i + 1 }}</td>
                <td class="wrap-cell">
                  <StockSku :id="line.item.skuId" :sku="skus.get(line.item.skuId)" photo detail />
                </td>
                <td>{{ line.item.id }} · {{ sourceNames[line.item.sourceType] || line.item.sourceType }}
                  <span class="cell-sub">{{ line.item.sourceNo }} · {{ line.item.packQty }} 件/箱</span>
                </td>
                <td>{{ line.item.remainingQty }} 件</td>
                <td>{{ available.get(line.item.skuId) ?? 0 }} 件</td>
                <td>
                  <label class="field">
                    <input v-model.number="line.qty" type="number" step="1" required :disabled="busy"
                      :aria-label="adjust ? '更正件数' : '转出件数'" :min="adjust ? -line.limit : 1"
                      :max="adjust ? 2147483647 - line.item.remainingQty : line.limit" />
                  </label>
                </td>
                <td><b>{{ line.item.remainingQty + (adjust ? Number(line.qty) : -line.qty) }}</b> 件</td>
              </tr>
            </tbody>
          </table>
        </div>
      </SupplyPages>
      <p v-if="adjust && total > 0" class="inline-note">新增库存优先补占本仓订单缺口，实际可用件数以刷新后的库存为准。</p>
      <label v-if="adjust" class="field">
        <span>更正原因 *</span>
        <textarea v-model.trim="reason" required maxlength="500" placeholder="请写明盘点依据和实际差异" :disabled="busy" />
        <small>更正只调整库存件数，原始商品资料和入库数量保留，更正原因记入流水。</small>
      </label>
      <template v-else>
        <p class="inline-note">共 {{ rows.length }} 批 · 合计 {{ total }} 件。本单共用一个运单，确认后源仓立即扣减，目标仓待签收。</p>
        <label class="field">
          <span>转入仓库 *</span>
          <select v-model="targetWarehouseId" required :disabled="busy">
            <option value="">请选择转入仓库</option>
            <option v-for="w in options" :key="w.id" :value="w.id">{{ w.name }}</option>
          </select>
          <small>{{ options.find((w) => w.id === targetWarehouseId)?.address }}</small>
        </label>
        <div class="form-grid">
          <label class="field">
            <span>承运商 *</span>
            <select v-if="carriers.length" v-model="carrierName" required :disabled="busy">
              <option value="">请选择承运商</option>
              <option v-for="name in carriers" :key="name">{{ name }}</option>
            </select>
            <input v-else v-model.trim="carrierName" required maxlength="80" placeholder="输入承运商名称" :disabled="busy" />
          </label>
          <label class="field">
            <span>运单号 *</span><input v-model.trim="trackingNo" required maxlength="64" pattern="\S+" title="运单号不能包含空格" />
          </label>
        </div>
        <fieldset :disabled="busy">
          <legend>转出凭证（选填，本单共用）</legend>
          <EvidencePhotos v-model="photoKeys" @busy="uploading = $event" />
        </fieldset>
      </template>
      <p v-if="lineError" class="inline-note">
        第 {{ lineError.index + 1 }} 行{{ lineError.message }}
        <button type="button" class="op-btn" @click="locator?.reveal(lineError.index)">定位</button>
      </p>
      <p v-if="invalid" class="inline-note">{{ invalid }}</p>
      <div class="form-actions">
        <button type="button" class="btn" :disabled="busy || uploading" @click="emit('close')">取消</button>
        <button class="btn btn-primary" :disabled="busy || uploading || !!invalid">{{ adjust ? '确认更正' : '确认转出' }}</button>
      </div>
    </form>
  </EditorDialog>
</template>
<style scoped>
.stock-action { width: min(1020px, 100% - 24px); }
.form-stack { grid-template-columns: minmax(0, 1fr); }
.data-table { min-width: 700px; }
td input { width: 110px; }
td .field { min-width: 0; }
</style>
