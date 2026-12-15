<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import {
  categoryStatusLabels,
  deleteCategory,
  listCategories,
  saveCategory,
  setCategoryPublished,
  categorySummary,
  type CategoryDraft,
  type CategoryFilters,
  type CategoryItem,
  type CategoryStatus,
  type CategorySummary,
} from '../api/categories'
import { listProducts, masterStatusLabels, type ProductItem } from '../api/products'
import { supplierOptions, type SupplierOption } from '../api/suppliers'
import { when, type Page } from '../api/system'
import { can } from '../router'
import { useTask } from '../task'
import PageTitle from '../components/PageTitle.vue'
import StatStrip from '../components/StatStrip.vue'
import Pager from '../components/Pager.vue'
import EditorDialog from '../components/EditorDialog.vue'
import MasterThumb from '../components/MasterThumb.vue'
import MasterImageUpload from '../components/MasterImageUpload.vue'

const { run, error, notice, busy } = useTask()

const emptyFilters: CategoryFilters = { keyword: '', status: '', published: '' }
const filters = reactive<CategoryFilters>({ ...emptyFilters })
const applied = ref<CategoryFilters>({ ...emptyFilters })
const data = ref<Page<CategoryItem>>({ items: [], page: 1, size: 20, total: 0 })
const summary = ref<CategorySummary>()
const suppliers = ref<SupplierOption[]>([])

const dialogMode = ref<'closed' | 'view' | 'edit' | 'delete'>('closed')
const current = ref<CategoryItem>()
const relatedProducts = ref<ProductItem[]>([])

const supplierNameMap = computed(() => {
  const map = new Map<string, string>()
  for (const s of suppliers.value) {
    map.set(s.id, s.shortName || s.name)
  }
  return map
})

function supplierLabel(id: string | null): string {
  if (!id) return '—'
  return supplierNameMap.value.get(id) || `#${id}`
}

function emptyDraft(): CategoryDraft {
  return {
    code: '',
    name: '',
    shortName: '',
    alias: '',
    iconKey: '',
    description: '',
    defaultSupplierId: '',
    sortOrder: 0,
    status: 'ENABLED',
    published: true,
  }
}

const draft = reactive<CategoryDraft>(emptyDraft())

const cards = computed(() => [
  { label: '品类数量', value: summary.value?.total, unit: '个', tone: 'violet', icon: '▣', foot: '全部建档品类' },
  { label: '在售品类数', value: summary.value?.published, unit: '个', tone: 'green', icon: '↗', foot: '已发布可供商品选用' },
  { label: '停售品类数', value: summary.value?.unpublished, unit: '个', tone: 'orange', icon: '○', foot: '草稿 / 停用 / 归档' },
])

function statusChipClass(status: CategoryStatus) {
  if (status === 'ENABLED') return 'chip-success'
  if (status === 'DRAFT') return 'chip-warn'
  if (status === 'DISABLED') return 'chip-danger'
  return 'chip-muted'
}

function formatPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—'
  return '¥' + Number(val).toFixed(2)
}

async function refreshSuppliers() {
  try {
    suppliers.value = await supplierOptions()
  } catch {
    suppliers.value = []
  }
}

