<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { listCategories, type CategoryItem } from '../api/categories'
import {
  deleteProduct,
  getProductDetail,
  listProducts,
  masterStatusLabels,
  productSummary,
  productTaxRates,
  saleUomLabels,
  saleUomOptions,
  saveProduct,
  skuStatusLabels,
  unitOptions,
  updateProductStatus,
  type MasterStatus,
  type ProductDetail,
  type ProductDraft,
  type ProductFilters,
  type ProductItem,
  type ProductSummary,
} from '../api/products'
import { supplierOptions, type SupplierOption } from '../api/suppliers'
import { when, type Page } from '../api/system'
import { can } from '../router'
import { useTask } from '../task'
import PageTitle from '../components/PageTitle.vue'
import StatStrip from '../components/StatStrip.vue'
import Pager from '../components/Pager.vue'
import EditorDialog from '../components/EditorDialog.vue'

const { run, error, notice, busy } = useTask()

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
const categories = ref<CategoryItem[]>([])
const suppliers = ref<SupplierOption[]>([])

const dialogMode = ref<'closed' | 'view' | 'edit' | 'delete'>('closed')
const current = ref<ProductItem>()
const currentDetail = ref<ProductDetail>()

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
    categoryId: categories.value[0]?.id || '',
    supplierId: '',
    brandName: '',
    description: '',
    imageKey: '',
    unitName: '件',
    auxUnitName: '箱',
    boxRatio: 1,
    taxRate: '13%',
    needCert: false,
    leadTimeDays: 7,
    tags: '',
    remark: '',
    masterStatus: 'ACTIVE',
    enabled: true,
    attributes: [],
    skus: [
      {
        skuCode: '',
        specSummary: '标准规格',
        basePrice: 0,
        costPrice: 0,
        piecesPerBox: 1,
        saleUom: 'PIECE',
        minSaleQty: 1,
        barcode: '',
        status: 'ENABLED',
      },
    ],
  }
}

const draft = reactive<ProductDraft>(emptyDraft())

const cards = computed(() => [
  { label: '商品主档数', value: summary.value?.total, unit: '款', tone: 'violet', icon: '◈', foot: '全部已建档 SPU' },
  { label: '可售主档数', value: summary.value?.active, unit: '款', tone: 'green', icon: '↗', foot: '可供在售与备货选用' },
  { label: '草稿 / 停售', value: summary.value?.inactive, unit: '款', tone: 'orange', icon: '○', foot: '未启用或已停售归档' },
])

function formatPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—'
  return '¥' + Number(val).toFixed(2)
}

function supplierLabel(supplierId: string | null): string {
  if (!supplierId) return '—'
  return supplierNameMap.value.get(supplierId) || `#${supplierId}`
}

async function loadOptions() {
  const [catPage, supList] = await Promise.all([
    listCategories({}, 1, 200).catch(() => ({ items: [], page: 1, size: 200, total: 0 })),
    supplierOptions().catch(() => []),
  ])
  categories.value = catPage.items
  suppliers.value = supList
}

async function load(page = 1, updateFilters = false) {
  const params = { ...(updateFilters ? filters : applied.value) }
  const [rows, totals] = await Promise.all([
    listProducts(params, page, data.value.size),
    productSummary(),
  ])
  data.value = rows
  summary.value = totals
  applied.value = params
}

function reset() {
  Object.assign(filters, emptyFilters)
  void run(() => load(1, true))
}

function openCreate() {
  current.value = undefined
  currentDetail.value = undefined
  Object.assign(draft, emptyDraft())
  error.value = ''
  dialogMode.value = 'edit'
}

function openEdit(item: ProductItem) {
  void run(async () => {
    const detail = await getProductDetail(item.id)
    const p = detail.product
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
      unitName: p.unitName || '件',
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
        costPrice: Number(s.costPrice),
        piecesPerBox: s.piecesPerBox,
        saleUom: s.saleUom || 'PIECE',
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
    currentDetail.value = await getProductDetail(item.id)
    current.value = currentDetail.value.product
    dialogMode.value = 'view'
  })
}

function openDelete(item: ProductItem) {
  current.value = item
  error.value = ''
  dialogMode.value = 'delete'
}

function closeDialog() {
  if (busy.value) return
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
    costPrice: 0,
    piecesPerBox: Math.max(1, draft.boxRatio || 1),
    saleUom: 'PIECE',
    minSaleQty: 1,
    barcode: '',
    status: 'ENABLED',
  })
}

function submitEdit() {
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
    await saveProduct(draft, editing)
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
    await Promise.all([loadOptions(), load()])
  }),
)
</script>

