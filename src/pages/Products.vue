<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { matchedCategory, commonMinimum, supplySkus } from '../views/productForm'
import { categoryOptions, type CategoryOption } from '../api/categories'
import { choices, dictLabel, loadDicts, type DictMap } from '../api/dicts'
import {
  deleteProduct,
  getProductDetail,
  listProducts,
  masterStatusLabels,
  matchingSuppliers,
  productStock,
  simpleProductOptions,
  type SimpleProductOption,
  productDictCodes,
  productSummary,
  saveProduct,
  updateProductStatus,
  type MasterStatus,
  type ProductDetail,
  type ProductDraft,
  type ProductFilters,
  type ProductItem,
  type ProductSummary,
} from '../api/products'
import { supplierOptions, type SupplierOption } from '../api/suppliers'
import { type Page } from '../api/system'
import { can, hasGlobalPermission, linkFor, router } from '../router'
import { useTask } from '../task'
import PageTitle from '../components/PageTitle.vue'
import { masterWorkbook } from '../api/workbook'
import MasterDelete from '../components/MasterDelete.vue'
import MasterBatch from '../components/MasterBatch.vue'
import MasterAudit from '../components/MasterAudit.vue'
import StatStrip from '../components/StatStrip.vue'
import Pager from '../components/Pager.vue'
import EditorDialog from '../components/EditorDialog.vue'
import MasterThumb from '../components/MasterThumb.vue'
import FileUpload from '../components/FileUpload.vue'

const { run, error, busy } = useTask()
const uploading = ref(false)
const canImport = computed(() => hasGlobalPermission('products') && hasGlobalPermission('products.create') && hasGlobalPermission('products.import'))
const canExport = computed(() => hasGlobalPermission('products') && hasGlobalPermission('products.export'))
const workbook = masterWorkbook('products', '商品列表')

const emptyFilters: ProductFilters = {
  keyword: '',
  categoryId: '',
  masterStatus: '',
  supplierId: '',
}
const filters = reactive<ProductFilters>({ ...emptyFilters })
const applied = ref<ProductFilters>({ ...emptyFilters })
const data = ref<Page<ProductItem>>({ items: [], page: 1, size: 10, total: 0 })
const summary = ref<ProductSummary>()
const categories = ref<CategoryOption[]>([])
const suppliers = ref<SupplierOption[]>([])
const matches = ref<SupplierOption[]>([])
const productChoices = ref<SimpleProductOption[]>([])
const stock = ref<Awaited<ReturnType<typeof productStock>>>(null)
const activeCategories = computed(() => categories.value.filter(c => c.enabled && c.published))
let matchRequest = 0

const matching = ref(false)
const minimum = ref<number | ''>(1)
const matchHint = computed(() => {
  if (!draft.name) return '请先选择商品，系统将自动匹配该商品对应的供货商。'
  if (matching.value) return '正在匹配供货商…'
  if (!matches.value.length) return '未找到可供应该商品的供货商。请先在供应商档案的「可供应商品信息」中维护，或调整搜索关键词。'
  return '已匹配 ' + matches.value.length + ' 家供货商（已去重）：' +
    matches.value.slice(0, 3).map(s => s.shortName || s.name).join('、') + (matches.value.length > 3 ? ' 等' : '') + '。'
})

async function matchName() {
  const request = ++matchRequest
  const name = draft.name.trim()
  matches.value = []
  draft.supplierId = ''
  const original = name === current.value?.name
  const hit = matchedCategory(name, productChoices.value, activeCategories.value)
  if (original) draft.categoryId = current.value!.categoryId
  else if (!name || hit || draft.categoryId === autoCategory) draft.categoryId = hit
  autoCategory = original ? draft.categoryId : hit
  matching.value = !!name
  if (!name) return
  try {
    const result = await matchingSuppliers(name, original ? current.value?.id : undefined)
    if (request !== matchRequest) return
    matches.value = result
    draft.supplierId = (original && current.value?.supplierId) || result[0]?.id || ''
  } catch (cause) {
    if (request === matchRequest) error.value = cause instanceof Error ? cause.message : '无法查询供货商'
  } finally {
    if (request === matchRequest) matching.value = false
  }
}

let autoCategory = ''
const dicts = ref<DictMap>({})

const detailTabs = ['基础信息', '规格单位信息', 'SPU 属性', 'SKU 规格', '供货信息', '合规信息', '其他', '系统自动生成字段']
const detailTab = ref(detailTabs[0])
const dialogMode = ref<'closed' | 'import' | 'view' | 'edit' | 'delete'>('closed')
const current = ref<ProductItem>()
const currentDetail = ref<ProductDetail>()