async function load(page = 1, updateFilters = false) {
  const params = { ...(updateFilters ? filters : applied.value) }
  const [rows, totals] = await Promise.all([
    listCategories(params, page, data.value.size),
    categorySummary(),
    refreshSuppliers(),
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
  void run(async () => {
    await refreshSuppliers()
    current.value = undefined
    Object.assign(draft, emptyDraft())
    error.value = ''
    dialogMode.value = 'edit'
  })
}

function openEdit(item: CategoryItem) {
  void run(async () => {
    await refreshSuppliers()
    current.value = item
    Object.assign(draft, {
      code: item.code,
      name: item.name,
      shortName: item.shortName || '',
      alias: item.alias || '',
      iconKey: item.iconKey || '',
      description: item.description || '',
      defaultSupplierId: item.defaultSupplierId || '',
      sortOrder: item.sortOrder,
      status: item.status,
      published: item.published,
    })
    error.value = ''
    dialogMode.value = 'edit'
  })
}

function openView(item: CategoryItem) {
  void run(async () => {
    current.value = item
    relatedProducts.value = []
    dialogMode.value = 'view'
    try {
      const page = await listProducts({ categoryId: item.id }, 1, 50)
      relatedProducts.value = page.items
    } catch {
      relatedProducts.value = []
    }
  })
}

function openDelete(item: CategoryItem) {
  current.value = item
  error.value = ''
  dialogMode.value = 'delete'
}

function closeDialog() {
  if (busy.value) return
  dialogMode.value = 'closed'
  current.value = undefined
  relatedProducts.value = []
  error.value = ''
}

function submitEdit() {
  const editing = current.value
  void run(async () => {
    await saveCategory(draft, editing)
    dialogMode.value = 'closed'
    current.value = undefined
    await load(editing ? data.value.page : 1, !editing)
  }, editing ? '品类资料已更新' : '品类已创建')
}

function togglePublish(item: CategoryItem) {
  const next = !item.published
  void run(async () => {
    await setCategoryPublished(item, next)
    await load(data.value.page)
  }, next ? '品类已发布' : '品类已取消发布')
}

function confirmDelete() {
  const target = current.value
  if (!target) return
  void run(async () => {
    await deleteCategory(target)
    dialogMode.value = 'closed'
    current.value = undefined
    const targetPage = data.value.items.length === 1 ? Math.max(1, data.value.page - 1) : data.value.page
    await load(targetPage)
  }, '品类已删除')
}

onMounted(() => run(() => load()))
</script>

<template>
  <PageTitle
    eyebrow="MODULE 05 · CATEGORY"
    description="流程②：完成供应商建档后维护品类；品类 ID、编码与审计字段由后台自动生成，发布后可在商品列表 / 在售商品中选择。"
  />
  <StatStrip :cards="cards" />

  <section v-if="can('categories.create')" class="panel supply-operations">
    <div class="supply-actions">
      <button class="btn btn-primary" :disabled="busy" @click="openCreate">＋ 新增品类</button>
    </div>
  </section>

  <form class="panel filter-panel" @submit.prevent="run(() => load(1, true))">
    <div class="filter-row">
      <label class="field">
        <span>品类名称 / 编码</span>
        <input v-model.trim="filters.keyword" placeholder="请输入品类名称、简称或编码" maxlength="80" />
      </label>
      <label class="field">
        <span>品类状态</span>
        <select v-model="filters.status">
          <option value="">全部状态</option>
          <option value="ENABLED">启用</option>
          <option value="DISABLED">停用</option>
          <option value="DRAFT">草稿</option>
          <option value="ARCHIVED">归档</option>
        </select>
      </label>
      <label class="field">
        <span>发布状态</span>
        <select v-model="filters.published">
          <option value="">全部</option>
          <option value="true">已发布</option>
          <option value="false">待发布</option>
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
      <h2>品类管理清单</h2>
      <div class="right">
        <span class="count-badge">共 {{ data.total }} 条</span>
      </div>
    </div>

    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>序号</th>
            <th>图标</th>
            <th>品类名称</th>
            <th>品类 ID</th>
            <th>品类编码</th>
            <th>默认供应商</th>
            <th>关联商品数</th>
            <th>排序号</th>
            <th>品类状态</th>
            <th>发布状态</th>
            <th>更新时间</th>
            <th class="op-cell">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!data.items.length">
            <td colspan="12" class="empty-state">
              <span class="empty-icon">▣</span>
              暂无符合条件的品类记录
            </td>
          </tr>
          <tr v-for="(item, idx) in data.items" :key="item.id">
            <td class="idx">{{ (data.page - 1) * data.size + idx + 1 }}</td>
            <td><MasterThumb :image-key="item.iconKey" :alt="item.name" fallback="▣" /></td>
            <td>
              <strong class="strong">{{ item.name }}</strong>
              <span v-if="item.shortName || item.alias" class="cell-sub">
                {{ [item.shortName, item.alias].filter(Boolean).join(' · ') }}
              </span>
            </td>
            <td class="muted">{{ item.id }}</td>
            <td class="muted">{{ item.code }}</td>
            <td>{{ supplierLabel(item.defaultSupplierId) }}</td>
            <td><strong>{{ item.productCount }}</strong> 个</td>
            <td>{{ item.sortOrder }}</td>
            <td>
              <span class="chip" :class="statusChipClass(item.status)">
                {{ categoryStatusLabels[item.status] }}
              </span>
            </td>
            <td>
              <span class="chip" :class="item.published ? 'chip-success' : 'chip-warn'">
                {{ item.published ? '已发布' : '待发布' }}
              </span>
            </td>
            <td class="muted">{{ when(item.updatedAt) }}</td>
            <td class="op-cell">
              <div class="op-group">
                <button class="op-btn" :disabled="busy" @click="openView(item)">查看</button>
                <button v-if="can('categories.edit')" class="op-btn" :disabled="busy" @click="openEdit(item)">编辑</button>
                <button v-if="can('categories.publish')" class="op-btn" :disabled="busy" @click="togglePublish(item)">
                  {{ item.published ? '取消发布' : '发布' }}
                </button>
                <button
                  v-if="can('categories.delete')"
                  class="op-btn danger"
                  :disabled="busy || item.productCount > 0"
                  :title="item.productCount > 0 ? '存在关联商品，不可删除' : '删除该品类'"
                  @click="openDelete(item)"
                >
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
    size="lg"
    eyebrow="MODULE 05 · CATEGORY FORM"
    :title="current ? '编辑品类' : '新增品类'"
    description="品类 ID 与业务编码由后台自动生成，保存并发布后可在商品列表与在售商品中选择。"
    @close="closeDialog"
  >
    <form id="category-edit-form" @submit.prevent="submitEdit">
      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">1</span>
          <h4>品类信息</h4>
          <small>基础名称、默认供应商与图标配置</small>
        </div>
        <div class="form-grid">
          <div class="form-item">
            <label>品类名称<span class="req">*</span></label>
            <input v-model.trim="draft.name" required maxlength="80" placeholder="如：赛事级台呢" />
          </div>
          <div class="form-item">
            <label>品类简称</label>
            <input v-model.trim="draft.shortName" maxlength="40" placeholder="如：台呢" />
          </div>
          <div class="form-item">
            <label>品类别名</label>
            <input v-model.trim="draft.alias" maxlength="120" placeholder="同义词 / 俗称，方便搜索" />
          </div>
          <div class="form-item">
            <label>品类编码（业务编码）</label>
            <input
              v-model.trim="draft.code"
              :disabled="Boolean(current)"
              maxlength="64"
              placeholder="留空由系统自动生成，如 CAT000001"
            />
          </div>
          <div class="form-item">
            <label>品类状态</label>
            <select v-model="draft.status">
              <option value="ENABLED">启用</option>
              <option value="DRAFT">草稿</option>
              <option value="DISABLED">停用</option>
              <option value="ARCHIVED">归档</option>
            </select>
          </div>
          <div class="form-item">
            <label>发布状态</label>
            <select v-model="draft.published">
              <option :value="true">已发布</option>
              <option :value="false">待发布</option>
            </select>
          </div>
          <div class="form-item">
            <label>默认供应商</label>
            <select v-model="draft.defaultSupplierId">
              <option value="">暂不指定</option>
              <option v-for="s in suppliers" :key="s.id" :value="s.id">
                {{ s.shortName || s.name }}（{{ s.supplierCode }}）
              </option>
            </select>
          </div>
          <div class="form-item">
            <label>排序号</label>
            <input v-model.number="draft.sortOrder" type="number" min="0" max="9999" placeholder="越小越靠前" />
          </div>
          <div class="form-item span-2">
            <label>品类图标 / 品类图</label>
            <MasterImageUpload v-model="draft.iconKey" :disabled="busy" hint="上传后自动托管至公桶 COS 并实时展示缩略图" />
          </div>
          <div class="form-item span-2">
            <label>品类描述</label>
            <textarea v-model.trim="draft.description" rows="3" maxlength="500" placeholder="品类说明、适用范围与选品指引" />
          </div>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">2</span>
          <h4>系统自动生成字段（页面不录入）</h4>
          <small>以下字段由后台自动维护，仅作展示</small>
        </div>
        <div class="auto-grid">
          <div class="auto-item"><span>品类 ID（主键）</span><strong>{{ current?.id || '后台自动生成' }}</strong></div>
          <div class="auto-item"><span>创建时间</span><strong>{{ current ? when(current.createdAt) : '系统自动写入' }}</strong></div>
          <div class="auto-item"><span>更新时间</span><strong>{{ current ? when(current.updatedAt) : '系统自动写入' }}</strong></div>
        </div>
      </section>

      <p v-if="error" class="error" role="alert">{{ error }}</p>
    </form>

    <template #footer>
      <span class="dialog-footer-hint">{{ current ? `版本号 v${current.version}` : '保存后即可在商品列表与供应商档案中下拉选择' }}</span>
      <button type="button" class="btn" :disabled="busy" @click="closeDialog">取消</button>
      <button type="submit" form="category-edit-form" class="btn btn-primary" :disabled="busy">
        {{ busy ? '保存中…' : '保存' }}
      </button>
    </template>
  </EditorDialog>

  <EditorDialog
    v-if="dialogMode === 'view' && Boolean(current)"
    size="lg"
    eyebrow="MODULE 05 · CATEGORY DETAIL"
    :title="current ? `${current.name} · 品类详情` : '品类详情'"
    @close="closeDialog"
  >
    <template v-if="current">
      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">1</span>
          <h4>品类基础信息</h4>
        </div>
        <dl class="detail-kv cols-3">
          <div><dt>品类名称</dt><dd>{{ current.name }}</dd></div>
          <div><dt>品类简称</dt><dd>{{ current.shortName || '—' }}</dd></div>
          <div><dt>品类别名</dt><dd>{{ current.alias || '—' }}</dd></div>
          <div><dt>品类 ID</dt><dd>{{ current.id }}</dd></div>
          <div><dt>品类编码</dt><dd>{{ current.code }}</dd></div>
          <div><dt>默认供应商</dt><dd>{{ supplierLabel(current.defaultSupplierId) }}</dd></div>
          <div><dt>品类状态</dt><dd><span class="chip" :class="statusChipClass(current.status)">{{ categoryStatusLabels[current.status] }}</span></dd></div>
          <div><dt>发布状态</dt><dd><span class="chip" :class="current.published ? 'chip-success' : 'chip-warn'">{{ current.published ? '已发布' : '待发布' }}</span></dd></div>
          <div><dt>排序号</dt><dd>{{ current.sortOrder }}</dd></div>
          <div><dt>品类图标</dt><dd><MasterThumb :image-key="current.iconKey" :alt="current.name" fallback="▣" /></dd></div>
          <div><dt>创建时间</dt><dd>{{ when(current.createdAt) }}</dd></div>
          <div><dt>更新时间</dt><dd>{{ when(current.updatedAt) }}</dd></div>
          <div class="full"><dt>品类描述</dt><dd>{{ current.description || '—' }}</dd></div>
        </dl>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">2</span>
          <h4>品类下关联商品（{{ relatedProducts.length }}）</h4>
        </div>
        <div class="sub-table-wrap">
          <table class="sub-table">
            <thead>
              <tr>
                <th>商品名称</th>
                <th>商品编码</th>
                <th>销售价</th>
                <th>成本价</th>
                <th>SKU 数</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!relatedProducts.length">
                <td colspan="6" class="sub-empty">该品类下暂未建档商品</td>
              </tr>
              <tr v-for="p in relatedProducts" :key="p.id">
                <td><strong>{{ p.name }}</strong></td>
                <td class="muted">{{ p.code }}</td>
                <td class="money">{{ formatPrice(p.minBasePrice) }}</td>
                <td class="money">{{ formatPrice(p.minCostPrice) }}</td>
                <td>{{ p.skuCount }} 个</td>
                <td>
                  <span class="chip" :class="p.masterStatus === 'ACTIVE' ? 'chip-success' : 'chip-warn'">
                    {{ masterStatusLabels[p.masterStatus] }}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>
    <template #footer>
      <button type="button" class="btn btn-primary" @click="closeDialog">关闭</button>
    </template>
  </EditorDialog>

  <EditorDialog
    v-if="dialogMode === 'delete' && Boolean(current)"
    size="sm"
    title="确认删除品类"
    @close="closeDialog"
  >
    <p v-if="current">
      确认逻辑删除品类「<strong>{{ current.name }}</strong>」（<code>{{ current.code }}</code>）吗？删除后将不再在列表中显示。
    </p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <template #footer>
      <button type="button" class="btn" :disabled="busy" @click="closeDialog">取消</button>
      <button type="button" class="btn btn-danger" :disabled="busy" @click="confirmDelete">确认删除</button>
    </template>
  </EditorDialog>
</template>
