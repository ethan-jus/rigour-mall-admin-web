<script setup lang="ts">
import BusinessDate from '../components/BusinessDate.vue'
import { computed, nextTick, onMounted, reactive, ref } from 'vue'
import { RowError, checkRows, type RowLocator } from '../api/rowError'
import { savePlan, type PlanDetail, type PlanLine } from '../api/stockPlans'
import { newRequestKey, activeSkus, listWarehouseOptions, type Sku, type WarehouseOption } from '../api/supply'
import { staff } from '../router'
import { useTask } from '../task'
import SupplyPages from '../components/SupplyPages.vue'
import EditorDialog from '../components/EditorDialog.vue'
import SkuPicker from '../components/SkuPicker.vue'
import ProductPhoto from '../components/ProductPhoto.vue'
import { pieces, saveIfCurrent, today } from './stockPlan'

const { original } = defineProps<{ original?: PlanDetail }>()
const emit = defineEmits<{ close: []; saved: [message: string]; invalidate: [message: string] }>()
const { busy, error, run } = useTask()
const plan = original?.plan
const rejected = plan?.status === 'REJECTED'
const requestKey = newRequestKey()
const form = reactive({
  planMonth: plan?.planMonth || today().slice(0, 7),
  warehouseId: plan?.warehouseId || '',
  deliveryAddress: plan?.deliveryAddress || '',
  remark: plan?.remark || '',
})
interface EditorLine extends PlanLine {
  sku?: Sku
  originalName?: string
  oldPackQty?: number
}
const rows = ref<EditorLine[]>([])
const locator = ref<RowLocator>()
const warehouses = ref<WarehouseOption[]>([])
const warehouse = (id?: string) => warehouses.value.find(w => w.id === id)
const selecting = ref(false)
const total = computed(() => rows.value.reduce((sum, row) => sum + (pieces(row) ?? 0), 0))
onMounted(() => run(async () => {
  const [options, skus] = await Promise.all([
    listWarehouseOptions('SUBMIT'),
    original ? activeSkus(original.items.map(item => item.skuId)) : [],
  ])
  warehouses.value = options
  rows.value = (original?.items || []).map(item => {
    const sku = skus.find(s => s.id === item.skuId)
    return {
      sku, skuId: item.skuId, originalName: item.productName, unitMode: item.unitMode, inputQty: item.inputQty,
      packQty: sku?.packQty ?? item.packQty, oldPackQty: item.packQty, expectedOn: item.expectedOn ?? '',
      receivingWarehouseId: item.receivingWarehouseId === plan?.warehouseId ? '' : item.receivingWarehouseId,
    }
  })
}))
function add(sku: Sku) {
  rows.value.push({
    sku, skuId: sku.id, packQty: sku.packQty, inputQty: 1, unitMode: 'PIECE', expectedOn: '', receivingWarehouseId: '',
  })
  void nextTick(() => locator.value?.reveal(rows.value.length - 1))
}
function save(event: SubmitEvent) {
  const submit = (event.submitter as HTMLButtonElement)?.value === 'submit'
  void run(async () => {
    if (!rows.value.length) throw new Error('请添加备货商品')
    if (!warehouse(form.warehouseId)) throw new Error('请核对商品和收货仓库')
    if (!form.deliveryAddress.trim()) throw new Error('请填写收货地址')
    const items = checkRows(locator.value, () => rows.value.map((row, index) => {
      if (!row.sku || (row.receivingWarehouseId && !warehouse(row.receivingWarehouseId))) {
        throw new RowError(index, '请核对商品和收货仓库')
      }
      if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(row.expectedOn)) throw new RowError(index, '请填写期望到货日')
      if (!pieces(row)) throw new RowError(index, '请检查输入数量和箱规，折合件数须为 1 至 2147483647 的整数')
      const { skuId, unitMode, inputQty, packQty, expectedOn, receivingWarehouseId } = row
      return { skuId, unitMode, inputQty, packQty, expectedOn, receivingWarehouseId: receivingWarehouseId || form.warehouseId }
    }))
    const change = savePlan({ ...form, items, submit }, requestKey, plan)
    if (!await saveIfCurrent(change, message => emit('invalidate', message))) return
    emit('saved', submit ? '备货计划已提交审批' : '已保存备货草稿')
  })
}
</script>