const saleUomOptions = computed(() => choices(dicts.value, 'sale_uom'))
function units(unit: string, aux: string | null, ratio: number) {
  const name = dictLabel(dicts.value, 'product_unit', unit)
  return aux ? `1 ${dictLabel(dicts.value, 'product_aux_unit', aux)} = ${ratio} ${name}` : name
}

const supplierNameMap = computed(() => {
  const map = new Map<string, string>()
  for (const s of suppliers.value) {
    map.set(s.id, s.shortName || s.name)
  }
  return map
})

function emptyDraft(): ProductDraft {
  return {
    code: '',
    name: '',
    shortName: '',
    categoryId: '',
    supplierId: '',
    brandName: '',
    description: '',
    imageKey: '',
    unitName: '',
    auxUnitName: '',
    boxRatio: 1,
    taxRate: '',
    needCert: false,
    leadTimeDays: null,
    tags: '',
    remark: '',
    masterStatus: 'DRAFT',
    enabled: false,
    attributes: [],
    skus: [
      {
        skuCode: '',
        specSummary: '',
        basePrice: 0,
        costPrice: null,
        piecesPerBox: 1,
        saleUom: saleUomOptions.value.find(o => o.code === 'PIECE')?.code ?? '',
        minSaleQty: 1,
        barcode: '',
        status: 'ENABLED',
      },
    ],
  }
}

const draft = reactive<ProductDraft>(emptyDraft())

const cards = computed(() => [
  { label: '商品数量', value: summary.value?.total, unit: '个', tone: 'violet', icon: '▣', foot: '全部 SPU' },
  { label: '可售商品', value: summary.value?.active, unit: '个', tone: 'green', icon: '↗', foot: '可发布上架' },
  { label: '停售商品', value: summary.value?.inactive, unit: '个', tone: 'orange', icon: '○', foot: '停售 / 草稿' },
  { jump: 'overview', label: '低库存预警', value: stock.value?.low, unit: '个', tone: 'red', icon: '⚠', foot: stock.value ? '低于 5 件需补货' : '暂无可查看的仓库' },
])

function selectCard(jump?: string) {
  if (jump) {
    const path = linkFor(jump)
    if (path) void router.push(path)
  } else void run(() => load(1))
}

function formatPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—'
  return '¥' + Number(val).toFixed(2)
}

function supplierLabel(supplierId: string | null): string {
  if (!supplierId) return '—'
  return supplierNameMap.value.get(supplierId) || `#${supplierId}`
}

function masterChipClass(status: MasterStatus) {
  if (status === 'ACTIVE') return 'chip-success'
  return 'chip-muted'
}

async function refreshReferences() {
  const [catList, supList, dictMap] = await Promise.all([
    categoryOptions(false),
    supplierOptions(),
    loadDicts(productDictCodes, true),
  ])
  categories.value = catList
  suppliers.value = supList
  dicts.value = dictMap
}

async function load(page = 1, updateFilters = false) {
  const params = { ...(updateFilters ? filters : applied.value) }
  const [rows, totals, inventory] = await Promise.all([
    listProducts(params, page, data.value.size),
    productSummary(),
    productStock(),
  ])
  stock.value = inventory
  data.value = rows
  summary.value = totals
  applied.value = params
}

function reset() {
  Object.assign(filters, emptyFilters)
  void run(() => load(1, true))
}

function openCreate() {
  void run(async () => {
    ++matchRequest
    matching.value = false
    autoCategory = ''
    minimum.value = 1
    matches.value = []
    await refreshReferences()
    productChoices.value = await simpleProductOptions()
    current.value = undefined
    currentDetail.value = undefined
    Object.assign(draft, emptyDraft())
    dialogMode.value = 'edit'
  })
}

