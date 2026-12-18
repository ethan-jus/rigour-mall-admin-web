<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { checkRows, type RowLocator } from '../api/rowError'
import {
  currentPrice, downloadReceiptTemplate, duplicateReceiptRows, previewReceipt, receiptLines, receiptQty, receiveStock,
  type Lot, type ReceiptPreview,
} from '../api/inventory'
import { newRequestKey, type Sku } from '../api/supply'
import { useTask } from '../task'
import SupplyPages from '../components/SupplyPages.vue'
import EditorDialog from '../components/EditorDialog.vue'
import SkuPicker from '../components/SkuPicker.vue'
import StockSku from './StockSku.vue'

const props = defineProps<{ warehouseId: string; warehouseName: string; bulk: boolean; lots: Lot[] }>()
const emit = defineEmits<{ close: []; saved: [message: string] }>()
const { run, error, busy } = useTask()
const requestKey = newRequestKey()
const reason = ref('')
const locator = ref<RowLocator>()
let sequence = 0
const rows = ref<(ReceiptPreview & { rowKey: number })[]>([])
const selecting = ref(false)
const keyword = ref('')
const single = computed(() => !props.bulk && rows.value.length <= 1)
const line = computed(() => rows.value[0])
const sku = computed(() => line.value?.sku)
const duplicates = computed(() => duplicateReceiptRows(rows.value))
function skipDuplicates() {
  rows.value = rows.value.filter((_, i) => !duplicates.value.has(i))
}
const filename = ref('')
const total = computed(() => rows.value.reduce((n, row) => n + receiptQty(row), 0))