<template>
  <PageTitle
    eyebrow="MODULE 06 · PRODUCT MASTER DATA"
    description="商品 SPU 主档、属性参数与多规格 SKU 管理；启用且为可售主档的商品可直接被在售上架、仓库入库与备货计划选用。"
  />
  <StatStrip :cards="cards" />

  <section v-if="can('products.create')" class="panel supply-operations">
    <div class="supply-actions">
      <button class="btn btn-primary" :disabled="busy" @click="openCreate">＋ 新增商品</button>
    </div>
  </section>

  <form class="panel filter-panel" @submit.prevent="run(() => load(1, true))">
    <div class="filter-row">
      <label class="field">
        <span>商品名称 / 编码 / 品牌</span>
        <input v-model.trim="filters.keyword" placeholder="名称、简称、SPU 编码或品牌" maxlength="80" />
      </label>
      <label class="field">
        <span>所属品类</span>
        <select v-model="filters.categoryId">
          <option value="">全部品类</option>
          <option v-for="c in categories" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
      </label>
      <label class="field">
        <span>默认供应商</span>
        <select v-model="filters.supplierId">
          <option value="">全部供应商</option>
          <option v-for="s in suppliers" :key="s.id" :value="s.id">{{ s.shortName || s.name }}</option>
        </select>
      </label>
      <label class="field">
        <span>主档状态</span>
        <select v-model="filters.masterStatus">
          <option value="">全部状态</option>
          <option value="ACTIVE">可售主档</option>
          <option value="DRAFT">草稿</option>
          <option value="DISCONTINUED">停售归档</option>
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
    <div class="panel-heading supply-heading">
      <h2>商品主档清单</h2>
      <div class="right">
        <span class="count-badge">共 {{ data.total }} 款</span>
      </div>
    </div>

    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>序号</th>
            <th>商品名称</th>
            <th>商品编码</th>
            <th>所属品类</th>
            <th>默认供应商</th>
            <th>品牌 / 单位</th>
            <th>基准价 / SKU</th>
            <th>主档状态</th>
            <th>启用</th>
            <th>更新时间</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!data.items.length">
            <td colspan="11" class="empty">暂无符合条件的商品主档</td>
          </tr>
          <tr v-for="(item, idx) in data.items" :key="item.id">
            <td>{{ (data.page - 1) * data.size + idx + 1 }}</td>
            <td>
              <strong>{{ item.shortName || item.name }}</strong>
              <small v-if="item.shortName && item.shortName !== item.name" class="muted">{{ item.name }}</small>
            </td>
            <td><code>{{ item.code }}</code></td>
            <td>{{ item.categoryName || '—' }}</td>
            <td>{{ supplierLabel(item.supplierId) }}</td>
            <td>
              <div>{{ item.brandName || '—' }}</div>
              <small class="muted">{{ item.unitName }}{{ item.auxUnitName ? ` / ${item.boxRatio}${item.unitName}=${item.auxUnitName}` : '' }}</small>
            </td>
            <td>
              <div>{{ formatPrice(item.minBasePrice) }} 起</div>
              <small class="muted">{{ item.skuCount }} 个 SKU</small>
            </td>
            <td>
              <span class="badge" :class="item.masterStatus === 'ACTIVE' ? 'ok' : 'warn'">
                {{ masterStatusLabels[item.masterStatus] }}
              </span>
            </td>
            <td>
              <span class="badge" :class="item.enabled ? 'ok' : 'muted'">
                {{ item.enabled ? '启用' : '停用' }}
              </span>
            </td>
            <td>{{ when(item.updatedAt) }}</td>
            <td class="actions">
              <button class="btn btn-sm" :disabled="busy" @click="openView(item)">查看</button>
              <button v-if="can('products.edit')" class="btn btn-sm" :disabled="busy" @click="openEdit(item)">编辑</button>
              <button v-if="can('products.status')" class="btn btn-sm" :disabled="busy" @click="toggleEnabled(item)">
                {{ item.enabled ? '停用' : '启用' }}
              </button>
              <button v-if="can('products.delete')" class="btn btn-sm danger" :disabled="busy" @click="openDelete(item)">
                删除
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <Pager :page="data.page" :size="data.size" :total="data.total" @change="(p) => run(() => load(p))" />
  </section>

  <EditorDialog
    v-if="dialogMode === 'edit'"
    size="lg"
    :title="current ? '编辑商品主档' : '新增商品主档'"
    @close="closeDialog"
  >
    <form class="form-stack" @submit.prevent="submitEdit">
      <div class="form-grid">
        <label class="field">
          <span>商品名称 *</span>
          <input v-model.trim="draft.name" required maxlength="128" placeholder="完整商品名称" />
        </label>
        <label class="field">
          <span>商品简称</span>
          <input v-model.trim="draft.shortName" maxlength="64" placeholder="便于列表与小票展示" />
        </label>
      </div>
      <div class="form-grid">
        <label class="field">
          <span>商品编码（SPU）</span>
          <input
            v-model.trim="draft.code"
            :disabled="Boolean(current)"
            maxlength="64"
            placeholder="留空自动生成（如 SPU000001）"
          />
        </label>
        <label class="field">
          <span>品牌名称</span>
          <input v-model.trim="draft.brandName" maxlength="80" placeholder="如：瑞盖、安迪、世创" />
        </label>
      </div>
      <div class="form-grid">
        <label class="field">
          <span>所属品类 *</span>
          <select v-model="draft.categoryId" required>
            <option value="">请选择品类</option>
            <option v-for="c in categories" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
        </label>
        <label class="field">
          <span>默认供应商</span>
          <select v-model="draft.supplierId">
            <option value="">暂不绑定</option>
            <option v-for="s in suppliers" :key="s.id" :value="s.id">{{ s.shortName || s.name }}</option>
          </select>
        </label>
      </div>
      <div class="form-grid">
        <label class="field">
          <span>基本计量单位</span>
          <select v-model="draft.unitName">
            <option v-for="u in unitOptions" :key="u" :value="u">{{ u }}</option>
          </select>
        </label>
        <label class="field">
          <span>辅单位（箱规单位）</span>
          <input v-model.trim="draft.auxUnitName" maxlength="32" placeholder="如：箱、打" />
        </label>
      </div>
      <div class="form-grid">
        <label class="field">
          <span>换算箱规（件/箱）</span>
          <input v-model.number="draft.boxRatio" type="number" min="1" max="9999" />
        </label>
        <label class="field">
          <span>适用税率</span>
          <select v-model="draft.taxRate">
            <option value="">请选择</option>
            <option v-for="r in productTaxRates" :key="r" :value="r">{{ r }}</option>
          </select>
        </label>
      </div>
      <div class="form-grid">
        <label class="field">
          <span>主档状态</span>
          <select v-model="draft.masterStatus">
            <option value="ACTIVE">可售主档</option>
            <option value="DRAFT">草稿</option>
            <option value="DISCONTINUED">停售归档</option>
          </select>
        </label>
        <label class="field">
          <span>参考采购周期（天）</span>
          <input v-model.number="draft.leadTimeDays" type="number" min="0" max="365" />
        </label>
      </div>
      <div class="form-grid">
        <label class="field">
          <span>标签（逗号分隔）</span>
          <input v-model.trim="draft.tags" maxlength="255" placeholder="如：赛事专用,热销,易碎" />
        </label>
        <label class="field">
          <span>主图文件键（COS key）</span>
          <input v-model.trim="draft.imageKey" maxlength="512" placeholder="可选，如 products/spu-01.jpg" />
        </label>
      </div>
      <div class="form-grid">
        <label class="field"><span><input v-model="draft.enabled" type="checkbox" /> 启用该商品主档</span></label>
        <label class="field"><span><input v-model="draft.needCert" type="checkbox" /> 需质检 / 合规证照</span></label>
      </div>

      <section class="sub-block">
        <div class="panel-heading">
          <strong>规格 SKU 明细（{{ draft.skus.length }}）*</strong>
          <button type="button" class="btn btn-sm" @click="addSku">＋ 添加规格 SKU</button>
        </div>
        <div v-for="(sku, i) in draft.skus" :key="sku.id || i" class="sku-row">
          <div class="form-grid">
            <input v-model.trim="sku.specSummary" required placeholder="规格说明 *（如：蓝色 / 6811 / 整张）" maxlength="255" />
            <input v-model.trim="sku.skuCode" :disabled="Boolean(sku.id)" placeholder="SKU 编码（留空自动生成）" maxlength="64" />
            <input v-model.number="sku.basePrice" type="number" step="0.01" min="0" placeholder="基准价（元）" />
            <input v-model.number="sku.costPrice" type="number" step="0.01" min="0" placeholder="成本价（元）" />
          </div>
          <div class="form-grid">
            <input v-model.number="sku.piecesPerBox" type="number" min="1" placeholder="箱装件数" />
            <select v-model="sku.saleUom">
              <option v-for="u in saleUomOptions" :key="u" :value="u">{{ saleUomLabels[u] }}</option>
            </select>
            <input v-model.number="sku.minSaleQty" type="number" min="1" placeholder="最小起订量" />
            <input v-model.trim="sku.barcode" placeholder="商品条码（可选）" maxlength="64" />
            <select v-model="sku.status">
              <option value="ENABLED">启用</option>
              <option value="DISABLED">停用</option>
            </select>
            <button
              v-if="draft.skus.length > 1"
              type="button"
              class="btn btn-sm danger"
              @click="draft.skus.splice(i, 1)"
            >
              移除
            </button>
          </div>
        </div>
      </section>

      <section class="sub-block">
        <div class="panel-heading">
          <strong>商品属性参数（{{ draft.attributes.length }}）</strong>
          <button type="button" class="btn btn-sm" @click="addAttribute">＋ 添加属性</button>
        </div>
        <div v-for="(attr, i) in draft.attributes" :key="i" class="form-grid">
          <input v-model.trim="attr.attrName" placeholder="属性名（如：材质、重量）" maxlength="80" />
          <input v-model.trim="attr.attrValue" placeholder="属性值（如：80% 羊毛）" maxlength="255" />
          <label class="field"><span><input v-model="attr.showFront" type="checkbox" /> 前端展示</span></label>
          <button type="button" class="btn btn-sm danger" @click="draft.attributes.splice(i, 1)">移除</button>
        </div>
      </section>

      <label class="field">
        <span>商品简介</span>
        <textarea v-model.trim="draft.description" rows="2" maxlength="1000" />
      </label>
      <label class="field">
        <span>内部备注</span>
        <textarea v-model.trim="draft.remark" rows="2" maxlength="500" />
      </label>

      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <div class="form-actions">
        <button type="button" class="btn" :disabled="busy" @click="closeDialog">取消</button>
        <button type="submit" class="btn btn-primary" :disabled="busy">{{ busy ? '保存中…' : '保存' }}</button>
      </div>
    </form>
  </EditorDialog>

  <EditorDialog v-if="dialogMode === 'view' && Boolean(currentDetail)" size="lg" title="商品主档详情" @close="closeDialog">
    <template v-if="currentDetail">
      <dl class="detail-grid">
        <div><dt>商品名称</dt><dd>{{ currentDetail.product.name }}</dd></div>
        <div><dt>商品简称</dt><dd>{{ currentDetail.product.shortName || '—' }}</dd></div>
        <div><dt>商品编码</dt><dd><code>{{ currentDetail.product.code }}</code></dd></div>
        <div><dt>所属品类</dt><dd>{{ currentDetail.product.categoryName || '—' }}</dd></div>
        <div><dt>默认供应商</dt><dd>{{ supplierLabel(currentDetail.product.supplierId) }}</dd></div>
        <div><dt>品牌名称</dt><dd>{{ currentDetail.product.brandName || '—' }}</dd></div>
        <div><dt>计量与箱规</dt><dd>{{ currentDetail.product.unitName }}（{{ currentDetail.product.boxRatio }} {{ currentDetail.product.unitName }}/{{ currentDetail.product.auxUnitName || '箱' }}）</dd></div>
        <div><dt>税率 / 质检</dt><dd>{{ currentDetail.product.taxRate || '—' }} · {{ currentDetail.product.needCert ? '需质检证照' : '常规商品' }}</dd></div>
        <div><dt>主档状态</dt><dd>{{ masterStatusLabels[currentDetail.product.masterStatus] }}（{{ currentDetail.product.enabled ? '启用' : '停用' }}）</dd></div>
        <div><dt>参考交期</dt><dd>{{ currentDetail.product.leadTimeDays !== null ? `${currentDetail.product.leadTimeDays} 天` : '—' }}</dd></div>
        <div class="full"><dt>商品简介</dt><dd>{{ currentDetail.product.description || '—' }}</dd></div>
      </dl>

      <div v-if="currentDetail.skus.length" class="sub-block">
        <strong>SKU 规格列表（{{ currentDetail.skus.length }}）</strong>
        <table class="data-table">
          <thead>
            <tr>
              <th>SKU 编码</th>
              <th>规格说明</th>
              <th>基准价</th>
              <th>成本价</th>
              <th>箱装</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="s in currentDetail.skus" :key="s.id">
              <td><code>{{ s.skuCode }}</code></td>
              <td>{{ s.specSummary }}</td>
              <td>{{ formatPrice(s.basePrice) }}</td>
              <td>{{ formatPrice(s.costPrice) }}</td>
              <td>{{ s.piecesPerBox }} 件/箱</td>
              <td>{{ skuStatusLabels[s.status] }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <p v-if="currentDetail.attributes.length">
        <strong>属性参数：</strong>
        {{ currentDetail.attributes.map((a) => `${a.attrName}：${a.attrValue}`).join('；') }}
      </p>
    </template>
    <div class="form-actions">
      <button type="button" class="btn btn-primary" @click="closeDialog">关闭</button>
    </div>
  </EditorDialog>

  <EditorDialog v-if="dialogMode === 'delete' && Boolean(current)" size="sm" title="确认删除商品主档" @close="closeDialog">
    <p v-if="current">确认逻辑删除商品「<strong>{{ current.name }}</strong>」（<code>{{ current.code }}</code>）吗？若存在在售商品引用将被拦截。</p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div class="form-actions">
      <button type="button" class="btn" :disabled="busy" @click="closeDialog">取消</button>
      <button type="button" class="btn danger" :disabled="busy" @click="confirmDelete">确认删除</button>
    </div>
  </EditorDialog>
</template>