function openEdit(item: ProductItem) {
  void run(async () => {
    const [, detail, inventory] = await Promise.all([refreshReferences(), getProductDetail(item.id), productStock()])
    stock.value = inventory
    ++matchRequest
    matching.value = false
    productChoices.value = await simpleProductOptions()
    const p = detail.product
    autoCategory = p.categoryId
    const active = detail.skus.filter(s => s.status === 'ENABLED')
    minimum.value = commonMinimum(active)
    matches.value = await matchingSuppliers(p.name, p.id)
    current.value = p
    currentDetail.value = detail
    Object.assign(draft, {
      code: p.code,
      name: p.name,
      shortName: p.shortName || '',
      categoryId: p.categoryId,
      supplierId: p.supplierId || '',
      brandName: p.brandName || '',
      description: p.description || '',
      imageKey: p.imageKey || '',
      unitName: p.unitName || '',
      auxUnitName: p.auxUnitName || '',
      boxRatio: p.boxRatio || 1,
      taxRate: p.taxRate || '',
      needCert: p.needCert,
      leadTimeDays: p.leadTimeDays,
      tags: p.tags || '',
      remark: p.remark || '',
      masterStatus: p.masterStatus,
      enabled: p.enabled,
      attributes: detail.attributes.map((a) => ({
        id: a.id,
        attrName: a.attrName,
        attrValue: a.attrValue,
        showFront: a.showFront,
        sortOrder: a.sortOrder,
      })),
      skus: active.map((s) => ({
        id: s.id,
        skuCode: s.skuCode,
        specSummary: s.specSummary,
        basePrice: Number(s.basePrice),
        costPrice: s.costPrice == null ? null : Number(s.costPrice),
        piecesPerBox: s.piecesPerBox,
        saleUom: s.saleUom,
        minSaleQty: s.minSaleQty || 1,
        barcode: s.barcode || '',
        status: s.status,
        version: s.version,
      })),
    })
    dialogMode.value = 'edit'
  })
}

function openView(item: ProductItem) {
  void run(async () => {
    const [, detail, inventory] = await Promise.all([refreshReferences(), getProductDetail(item.id), productStock()])
    stock.value = inventory
    currentDetail.value = { ...detail, skus: detail.skus.filter(s => s.status === 'ENABLED') }
    current.value = detail.product
    detailTab.value = detailTabs[0]
    dialogMode.value = 'view'
  })
}

function openDelete(item: ProductItem) {
  current.value = item
  dialogMode.value = 'delete'
}

function closeDialog() {
  if (busy.value || uploading.value) return
  ++matchRequest
  dialogMode.value = 'closed'
  current.value = undefined
  currentDetail.value = undefined
}

function addAttribute() {
  draft.attributes.push({
    attrName: '',
    attrValue: '',
    showFront: true,
    sortOrder: draft.attributes.length,
  })
}

function addSku() {
  draft.skus.push({
    skuCode: '',
    specSummary: '',
    basePrice: 0,
    costPrice: null,
    piecesPerBox: Math.max(1, draft.boxRatio || 1),
    saleUom: saleUomOptions.value.find(o => o.code === 'PIECE')?.code ?? '',
    minSaleQty: 1,
    barcode: '',
    status: 'ENABLED',
  })
}

function submitEdit() {
  if (uploading.value || matching.value) return
  if (!draft.categoryId) {
    error.value = '请选择所属品类'
    return
  }
  if (!draft.skus.some((s) => s.specSummary.trim())) {
    error.value = '请至少填写一条有效 SKU 规格'
    return
  }
  const editing = current.value
  void run(async () => {
    const skus = supplySkus(draft.skus, minimum.value, draft.boxRatio, editing?.boxRatio)
    await saveProduct({ ...draft, skus }, editing, dicts.value)
    dialogMode.value = 'closed'
    current.value = undefined
    if (editing) await load(data.value.page)
    else {
      Object.assign(filters, emptyFilters)
      await load(1, true)
    }
  }, editing ? '商品主档已更新' : '商品主档已创建')
}

function toggleEnabled(item: ProductItem) {
  const nextEnabled = !item.enabled
  void run(async () => {
    await updateProductStatus(item, nextEnabled)
    await load(data.value.page)
  }, nextEnabled ? '商品已启用' : '商品已停用')
}

function confirmDelete() {
  const target = current.value
  if (!target) return
  void run(async () => {
    await deleteProduct(target)
    dialogMode.value = 'closed'
    current.value = undefined
    const targetPage = data.value.items.length === 1 ? Math.max(1, data.value.page - 1) : data.value.page
    await load(targetPage)
  }, '商品主档已删除')
}

onMounted(() =>
  run(async () => {
    await Promise.all([refreshReferences(), load()])
  }),
)
</script>