function add(sku: Sku) {
  const previous = props.lots.find(lot => lot.skuId === sku.id)
  rows.value.push({ rowKey: ++sequence, sku, inputUnit: previous?.inputUnit ?? 'PIECE', inputQty: 1 })
  keyword.value = ''
  void nextTick(() => locator.value?.reveal(rows.value.length - 1))
}
function remove(index: number) {
  rows.value.splice(index, 1)
}
function selectFile(event: Event) {
  const input = event.target as HTMLInputElement
  importFile(input.files)
  input.value = ''
}
function importFile(files?: FileList | null) {
  if (!files?.length || busy.value) return
  rows.value = []
  if (files.length > 1) {
    filename.value = ''
    error.value = '请每次选择一个文件'
    return
  }
  const file = files[0]
  filename.value = file.name
  void run(async () => {
    const preview = await previewReceipt(props.warehouseId, file)
    rows.value = preview.map(row => ({ ...row, rowKey: ++sequence }))
  })
}
function save() {
  void run(async () => {
    const lines = checkRows(locator.value, () => receiptLines(rows.value))
    await receiveStock(props.warehouseId, requestKey, lines, reason.value)
    emit('saved', '已入库 ' + total.value + ' 件，可在入库批次中查看来源')
  })
}
</script>
<template>
  <EditorDialog class="receipt supply-dialog" :class="{ compact: bulk && !rows.length }"
    :description="bulk ? undefined : '按商品名称或编码选择规格，按件或整箱录入。确认后生成库存台账记录。'"
    :title="(bulk ? '批量导入入库商品' : '新增入库商品') + ' · ' + warehouseName"
    :eyebrow="bulk ? 'BATCH IMPORT' : 'STOCK IN'"
    @close="!busy && emit('close')">
    <div class="form-stack">
      <template v-if="bulk">
        <p class="inline-note">
          按模板填写 SKU 编码、单位（件或箱）和数量，支持 XLSX、XLS 和 UTF-8 CSV，最多 500 行、1 MiB。
          上传后先预览，确认时逐行新增批次，任一行失败整单不入账。
        </p>
        <label class="drop-area" @dragover.prevent @drop.prevent="importFile($event.dataTransfer?.files)">
          <b>{{ filename || '＋ 点击选择或拖入文件' }}</b>
          <span>{{ filename ? '点击或拖入文件重新预览' : '.xlsx / .xls / .csv' }}</span>
          <input type="file" accept=".xlsx,.xls,.csv" aria-label="选择入库文件" :disabled="busy"
            @change="selectFile" />
        </label>
        <div class="button-row">
          <button type="button" class="btn btn-soft" :disabled="busy" @click="run(() => downloadReceiptTemplate(warehouseId), '入库商品模板已下载')">
            下载入库商品模板
          </button>
          <span>仅新增批次，保留已有库存记录</span>
        </div>
        <div v-if="duplicates.size" class="inline-note" role="status">
          文件内有 {{ duplicates.size }} 行与前面明细的 SKU、单位和数量相同，确认后将分别入库。
          <button type="button" class="op-btn" :disabled="busy" @click="skipDuplicates">跳过重复行，保留首行</button>
        </div>
      </template>
      <p v-if="single" class="inline-note">
        选定规格后自动带出商品资料。优先沿用本仓该规格上次的入库单位，数量按所选单位填写。
      </p>
      <div class="button-row">
        <label v-if="single" class="field">
          <span>商品名称 *</span>
          <input v-if="!line" v-model.trim="keyword" type="search" maxlength="128" placeholder="输入商品名称或编码，按回车选规格"
            @keydown.enter.prevent="selecting = true" />
          <input v-else readonly :value="[sku.productName, sku.skuCode, sku.specSummary].filter(Boolean).join(' · ')" />
        </label>
        <button v-if="!bulk" class="btn btn-soft" type="button" :disabled="busy || rows.length >= 500" @click="selecting = true">
          ＋ 选择商品
        </button>
        <button v-if="single && line" type="button" class="op-btn danger" :disabled="busy" @click="remove(0)">移除</button>
        <span v-if="!single && rows.length">共 {{ rows.length }} 项 · 折合 <b>{{ total }}</b> 件</span>
      </div>
      <template v-if="single">
        <div class="form-grid">
          <label class="field"><span>商品编码</span><input readonly :value="sku?.productCode" placeholder="自动带出" /></label>
          <label class="field"><span>商品类型</span><input readonly :value="sku?.categoryName" placeholder="自动带出" /></label>
          <label class="field"><span>默认供应商</span>
            <input readonly :value="sku && (sku.supplierName || sku.supplierCode || '未设置')" placeholder="自动带出" />
          </label>
          <label class="field"><span>售卖价格</span>
            <input readonly :value="sku && currentPrice(sku)" placeholder="自动带出" />
          </label>
        </div>
        <section>
          <div class="form-section-head"><h4>单位与数量</h4><small>箱规以商品资料为准</small></div>
          <div class="form-grid">
            <label class="field"><span>单位方式</span>
              <select v-if="line" v-model="line.inputUnit" aria-label="入库单位" :disabled="busy">
                <option value="PIECE">单个（件）</option><option value="BOX">整箱</option>
              </select>
              <input v-else readonly placeholder="选择商品后自动匹配" />
            </label>
            <label class="field"><span>整箱换算</span>
              <input readonly :value="sku && ('1 箱 = ' + sku.packQty + ' 件')" placeholder="自动带出" />
            </label>
            <label class="field"><span>数量（{{ line?.inputUnit === 'BOX' ? '箱' : '件' }}）</span>
              <input v-if="line" v-model.number="line.inputQty" type="number" form="stock-receipt" min="1" step="1" required
                :max="Math.floor(2147483647 / (line.inputUnit === 'BOX' ? sku.packQty : 1))" aria-label="入库数量" :disabled="busy" />
              <input v-else readonly placeholder="请先选择商品" />
            </label>
            <div class="inline-note conversion">折合库存　<b>{{ total }}</b> 件</div>
          </div>
        </section>
      </template>
      <template v-else-if="rows.length">
        <SupplyPages ref="locator" :busy="busy" :rows="rows" v-slot="{ part, offset: start }">
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr><th>序号</th><th>商品资料 / 规格</th><th>整箱换算</th><th>单位方式</th><th>数量</th><th>折合件数</th><th class="op-cell">操作</th></tr>
              </thead>
              <tbody>
                <tr v-for="(row, index) in part" :key="row.rowKey">
                  <td class="idx">{{ start + index + 1 }}<span v-if="duplicates.has(start + index)" class="cell-sub">重复</span></td>
                  <td class="wrap-cell"><StockSku :id="row.sku.id" :sku="row.sku" photo detail /></td>
                  <td>1 箱 = {{ row.sku.packQty }} 件</td>
                  <td><label class="field">
                    <select v-model="row.inputUnit" aria-label="入库单位" :disabled="busy">
                      <option value="PIECE">按件</option><option value="BOX">整箱</option>
                    </select>
                  </label></td>
                  <td><label class="field">
                    <input v-model.number="row.inputQty" type="number" required min="1" form="stock-receipt"
                      :max="Math.floor(2147483647 / (row.inputUnit === 'BOX' ? row.sku.packQty : 1))"
                      step="1" aria-label="入库数量" :disabled="busy" />
                  </label></td>
                  <td><b>{{ receiptQty(row) }}</b> 件</td>
                  <td class="op-cell"><button type="button" class="op-btn danger" :disabled="busy" @click="remove(start + index)">移除</button></td>
                </tr>
              </tbody>
            </table>
          </div>
        </SupplyPages>
      </template>
      <label v-if="!bulk || rows.length" class="field">
        <span>入库说明</span><textarea v-model.trim="reason" maxlength="500" placeholder="如盘点补录、期初库存" :disabled="busy" />
        <small>入库后优先补占本仓订单缺口，余量计入可用库存。</small>
      </label>
      <form id="stock-receipt" class="form-actions" @submit.prevent="save">
        <button type="button" class="btn" :disabled="busy" @click="emit('close')">取消</button>
        <button class="btn btn-primary" :disabled="busy || !rows.length">确认入库</button>
      </form>
    </div>
  </EditorDialog>
  <SkuPicker v-if="selecting" title="选择入库商品" :search-term="keyword" :selected="rows.map((r) => r.sku.id)" :limit="500"
    @close="selecting = false" @add="add" />
</template>
<style scoped>
.receipt { width: min(950px, 100% - 24px); }
.receipt .table-wrap { max-height: 50vh; }
.form-stack { grid-template-columns: minmax(0, 1fr); }
.data-table { min-width: 740px; }
td .field { min-width: 0; }
td select { min-width: 72px; }
td input { width: 102px; }
.compact { width: min(485px, 100% - 24px); }
.button-row { align-items: flex-end; }
.button-row .field { flex: 1; }
.drop-area { position: relative; overflow: hidden; display: grid; justify-items: center; gap: 7px; padding: 18px;
  border: 1px dashed var(--brand); border-radius: 10px; background: var(--surface-2); color: var(--brand-ink);
  overflow-wrap: anywhere; font-size: 12px; }
.field input[readonly] { background: var(--brand-soft); }
.conversion { align-self: end; }
@media (max-width: 600px) { .form-grid { grid-template-columns: 1fr; } }
.drop-area:focus-within { outline: 2px solid var(--brand); }
input[type=file] { position: absolute; inset: 0; width: 100%; opacity: 0; cursor: pointer; }
.button-row { overflow-wrap: anywhere; }
</style>
