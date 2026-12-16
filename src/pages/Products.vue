<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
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
  skuStatusLabels,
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
import { can } from '../router'
import { useTask } from '../task'
import PageTitle from '../components/PageTitle.vue'
import MasterBatch from '../components/MasterBatch.vue'
import MasterAudit from '../components/MasterAudit.vue'
import StatStrip from '../components/StatStrip.vue'
import Pager from '../components/Pager.vue'
import EditorDialog from '../components/EditorDialog.vue'
import MasterThumb from '../components/MasterThumb.vue'
import FileUpload from '../components/FileUpload.vue'

const { run, error, notice, busy } = useTask()
const uploading = ref(false)

const emptyFilters: ProductFilters = {
  keyword: '',
  categoryId: '',
  masterStatus: '',
  supplierId: '',
  enabled: '',
}
const filters = reactive<ProductFilters>({ ...emptyFilters })
const applied = ref<ProductFilters>({ ...emptyFilters })
const data = ref<Page<ProductItem>>({ items: [], page: 1, size: 20, total: 0 })
const summary = ref<ProductSummary>()
const categories = ref<CategoryOption[]>([])
const suppliers = ref<SupplierOption[]>([])
const matches = ref<SupplierOption[]>([])
const productChoices = ref<SimpleProductOption[]>([])
const stock = ref<Awaited<ReturnType<typeof productStock>>>(null)
const activeCategories = computed(() => categories.value.filter(c => c.enabled && c.published))
let matchRequest = 0

async function matchName() {
  const request = ++matchRequest
  matches.value = []
  draft.supplierId = ''
  if (!draft.name) return
  try {
    const result = await matchingSuppliers(draft.name, current.value?.id)
    if (request === matchRequest) matches.value = result
  } catch (cause) {
    if (request === matchRequest) error.value = cause instanceof Error ? cause.message : '无法查询供货商'
  }
}

function updateBoxRatio() {
  for (const sku of draft.skus) {
    if (!sku.id && !sku.customBox) sku.piecesPerBox = draft.boxRatio
  }
}
const dicts = ref<DictMap>({})

const detailTabs = ['基础信息', '规格单位信息', 'SPU 属性', 'SKU 规格', '供货信息', '合规信息', '其他', '系统自动生成字段']
const detailTab = ref(detailTabs[0])
const dialogMode = ref<'closed' | 'view' | 'edit' | 'delete'>('closed')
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

const saleUomLabelMap = computed(() => {
  const map = new Map<string, string>()
  for (const d of saleUomOptions.value) {
    map.set(d.code, d.label)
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
  { label: '商品数量', value: summary.value?.total, unit: '款', tone: 'violet', icon: '▣', foot: '全部建档 SPU' },
  { label: '可售商品', value: summary.value?.active, unit: '款', tone: 'green', icon: '↗', foot: '可供在售与备货选用' },
  { label: '停售 / 草稿商品', value: summary.value?.inactive, unit: '款', tone: 'orange', icon: '○', foot: '停售归档或未启用' },
  { label: '低库存预警', value: stock.value?.low, unit: '款', tone: 'red', icon: '⚠', foot: stock.value ? '授权仓库可用库存合计低于 5 件' : '暂无可查看的仓库' },
])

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
  if (status === 'DRAFT') return 'chip-warn'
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
    matches.value = []
    await refreshReferences()
    productChoices.value = await simpleProductOptions()
    current.value = undefined
    currentDetail.value = undefined
    Object.assign(draft, emptyDraft())
    error.value = ''
    dialogMode.value = 'edit'
  })
}