<template>
  <PageTitle
    eyebrow="MODULE 06 · PRODUCT LIBRARY"
    title="商品列表"
    description="流程③：品类建档后在此添加商品（新增时选择所属品类），商品主数据（SPU / SKU）统一管理，启用后可在「商品管理 - 在售商品」中搜索选择并发布到小程序商城。"
  />
  <div class="stat-grid">
    <StatStrip v-for="card in cards" :key="card.label" style="display: contents" :cards="[card]"
      :on-select="card.jump && !linkFor(card.jump) ? undefined : () => selectCard(card.jump)" />
  </div>

  <section v-if="can('products.create')" class="panel supply-operations">
    <div class="supply-actions">
      <button v-if="canImport" class="btn" :disabled="busy" @click="run(() => workbook.template())"><span>⇩</span>下载商品模板</button>
      <button v-if="canImport" class="btn" :disabled="busy" @click="dialogMode = 'import'"><span>⇧</span>批量导入商品</button>
      <button v-if="can('products.create')" class="btn btn-primary" :disabled="busy" @click="openCreate">＋ 新增商品</button>
    </div>
  </section>

  <form class="panel filter-panel" @submit.prevent="run(() => load(1, true))">
    <div class="filter-row">
      <label class="field">
        <span>商品名称 / 编码</span>
        <input v-model.trim="filters.keyword" placeholder="请输入商品名称或编码" maxlength="80" />
      </label>
      <label class="field">
        <span>所属品类</span>
        <select v-model="filters.categoryId">
          <option value="">全部品类</option>
          <option v-for="c in categories" :key="c.id" :value="c.id">
            {{ c.name }}{{ !c.published ? '（待发布）' : '' }}
          </option>
        </select>
      </label>
      <label class="field">
        <span>商品状态</span>
        <select v-model="filters.masterStatus">
          <option value="">全部状态</option>
          <option value="ACTIVE">可售</option>
          <option value="DISCONTINUED">停售</option>
          <option value="DRAFT">草稿</option>
        </select>
      </label>
      <label class="field">
        <span>绑定供应商</span>
        <select v-model="filters.supplierId">
          <option value="">全部供应商</option>
          <option v-for="s in suppliers" :key="s.id" :value="s.id">{{ s.shortName || s.name }}</option>
        </select>
      </label>
      <div class="filter-actions">
        <button class="btn btn-primary" :disabled="busy">查询</button>
        <button class="btn" type="button" :disabled="busy" @click="reset">重置</button>
      </div>
    </div>
  </form>


  <section class="panel" :aria-busy="busy">
    <div class="panel-heading supply-heading">
      <h2>商品列表清单</h2>
      <div class="right">
        <span class="count-badge">共 {{ data.total }} 条</span>
        <button v-if="canExport" class="btn btn-sm" :disabled="busy" @click="run(() => workbook.export({ ...applied }))">导出列表</button>
      </div>
    </div>

    <div class="table-wrap">
      <table class="data-table master-list" style="--pin-right: 168px">
        <thead>
          <tr>
            <th style="width: 56px">序号</th>
            <th>效果图</th>
            <th>商品名称</th>
            <th>供应商名称</th>
            <th>商品成本价</th>
            <th>商品销售价</th>
            <th>主计量单位</th>
            <th>整箱换算</th>
            <th>库存</th>
            <th>启用状态</th>
            <th class="state-cell">商品状态</th>
            <th class="op-cell">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!data.items.length">
            <td colspan="12" class="empty-state">
              <span class="empty-icon">▣</span>
              暂无符合条件的数据，请调整筛选条件
            </td>
          </tr>
          <tr v-for="(item, idx) in data.items" :key="item.id">
            <td class="idx">{{ (data.page - 1) * data.size + idx + 1 }}</td>
            <td><MasterThumb :image-key="item.imageKey" :alt="item.name" fallback="◈" /></td>
            <td>
              <strong class="strong">{{ item.name }}</strong>
              <span class="cell-sub">{{ item.code }} · {{ item.categoryName || '未分类' }}</span>
            </td>
            <td>{{ item.supplierName || supplierLabel(item.supplierId) }}</td>
            <td class="money">{{ formatPrice(item.minCostPrice) }}</td>
            <td class="money">{{ formatPrice(item.minBasePrice) }}</td>
            <td>{{ dictLabel(dicts, 'product_unit', item.unitName) }}</td>
            <td>{{ item.auxUnitName ? units(item.unitName, item.auxUnitName, item.boxRatio) : '—' }}</td>
            <td :class="{ 'low-stock': (stock?.products.get(item.code) ?? 5) < 5 }">
              <strong>{{ stock?.products.get(item.code) ?? '—' }}</strong>
              <span v-if="(stock?.products.get(item.code) ?? 5) < 5"> ⚠</span>
            </td>
            <td>
              <span class="chip" :class="item.enabled ? 'chip-success' : 'chip-muted'">
                {{ item.enabled ? '启用' : '停用' }}
              </span>
            </td>
            <td class="state-cell">
              <span class="chip" :class="masterChipClass(item.masterStatus)">
                {{ masterStatusLabels[item.masterStatus] }}
              </span>
            </td>
            <td class="op-cell">
              <div class="op-group">
                <button class="op-btn" :disabled="busy" @click="openView(item)">查看</button>
                <button v-if="can('products.edit')" class="op-btn" :disabled="busy" @click="openEdit(item)">编辑</button>
                <button v-if="can('products.delete')" class="op-btn danger" :disabled="busy" @click="openDelete(item)">
                  删除
                </button>
                <button v-if="can('products.status')" class="op-btn muted" :disabled="busy" @click="toggleEnabled(item)">
                  {{ item.enabled ? '停用' : '启用' }}
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <Pager numbered :busy="busy" :page="data.page" :size="data.size" :total="data.total" @change="(p) => run(() => load(p))" />
  </section>

  <EditorDialog
    v-if="dialogMode === 'edit'"
    size="xl"
    :eyebrow="current ? 'EDIT RECORD' : 'CREATE RECORD'"
    :title="current ? '编辑 · 商品列表' : '新增 · 商品列表'"
    :description="current ? '修改后点击「保存修改」，列表即时更新。' : '带 * 为必填项，标注「自动生成」的字段由后台写入，无需录入。'"
    @close="closeDialog"
  >
    <form id="product-edit-form" @submit.prevent="submitEdit">
      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">1</span>
          <h4>基础信息</h4>
        </div>
        <div class="form-grid">
          <div class="form-item">
            <label>商品名称（搜索选择）<span class="req">*</span></label>
            <input v-model.trim="draft.name" required maxlength="128" type="search" list="product-choices"
              placeholder="输入或选择商品名称，自动匹配供货商" @input="matchName" />
            <datalist id="product-choices">
              <option v-for="p in productChoices" :key="p.id" :value="p.name">{{ p.code }}</option>
            </datalist>
          </div>
          <div class="form-item">
            <label>商品简称</label>
            <input v-model.trim="draft.shortName" maxlength="64" placeholder="便于列表、小票与移动端展示" />
          </div>
          <div class="form-item">
            <label>商品编码</label>
            <input
              v-model.trim="draft.code"
              :disabled="Boolean(current)"
              maxlength="64"
              placeholder="留空由后台自动生成"
            />
          </div>
          <div class="form-item">
            <label>所属品类<span class="req">*</span></label>
            <select v-model="draft.categoryId" required>
              <option value="">请选择所属品类</option>
              <option v-for="c in activeCategories" :key="c.id" :value="c.id">
                {{ c.name }}
              </option>
            </select>
          </div>
          <div class="form-item">
            <label>商品状态</label>
            <select v-model="draft.masterStatus" :disabled="!can('products.status')">
              <option value="ACTIVE">可售</option>
              <option value="DISCONTINUED">停售</option>
              <option value="DRAFT">草稿</option>
            </select>
          </div>
          <div class="form-item">
            <label>商品图片</label>
            <FileUpload @uploading="uploading = $event" v-model="draft.imageKey" :disabled="busy" purpose="image" />
          </div>
          <div class="form-item span-2">
            <label>商品描述</label>
            <textarea v-model.trim="draft.description" rows="2" maxlength="1000" placeholder="商品卖点、适用场景与规格说明" />
          </div>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">2</span>
          <h4>规格单位信息</h4>
        </div>
        <div class="form-grid">
          <div class="form-item">
            <label>主计量单位<span class="req">*</span></label>
            <select v-model="draft.unitName" required>
              <option value="">请选择主计量单位</option>
              <option v-for="u in choices(dicts, 'product_unit', draft.unitName)" :disabled="!u.enabled" :key="u.code" :value="u.code">{{ u.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>辅助计量单位</label>
            <select v-model="draft.auxUnitName">
              <option value="">不设置</option>
              <option v-for="u in choices(dicts, 'product_aux_unit', draft.auxUnitName)" :disabled="!u.enabled" :key="u.code" :value="u.code">{{ u.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>换算比例<span v-if="draft.auxUnitName && draft.unitName">（1 {{ dictLabel(dicts, 'product_aux_unit', draft.auxUnitName) }} = ? {{ dictLabel(dicts, 'product_unit', draft.unitName) }}）</span><span v-if="draft.auxUnitName" class="req">*</span></label>
            <input v-model.number="draft.boxRatio" :required="!!draft.auxUnitName" type="number" min="1" max="10000" />
          </div>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">3</span>
          <h4>SPU 属性（可多行添加）</h4>
        </div>
        <div class="sub-table-wrap">
          <table class="sub-table">
            <thead>
              <tr>
                <th>属性名称<span v-if="draft.attributes.length" class="req">*</span></th>
                <th>属性值<span v-if="draft.attributes.length" class="req">*</span></th>
                <th style="width: 120px">是否前台展示</th>
                <th style="width: 72px">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!draft.attributes.length">
                <td colspan="4" class="sub-empty">暂无属性参数</td>
              </tr>
              <tr v-for="(attr, i) in draft.attributes" :key="i">
                <td><input v-model.trim="attr.attrName" required placeholder="如：材质 / 型号" maxlength="64" /></td>
                <td><input v-model.trim="attr.attrValue" required placeholder="如：赛事级澳洲羊毛" maxlength="255" /></td>
                <td>
                  <select v-model="attr.showFront">
                    <option :value="true">是</option>
                    <option :value="false">否</option>
                  </select>
                </td>
                <td>
                  <button type="button" class="op-btn danger" @click="draft.attributes.splice(i, 1)">删除</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="sub-foot">
          <button type="button" class="btn btn-sm btn-soft" @click="addAttribute">＋ 添加属性</button>
          <span>共 {{ draft.attributes.length }} 条</span>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">4</span>
          <h4>SKU 规格（可多行添加）<span class="req">*</span></h4>
        </div>
        <div class="sub-table-wrap">
          <table class="sub-table">
            <thead>
              <tr>
                <th style="min-width: 180px">规格组合<span class="req">*</span></th>
                <th style="min-width: 120px">SKU 编码</th>
                <th style="width: 105px">成本价</th>
                <th style="width: 105px">销售价<span class="req">*</span></th>
                <th>库存</th>
                <th style="min-width: 110px">条码</th>
                <th style="width: 64px">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(sku, i) in draft.skus" :key="sku.id || i">
                <td><input v-model.trim="sku.specSummary" required placeholder="如：蓝色 / 6811 / 整张" maxlength="255" /></td>
                <td><input v-model.trim="sku.skuCode" :disabled="Boolean(sku.id)" placeholder="自动生成" maxlength="64" /></td>
                <td><input v-model.number="sku.costPrice" type="number" step="0.01" min="0" /></td>
                <td><input v-model.number="sku.basePrice" type="number" step="0.01" min="0.01" required /></td>
                <td>{{ sku.id ? stock?.skus.get(sku.skuCode) ?? '—' : '—' }}</td>
                <td><input v-model.trim="sku.barcode" placeholder="可选" maxlength="64" /></td>
                <td>
                  <button
                    v-if="draft.skus.length > 1 && (!sku.id || can('products.status'))"
                    type="button"
                    class="op-btn danger"
                    @click="draft.skus.splice(i, 1)"
                  >
                    删除
                  </button>
                  <span v-else class="muted">—</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="sub-foot">
          <button type="button" class="btn btn-sm btn-soft" @click="addSku">＋ 添加 SKU</button>
          <span>共 {{ draft.skus.length }} 条</span>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">5</span>
          <h4>供货信息</h4>
          <small>选择商品名称后自动查询可供应该商品的供货商并回填列表，切换或清空商品时同步刷新并清除旧数据。</small>
        </div>
        <div class="form-grid">
          <div class="form-item">
            <label>绑定供应商</label>
            <select v-model="draft.supplierId" :disabled="matching">
              <option value="">{{ !draft.name ? '请先选择商品' : matches.length ? '请选择供货商' : '未找到匹配供货商' }}</option>
              <option v-if="draft.supplierId && !matches.some(s => s.id === draft.supplierId)" :value="draft.supplierId" disabled>
                {{ current?.supplierName || supplierLabel(draft.supplierId) }}（历史绑定）
              </option>
              <option v-for="s in matches" :key="s.id" :value="s.id">
                {{ s.shortName || s.name }}
              </option>
            </select>
            <div class="inline-note" role="status">{{ matchHint }}</div>
          </div>
          <div class="form-item">
            <label for="product-minimum">最小起订量</label>
            <input id="product-minimum" v-model.number="minimum" type="number" min="1" max="10000"
              :placeholder="current && !commonMinimum(draft.skus) ? '各规格不同，留空保留原值' : ''" />
          </div>
          <div class="form-item">
            <label for="product-lead">交货周期</label>
            <input id="product-lead" v-model.number="draft.leadTimeDays" type="number" min="0" max="365" placeholder="如 7 天" />
            <span class="hint">如 7 天</span>
          </div>
        </div>
      </section>
      <section class="form-section">
        <div class="form-section-head"><span class="sec-no">6</span><h4>合规信息</h4></div>
        <div class="form-grid">
          <div class="form-item">
            <label>商品税率</label>
            <select v-model="draft.taxRate">
              <option value="">请选择</option>
              <option v-for="r in choices(dicts, 'tax_rate', draft.taxRate)" :disabled="!r.enabled" :key="r.code" :value="r.code">{{ r.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>是否需要资质</label>
            <select v-model="draft.needCert">
              <option :value="true">是</option>
              <option :value="false">否</option>
            </select>
          </div>
        </div>
      </section>
      <section class="form-section">
        <div class="form-section-head"><span class="sec-no">7</span><h4>其他</h4></div>
        <div class="form-grid">
          <div class="form-item span-2">
            <label>商品标签</label>
            <input v-model.trim="draft.tags" maxlength="255" placeholder="多个标签用逗号分隔" />
          </div>
          <div class="form-item span-2">
            <label>备注</label>
            <textarea v-model.trim="draft.remark" rows="2" maxlength="500" placeholder="内部备注说明" />
          </div>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">8</span>
          <h4>系统自动生成字段（页面不录入）</h4>
          <small>以下字段由后台自动写入，仅作展示，无需在页面填写。</small>
        </div>
        <MasterAudit :item="current" :skus="draft.skus" form />
      </section>

    </form>

    <template #footer>
      <span class="dialog-footer-hint">{{ current ? '记录 ID：' + current.id : '保存后自动写入列表第一行' }}</span>
      <button type="button" class="btn" :disabled="busy || uploading" @click="closeDialog">取消</button>
      <button type="submit" form="product-edit-form" class="btn btn-primary" :disabled="busy || uploading || matching">
        {{ busy ? '保存中…' : current ? '保存修改' : '保存' }}
      </button>
    </template>
  </EditorDialog>

  <EditorDialog
    v-if="dialogMode === 'view' && Boolean(currentDetail)"
    size="lg"
    eyebrow="RECORD DETAIL · 商品列表"
    :title="'查看 · ' + current?.name"
    @close="closeDialog"
  >
    <template v-if="currentDetail">
      <nav class="tabs master-tabs" aria-label="详情分组">
        <button v-for="label in detailTabs" :key="label" type="button" class="tab"
          :class="{ 'is-active': detailTab === label }" :aria-pressed="detailTab === label"
          @click="detailTab = label">{{ label }}</button>
      </nav>
      <section v-if="detailTab === '基础信息'" class="form-section">
        <dl class="detail-kv cols-3">
          <div><dt>商品名称（搜索选择）</dt><dd>{{ currentDetail.product.name }}</dd></div>
          <div><dt>商品简称</dt><dd>{{ currentDetail.product.shortName || '—' }}</dd></div>
          <div><dt>商品编码</dt><dd>{{ currentDetail.product.code }}</dd></div>
          <div><dt>所属品类</dt><dd>{{ currentDetail.product.categoryName || '—' }}</dd></div>
          <div><dt>商品状态</dt><dd><span class="chip" :class="masterChipClass(currentDetail.product.masterStatus)">{{ masterStatusLabels[currentDetail.product.masterStatus] }}</span></dd></div>
          <div><dt>商品图片</dt><dd><MasterThumb :image-key="currentDetail.product.imageKey" :alt="currentDetail.product.name" fallback="◈" large /></dd></div>
          <div class="full"><dt>商品描述</dt><dd>{{ currentDetail.product.description || '—' }}</dd></div>
        </dl>
      </section>
      <section v-if="detailTab === '规格单位信息'" class="form-section">
        <dl class="detail-kv cols-3">
          <div><dt>主计量单位</dt><dd>{{ dictLabel(dicts, 'product_unit', currentDetail.product.unitName) }}</dd></div>
          <div><dt>辅助计量单位</dt><dd>{{ dictLabel(dicts, 'product_aux_unit', currentDetail.product.auxUnitName) || '—' }}</dd></div>
          <div><dt>换算比例</dt><dd>{{ currentDetail.product.boxRatio }}</dd></div>
        </dl>
      </section>
      <template v-if="detailTab === 'SPU 属性'">
        <section v-if="currentDetail.attributes.length" class="form-section">
          <div class="panel-heading">
            <h2>SPU 属性（可多行添加）</h2>
            <span class="count-badge">共 {{ currentDetail.attributes.length }} 条</span>
          </div>
          <div class="sub-table-wrap">
            <table class="sub-table">
              <thead>
                <tr>
                  <th>属性名称</th>
                  <th>属性值</th>
                  <th>是否前台展示</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="a in currentDetail.attributes" :key="a.id">
                  <td><strong>{{ a.attrName }}</strong></td>
                  <td>{{ a.attrValue }}</td>
                  <td><span class="chip" :class="a.showFront ? 'chip-info' : 'chip-muted'">{{ a.showFront ? '是' : '否' }}</span></td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
        <p v-else class="empty-state">暂无SPU 属性</p>
      </template>
      <template v-if="detailTab === 'SKU 规格'">
        <section class="form-section">
          <div class="panel-heading">
            <h2>SKU 规格（可多行添加）</h2>
            <span class="count-badge">共 {{ currentDetail.skus.length }} 条</span>
          </div>
          <div class="sub-table-wrap">
            <table class="sub-table">
              <thead>
                <tr>
                  <th>规格组合</th>
                  <th>SKU 编码</th>
                  <th>成本价</th>
                  <th>销售价</th>
                  <th>库存</th>
                  <th>条码</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="s in currentDetail.skus" :key="s.id">
                  <td><strong>{{ s.specSummary }}</strong></td>
                  <td class="muted">{{ s.skuCode }}</td>
                  <td class="money">{{ formatPrice(s.costPrice) }}</td>
                  <td class="money">{{ formatPrice(s.basePrice) }}</td>
                  <td><strong :class="{ warning: (stock?.skus.get(s.skuCode) ?? 5) < 5 }">
                    {{ stock?.skus.get(s.skuCode) ?? '—' }}<span v-if="(stock?.skus.get(s.skuCode) ?? 5) < 5"> ⚠</span>
                  </strong></td>
                  <td class="muted">{{ s.barcode || '—' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </template>
      <section v-if="detailTab === '供货信息'" class="form-section">
        <div class="inline-note">选择商品名称后自动查询可供应该商品的供货商并回填列表，切换或清空商品时同步刷新并清除旧数据。</div>
        <dl class="detail-kv cols-3">
          <div><dt>绑定供应商</dt><dd>{{ currentDetail.product.supplierName || supplierLabel(currentDetail.product.supplierId) }}</dd></div>
          <div><dt>最小起订量</dt><dd>{{ commonMinimum(currentDetail.skus) || currentDetail.skus.map(s => s.specSummary + ' × ' + s.minSaleQty).join('、') }}</dd></div>
          <div><dt>交货周期</dt><dd>{{ currentDetail.product.leadTimeDays !== null ? `${currentDetail.product.leadTimeDays} 天` : '—' }}</dd></div>
        </dl>
      </section>
      <section v-if="detailTab === '合规信息'" class="form-section">
        <dl class="detail-kv cols-3">
          <div><dt>商品税率</dt><dd>{{ dictLabel(dicts, 'tax_rate', currentDetail.product.taxRate) || '—' }}</dd></div>
          <div><dt>是否需要资质</dt><dd><span class="chip" :class="currentDetail.product.needCert ? 'chip-info' : 'chip-muted'">{{ currentDetail.product.needCert ? '是' : '否' }}</span></dd></div>
        </dl>
      </section>
      <section v-if="detailTab === '其他'" class="form-section">
        <dl class="detail-kv cols-3">
          <div class="full"><dt>商品标签</dt><dd v-if="currentDetail.product.tags" class="tag-list">
            <span v-for="(tag, index) in currentDetail.product.tags.split(/[,，]/).filter(t => t.trim())" :key="index" class="tag">{{ tag.trim() }}</span>
          </dd><dd v-else>—</dd></div>
          <div class="full"><dt>备注</dt><dd>{{ currentDetail.product.remark || '—' }}</dd></div>
        </dl>
      </section>
      <section v-if="detailTab === '系统自动生成字段'" class="form-section">
        <MasterAudit :item="current" :skus="currentDetail.skus" />
      </section>
    </template>
    <template #footer>
      <span class="dialog-footer-hint">记录 ID：{{ current?.id }}</span>
      <button type="button" class="btn" @click="closeDialog">关闭</button>
      <button v-if="current && can('products.edit')" type="button" class="btn btn-primary"
        :disabled="busy" @click="openEdit(current)">编辑该记录</button>
    </template>
  </EditorDialog>

  <MasterDelete v-if="dialogMode === 'delete' && current" :name="current.name" :busy="busy"
    @close="closeDialog" @confirm="confirmDelete" />
  <MasterBatch v-if="dialogMode === 'import' && canImport" module="products" title="商品列表"
    @close="closeDialog" @imported="closeDialog(); reset()" />
</template>

<style scoped>
@import '../views/masterList.css';
.sub-foot { display: flex; align-items: center; gap: 10px; margin-top: 10px; font-size: 11px; color: var(--text-3); }
.warning { color: var(--danger); }
</style>