<template>
  <EditorDialog class="supply-dialog plan-editor" :eyebrow="plan ? 'EDIT RECORD' : 'CREATE RECORD'"
    description="带 * 的为必填项。提交审批时自动记录申请人和时间。"
    :title="rejected ? '修改并重新提交' : plan ? '编辑备货草稿' : '新增备货计划'" @close="!busy && emit('close')">
    <form class="form-stack" @submit.prevent="save">
      <div class="form-section-head">
        <span class="sec-no">1</span><h4>计划信息</h4>
        <small>选择收货仓库后自动带出地址，各商品可单独指定收货仓。</small>
      </div>
      <p v-if="rejected" class="inline-note">
        第 {{ plan?.revision }} 版驳回意见 · {{ original?.reviews.find(r => r.revision === plan?.revision)?.comment || '详见审批记录' }}
      </p>
      <div class="form-grid">
        <label class="field"><span>计划月份 *</span>
          <BusinessDate v-model="form.planMonth" type="month" min="1000-01" max="9999-12" required />
        </label>
        <label class="field"><span>收货仓库 *</span>
          <select v-model="form.warehouseId" required @change="form.deliveryAddress = warehouse(form.warehouseId)?.address || ''">
            <option value="" disabled>请选择收货仓库</option>
            <option v-for="w in warehouses" :key="w.id" :value="w.id">{{ w.name }}</option>
          </select>
        </label>
        <label class="field"><span>申请人 <small class="tag">自动生成</small></span><input :value="staff?.name" readonly /></label>
        <label class="field"><span>申请时间 <small class="tag">自动生成</small></span><input readonly :value="rejected ? '重新提交时更新' : '提交审批时自动记录'" /></label>
      </div>
      <p v-if="!busy && !error && !warehouses.length" class="inline-note">没有可提报的仓库，请联系管理员核对仓库和授权。</p>
      <label class="field"><span>本单收货地址 *</span>
        <input v-model.trim="form.deliveryAddress" required maxlength="512" placeholder="选择仓库后带出，可修改本单地址" />
      </label>
      <label class="field"><span>备注</span>
        <textarea v-model.trim="form.remark" maxlength="500" placeholder="备货依据、销售预测说明等" />
      </label>
      <div class="form-section-head">
        <span class="sec-no">2</span><h4>备货商品明细</h4><small>可添加多行，每种商品规格仅限一行。整箱按当前箱规换算。</small>
      </div>
      <p v-if="!rows.length" class="inline-note">选择商品规格，逐行填写数量和期望到货日。每行默认送到本单收货地址。</p>
      <SupplyPages v-else ref="locator" :busy="busy" :rows="rows" v-slot="{ part, offset }">
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>序号</th><th>商品 / 规格</th><th>商品编码</th><th>类型</th><th>单位方式</th><th>数量</th>
                <th>箱规</th><th>折合件数</th><th>期望到货日</th><th>实际收货仓 / 地址</th><th class="op-cell">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(r, index) in part" :key="r.skuId">
                <td class="idx">{{ offset + index + 1 }}</td>
                <td class="wrap-cell">
                  <div v-if="r.sku" class="product">
                    <ProductPhoto :src="r.sku.imageKey" :name="r.sku.productName" />
                    <div>
                      <b>{{ r.sku.productName }}</b>
                      <span class="cell-sub">{{ r.sku.skuCode }} {{ r.sku.specSummary }}</span>
                    </div>
                  </div>
                  <span v-else class="error">{{ r.originalName }} 已不可用，请移除后重选</span>
                </td>
                <td>{{ r.sku?.productCode }}</td>
                <td>{{ r.sku?.categoryName }}</td>
                <td><label class="field"><select v-model="r.unitMode" aria-label="单位方式">
                  <option value="PIECE">按件</option><option value="BOX">整箱</option>
                </select></label></td>
                <td><label class="field"><input v-model.number="r.inputQty" type="number" min="1" step="1" :max="r.unitMode === 'BOX' ? Math.floor(2147483647 / r.packQty) : 2147483647" required aria-label="备货数量" /></label></td>
                <td>
                  {{ r.packQty }} 件 / 箱
                  <span v-if="r.oldPackQty && r.oldPackQty !== r.packQty" class="chip chip-warn">原为 {{ r.oldPackQty }} 件 / 箱</span>
                </td>
                <td><b>{{ pieces(r) ?? '—' }}</b> 件</td>
                <td><label class="field"><BusinessDate v-model="r.expectedOn" min="1000-01-01" max="9999-12-31" required aria-label="期望到货日" /></label></td>
                <td class="wrap-cell">
                  <label class="field">
                    <select v-model="r.receivingWarehouseId" aria-label="实际收货仓">
                      <option value="">跟随计划仓</option>
                      <option v-for="w in warehouses" :key="w.id" :value="w.id">{{ w.name }}</option>
                    </select>
                    <small>{{ !r.receivingWarehouseId || r.receivingWarehouseId === form.warehouseId
                      ? form.deliveryAddress : warehouse(r.receivingWarehouseId)?.address || '请重新选择收货仓' }}</small>
                  </label>
                </td>
                <td class="op-cell"><button type="button" class="op-btn danger" :disabled="busy" @click="rows.splice(offset + index, 1)">移除</button></td>
              </tr>
            </tbody>
          </table>
        </div>
      </SupplyPages>
      <div class="button-row">
        <button type="button" class="btn btn-soft btn-sm" :disabled="busy || rows.length >= 100" @click="selecting = true">
          ＋ 添加备货商品
        </button>
        <small class="muted">已添加 {{ rows.length }} / 100 项 · 折合 {{ total }} 件</small>
      </div>
      <div class="form-actions">
        <button type="button" class="btn" :disabled="busy" @click="emit('close')">取消</button>
        <button v-if="!rejected" value="draft" class="btn" :disabled="busy || !rows.length">保存草稿</button>
        <button value="submit" class="btn btn-primary" :disabled="busy || !rows.length">{{ rejected ? '重新提交审批' : '提交审批' }}</button>
      </div>
    </form>
  </EditorDialog>
  <SkuPicker v-if="selecting" title="选择备货商品" :selected="rows.map(row => row.skuId)" @add="add" @close="selecting = false" />
</template>

<style scoped>
.plan-editor { width: min(1120px, calc(100% - 24px)); }
.form-stack { grid-template-columns: minmax(0, 1fr); }
.form-section-head { margin-bottom: 0; flex-wrap: wrap; }
.product { display: flex; align-items: center; gap: 8px; overflow-wrap: anywhere; }
.field input[readonly] { color: var(--text-3); }
.data-table th, .data-table td { padding: 9px 7px; }
td input[type="number"] { width: 94px; }
td .field input, td .field select { height: 32px; }
.tag, .field input[readonly] { background: var(--brand-soft); }
.tag { color: var(--brand-ink); }
td select { min-width: 78px; }
</style>