function openEdit(item: ProductItem) {
  void run(async () => {
    const [, detail] = await Promise.all([refreshReferences(), getProductDetail(item.id)])
    ++matchRequest
    const p = detail.product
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
      skus: detail.skus.map((s) => ({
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
    error.value = ''
    dialogMode.value = 'edit'
  })
}

function openView(item: ProductItem) {
  void run(async () => {
    const [, detail] = await Promise.all([refreshReferences(), getProductDetail(item.id)])
    currentDetail.value = detail
    current.value = detail.product
    detailTab.value = detailTabs[0]
    dialogMode.value = 'view'
  })
}

function openDelete(item: ProductItem) {
  current.value = item
  error.value = ''
  dialogMode.value = 'delete'
}

function closeDialog() {
  if (busy.value || uploading.value) return
  dialogMode.value = 'closed'
  current.value = undefined
  currentDetail.value = undefined
  error.value = ''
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
  if (uploading.value) return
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
    await saveProduct(draft, editing, dicts.value)
    dialogMode.value = 'closed'
    current.value = undefined
    await load(editing ? data.value.page : 1, !editing)
  }, editing ? '商品主档已更新' : '商品主档已创建')
}

function toggleEnabled(item: ProductItem) {
  const nextEnabled = !item.enabled
  const nextStatus: MasterStatus = nextEnabled ? 'ACTIVE' : 'DISCONTINUED'
  void run(async () => {
    await updateProductStatus(item, nextEnabled, nextStatus)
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
    description="选择已发布品类，填写商品与规格。暂时没有供货商时，可先存草稿，再到供应商档案维护报价。"
  />
  <StatStrip :cards="cards" />

  <section v-if="can('products.create') || can('products.export')" class="panel supply-operations">
    <div class="supply-actions">
      <MasterBatch state="草稿" hint="每行新建一款商品和一个规格。" module="products" title="商品" :filters="{ ...applied }" :disabled="busy" @imported="run(() => load(1))" />
      <button v-if="can('products.create')" class="btn btn-primary" :disabled="busy" @click="openCreate">＋ 新增商品</button>
    </div>
  </section>

  <form class="panel filter-panel" @submit.prevent="run(() => load(1, true))">
    <div class="filter-row">
      <label class="field">
        <span>商品名称 / 编码</span>
        <input v-model.trim="filters.keyword" placeholder="请输入商品名称、编码或品牌" maxlength="80" />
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
      <label class="field">
        <span>启用状态</span>
        <select v-model="filters.enabled">
          <option value="">全部</option>
          <option value="true">启用</option>
          <option value="false">停用</option>
        </select>
      </label>
      <div class="filter-actions">
        <button class="btn btn-primary" :disabled="busy">查询</button>
        <button class="btn" type="button" :disabled="busy" @click="reset">重置</button>
      </div>
    </div>
  </form>

  <p v-if="error && dialogMode === 'closed'" class="error" role="alert">{{ error }}</p>
  <p v-if="notice" class="notice" role="status">{{ notice }}</p>

  <section class="panel" :aria-busy="busy">
    <div class="tabs"><span class="tab is-active">全部商品 <span class="tab-count">{{ summary?.total }}</span></span></div>
    <div class="panel-heading supply-heading">
      <h2>商品主档清单</h2>
      <div class="right">
        <span class="count-badge">共 {{ data.total }} 款</span>
      </div>
    </div>

    <div class="table-wrap">
      <table class="data-table master-list">
        <thead>
          <tr>
            <th>序号</th>
            <th>效果图</th>
            <th>商品名称</th>
            <th>商品状态</th>
            <th>启用状态</th>
            <th>供应商名称</th>
            <th>商品成本价</th>
            <th>商品销售价</th>
            <th>主计量单位</th>
            <th>整箱换算</th>
            <th>库存</th>
            <th class="op-cell">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!data.items.length">
            <td colspan="12" class="empty-state">
              <span class="empty-icon">▣</span>
              暂无符合条件的商品主档
            </td>
          </tr>
          <tr v-for="(item, idx) in data.items" :key="item.id">
            <td class="idx">{{ (data.page - 1) * data.size + idx + 1 }}</td>
            <td><MasterThumb :image-key="item.imageKey" :alt="item.name" fallback="◈" /></td>
            <td>
              <strong class="strong">{{ item.name }}</strong>
              <span class="cell-sub">{{ item.code }} · {{ item.categoryName || '未分类' }}</span>
            </td>
            <td>
              <span class="chip" :class="masterChipClass(item.masterStatus)">
                {{ masterStatusLabels[item.masterStatus] }}
              </span>
            </td>
            <td>
              <span class="chip" :class="item.enabled ? 'chip-success' : 'chip-muted'">
                {{ item.enabled ? '启用' : '停用' }}
              </span>
            </td>
            <td>{{ item.supplierName || supplierLabel(item.supplierId) }}</td>
            <td class="money">{{ formatPrice(item.minCostPrice) }}</td>
            <td class="money">{{ formatPrice(item.minBasePrice) }}</td>
            <td>{{ dictLabel(dicts, 'product_unit', item.unitName) }}</td>
            <td>{{ item.auxUnitName ? units(item.unitName, item.auxUnitName, item.boxRatio) : '—' }}</td>
            <td :class="{ 'low-stock': (stock?.products.get(item.code) ?? 5) < 5 }">
              {{ stock?.products.get(item.code) ?? '—' }}
            </td>
            <td class="op-cell">
              <div class="op-group">
                <button class="op-btn" :disabled="busy" @click="openView(item)">查看</button>
                <button v-if="can('products.edit')" class="op-btn" :disabled="busy" @click="openEdit(item)">编辑</button>
                <button v-if="can('products.status')" class="op-btn" :disabled="busy" @click="toggleEnabled(item)">
                  {{ item.enabled ? '停用' : '启用' }}
                </button>
                <button v-if="can('products.delete')" class="op-btn danger" :disabled="busy" @click="openDelete(item)">
                  删除
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <Pager :page="data.page" :size="data.size" :total="data.total" @change="(p) => run(() => load(p))" />
  </section>

  <EditorDialog
    v-if="dialogMode === 'edit'"
    size="xl"
    eyebrow="MODULE 06 · PRODUCT FORM"
    :title="current ? '编辑商品主档' : '新增商品'"
    description="维护商品信息、属性和规格。草稿可先保存，启用可售后可用于选品。"
    @close="closeDialog"
  >
    <form id="product-edit-form" @submit.prevent="submitEdit">
      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">1</span>
          <h4>基础信息</h4>
          <small>商品名称、品类归属与效果图</small>
        </div>
        <div class="form-grid">
          <div class="form-item">
            <label>商品名称<span class="req">*</span></label>
            <input v-model.trim="draft.name" required maxlength="128" :list="current ? undefined : 'product-choices'"
              placeholder="输入或选择商品名称，自动匹配供货商" @input="!current && matchName()" />
            <datalist v-if="!current" id="product-choices">
              <option v-for="p in productChoices" :key="p.id" :value="p.name">{{ p.code }}</option>
            </datalist>
          </div>
          <div class="form-item">
            <label>商品简称</label>
            <input v-model.trim="draft.shortName" maxlength="64" placeholder="便于列表、小票与移动端展示" />
          </div>
          <div class="form-item">
            <label>商品编码（SPU）</label>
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
            <label>品牌名称</label>
            <input v-model.trim="draft.brandName" maxlength="80" placeholder="如：瑞盖、安迪、世创" />
          </div>
          <div class="form-item">
            <label>商品状态</label>
            <select v-model="draft.masterStatus" :disabled="!can('products.status')" @change="draft.enabled = draft.masterStatus === 'ACTIVE'">
              <option value="ACTIVE">可售</option>
              <option value="DISCONTINUED">停售</option>
              <option value="DRAFT">草稿</option>
            </select>
          </div>
          <div class="form-item">
            <label>启用状态</label>
            <select v-model="draft.enabled" :disabled="!can('products.status') || draft.masterStatus !== 'ACTIVE'">
              <option :value="true">启用</option>
              <option :value="false">停用</option>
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
          <small>计量单位与整箱换算比例，供仓库入库与备货计划换算</small>
        </div>
        <div class="form-grid cols-3">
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
            <input v-model.number="draft.boxRatio" :required="!!draft.auxUnitName" @input="updateBoxRatio" type="number" min="1" max="10000" />
          </div>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">3</span>
          <h4>SPU 属性（可多行添加）</h4>
          <small>材质、型号、适用球种等通用参数</small>
          <button type="button" class="btn btn-soft btn-sm" style="margin-left: auto" @click="addAttribute">
            ＋ 添加属性
          </button>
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
                <td colspan="4" class="sub-empty">暂无属性参数，点击右上角「＋ 添加属性」录入</td>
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
                  <button type="button" class="op-btn danger" @click="draft.attributes.splice(i, 1)">移除</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">4</span>
          <h4>SKU 规格（可多行添加）<span class="req">*</span></h4>
          <small>至少保留 1 条有效 SKU；已有 SKU 编辑时自动保留原编码，不破坏在售与库存引用</small>
          <button type="button" class="btn btn-soft btn-sm" style="margin-left: auto" @click="addSku">
            ＋ 添加 SKU
          </button>
        </div>
        <div class="sub-table-wrap">
          <table class="sub-table">
            <thead>
              <tr>
                <th style="min-width: 180px">规格组合<span class="req">*</span></th>
                <th style="min-width: 120px">SKU 编码</th>
                <th style="width: 105px">成本价（元）</th>
                <th style="width: 105px">销售价（元）<span class="req">*</span></th>
                <th>库存</th>
                <th style="width: 88px">箱装件数<span class="req">*</span></th>
                <th style="width: 112px">销售方式<span class="req">*</span></th>
                <th style="width: 82px">起订量<span class="req">*</span></th>
                <th style="min-width: 110px">条码</th>
                <th style="width: 90px">状态</th>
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
                <td><input v-model.number="sku.piecesPerBox" required max="10000" @input="sku.customBox = true" type="number" min="1" /><small v-if="sku.piecesPerBox !== draft.boxRatio">独立箱规</small></td>
                <td>
                  <select v-model="sku.saleUom" required>
                    <option v-for="u in saleUomOptions" :key="u.code" :value="u.code">{{ u.label }}</option>
                  </select>
                </td>
                <td><input v-model.number="sku.minSaleQty" required max="10000" type="number" min="1" /></td>
                <td><input v-model.trim="sku.barcode" placeholder="可选" maxlength="64" /></td>
                <td>
                  <select v-model="sku.status" :disabled="Boolean(sku.id) && !can('products.status')">
                    <option value="ENABLED">启用</option>
                    <option value="DISABLED">停用</option>
                  </select>
                </td>
                <td>
                  <button
                    v-if="draft.skus.length > 1 && (!sku.id || can('products.status'))"
                    type="button"
                    class="op-btn danger"
                    @click="draft.skus.splice(i, 1)"
                  >
                    移除
                  </button>
                  <span v-else class="muted">—</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">5</span>
          <h4>供货与合规信息</h4>
          <small>默认供货商、采购交期、税率及资质要求</small>
        </div>
        <div class="form-grid cols-3">
          <div class="form-item">
            <label>绑定供应商</label>
            <select v-model="draft.supplierId">
              <option value="">暂不绑定</option>
              <option v-if="draft.supplierId && !matches.some(s => s.id === draft.supplierId)" :value="draft.supplierId" disabled>
                {{ current?.supplierName || supplierLabel(draft.supplierId) }}（历史绑定）
              </option>
              <option v-for="s in matches" :key="s.id" :value="s.id">
                {{ s.shortName || s.name }}（{{ s.supplierCode }}）
              </option>
            </select>
            <small class="muted">{{ matches.length ? '可选供货商 ' + matches.length + ' 家' : '无匹配时可先建档，再维护供货报价' }}</small>
          </div>
          <div class="form-item">
            <label>交货周期（天）</label>
            <input v-model.number="draft.leadTimeDays" type="number" min="0" max="365" placeholder="如：7" />
          </div>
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
          <div class="form-item span-2">
            <label>商品标签</label>
            <input v-model.trim="draft.tags" maxlength="255" placeholder="多个标签用逗号分隔，如：赛事专用,热销" />
          </div>
          <div class="form-item span-2">
            <label>备注</label>
            <textarea v-model.trim="draft.remark" rows="2" maxlength="500" placeholder="内部备注说明" />
          </div>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">6</span>
          <h4>系统自动生成字段（页面不录入）</h4>
          <small>以下字段由后台自动写入，仅作展示</small>
        </div>
        <MasterAudit :item="current">
          <div v-for="sku in draft.skus" :key="sku.id" class="auto-item"><span>SKU ID · {{ sku.specSummary || '新规格' }}</span><strong>{{ sku.id || '系统自动生成' }}</strong></div>
        </MasterAudit>
      </section>

    </form>

    <template #footer>
      <span v-if="error" class="error" role="alert">{{ error }}</span>
      <span v-else class="dialog-footer-hint">{{ current ? `版本号 v${current.version}` : '未匹配到供货商时可先存草稿，再到供应商档案维护报价' }}</span>
      <button type="button" class="btn" :disabled="busy || uploading" @click="closeDialog">取消</button>
      <button type="submit" form="product-edit-form" class="btn btn-primary" :disabled="busy || uploading">
        {{ busy ? '保存中…' : '保存' }}
      </button>
    </template>
  </EditorDialog>

  <EditorDialog
    v-if="dialogMode === 'view' && Boolean(currentDetail)"
    size="xl"
    eyebrow="MODULE 06 · PRODUCT DETAIL"
    :title="currentDetail ? `${currentDetail.product.name} · 商品主档详情` : '商品主档详情'"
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
          <div><dt>商品名称</dt><dd>{{ currentDetail.product.name }}</dd></div>
          <div><dt>商品简称</dt><dd>{{ currentDetail.product.shortName || '—' }}</dd></div>
          <div><dt>商品编码</dt><dd>{{ currentDetail.product.code }}</dd></div>
          <div><dt>所属品类</dt><dd>{{ currentDetail.product.categoryName || '—' }}</dd></div>
          <div><dt>品牌名称</dt><dd>{{ currentDetail.product.brandName || '—' }}</dd></div>
          <div><dt>商品状态</dt><dd><span class="chip" :class="masterChipClass(currentDetail.product.masterStatus)">{{ masterStatusLabels[currentDetail.product.masterStatus] }}</span></dd></div>
          <div><dt>启用状态</dt><dd><span class="chip" :class="currentDetail.product.enabled ? 'chip-success' : 'chip-muted'">{{ currentDetail.product.enabled ? '启用' : '停用' }}</span></dd></div>
          <div><dt>商品效果图</dt><dd><MasterThumb :image-key="currentDetail.product.imageKey" :alt="currentDetail.product.name" fallback="◈" large /></dd></div>
          <div class="full"><dt>商品描述</dt><dd>{{ currentDetail.product.description || '—' }}</dd></div>
        </dl>
      </section>
      <section v-if="detailTab === '规格单位信息'" class="form-section">
        <dl class="detail-kv cols-3">
          <div><dt>主 / 辅单位与箱规</dt><dd>{{ units(currentDetail.product.unitName, currentDetail.product.auxUnitName, currentDetail.product.boxRatio) }}</dd></div>
        </dl>
      </section>
      <template v-if="detailTab === 'SPU 属性'">
        <section v-if="currentDetail.attributes.length" class="form-section">
          <div class="form-section-head">
            <h4>SPU 属性参数（{{ currentDetail.attributes.length }}）</h4>
          </div>
          <div class="sub-table-wrap">
            <table class="sub-table">
              <thead>
                <tr>
                  <th>属性名称</th>
                  <th>属性值</th>
                  <th>前台展示</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="a in currentDetail.attributes" :key="a.id">
                  <td><strong>{{ a.attrName }}</strong></td>
                  <td>{{ a.attrValue }}</td>
                  <td>{{ a.showFront ? '是' : '否' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
        <p v-else class="empty-state">暂无SPU 属性</p>
      </template>
      <template v-if="detailTab === 'SKU 规格'">
        <section class="form-section">
          <div class="form-section-head">
            <h4>SKU 规格明细（{{ currentDetail.skus.length }}）</h4>
          </div>
          <div class="sub-table-wrap">
            <table class="sub-table">
              <thead>
                <tr>
                  <th>SKU 编码</th>
                  <th>规格组合</th>
                  <th>成本价</th>
                  <th>销售价</th>
                  <th>库存</th>
                  <th>箱装件数</th>
                  <th>销售方式</th>
                  <th>起订量</th>
                  <th>条码</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="s in currentDetail.skus" :key="s.id">
                  <td class="muted">{{ s.skuCode }}</td>
                  <td><strong>{{ s.specSummary }}</strong></td>
                  <td class="money">{{ formatPrice(s.costPrice) }}</td>
                  <td class="money">{{ formatPrice(s.basePrice) }}</td>
                  <td>{{ stock?.skus.get(s.skuCode) ?? '—' }}</td>
                  <td>{{ s.piecesPerBox }} 件/箱</td>
                  <td>{{ saleUomLabelMap.get(s.saleUom) || s.saleUom }}</td>
                  <td>{{ s.minSaleQty }}</td>
                  <td class="muted">{{ s.barcode || '—' }}</td>
                  <td>
                    <span class="chip" :class="s.status === 'ENABLED' ? 'chip-success' : 'chip-muted'">
                      {{ skuStatusLabels[s.status] }}
                    </span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </template>
      <section v-if="detailTab === '供货信息'" class="form-section">
        <dl class="detail-kv cols-3">
          <div><dt>绑定供应商</dt><dd>{{ currentDetail.product.supplierName || supplierLabel(currentDetail.product.supplierId) }}</dd></div>
          <div><dt>交货周期</dt><dd>{{ currentDetail.product.leadTimeDays !== null ? `${currentDetail.product.leadTimeDays} 天` : '—' }}</dd></div>
        </dl>
      </section>
      <section v-if="detailTab === '合规信息'" class="form-section">
        <dl class="detail-kv cols-3">
          <div><dt>税率 / 资质要求</dt><dd>{{ dictLabel(dicts, 'tax_rate', currentDetail.product.taxRate) || '—' }} · {{ currentDetail.product.needCert ? '需要资质' : '无需资质' }}</dd></div>
        </dl>
      </section>
      <section v-if="detailTab === '其他'" class="form-section">
        <dl class="detail-kv cols-3">
          <div class="full"><dt>商品标签</dt><dd>{{ currentDetail.product.tags || '—' }}</dd></div>
          <div class="full"><dt>备注</dt><dd>{{ currentDetail.product.remark || '—' }}</dd></div>
        </dl>
      </section>
      <section v-if="detailTab === '系统自动生成字段'" class="form-section">
        <MasterAudit :item="current">
          <div v-for="sku in currentDetail.skus" :key="sku.id" class="auto-item"><span>SKU ID · {{ sku.specSummary || '新规格' }}</span><strong>{{ sku.id || '系统自动生成' }}</strong></div>
        </MasterAudit>
      </section>
    </template>
    <template #footer>
      <span v-if="error" class="error" role="alert">{{ error }}</span>
      <button type="button" class="btn" @click="closeDialog">关闭</button>
      <button v-if="current && can('products.edit')" type="button" class="btn btn-primary"
        :disabled="busy" @click="openEdit(current)">编辑此记录</button>
    </template>
  </EditorDialog>

  <EditorDialog
    v-if="dialogMode === 'delete' && Boolean(current)"
    size="sm"
    title="确认删除商品主档"
    @close="closeDialog"
  >
    <p v-if="current">
      确认逻辑删除商品「<strong>{{ current.name }}</strong>」（<code>{{ current.code }}</code>）吗？若存在在售商品引用将被系统拦截。
    </p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <template #footer>
      <button type="button" class="btn" :disabled="busy || uploading" @click="closeDialog">取消</button>
      <button type="button" class="btn btn-danger" :disabled="busy" @click="confirmDelete">确认删除</button>
    </template>
  </EditorDialog>
</template>
