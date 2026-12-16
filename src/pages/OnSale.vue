<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref } from 'vue'
import { newRequestKey } from '../api/http'
import { listingLabels, loadListingLabels, productUnitLabel } from '../api/listingDisplay'
import {
  changeListingStatus,
  createListing,
  deleteListing,
  downloadListingTemplate,
  getCategoryOptions,
  getListing,
  getListingSupplierOptions,
  getListings,
  updateListing,
  type CategoryOption,
  type Listing,
  type ListingAction,
  type ListingDraft,
  type ListingFilters,
  type ListingPage,
  type ListingStatus,
  type SupplierOption,
} from '../api/listings'
import {
  exportListings,
  listingProductName,
  listingProductStatus,
  listingPublishingStatus,
  listingQuantity,
  listingUnit,
} from '../api/listingExport'
import EditorDialog from '../components/EditorDialog.vue'
import ListingImagePreview from '../components/ListingImagePreview.vue'
import PageTitle from '../components/PageTitle.vue'
import { hasGlobalPermission as can, linkFor } from '../router'
import { useTask } from '../task'
import ListingDetail from '../views/ListingDetail.vue'
import ListingEditor from '../views/ListingEditor.vue'

const ListingImportDialog = defineAsyncComponent(() => import('../views/ListingImportDialog.vue'))
const PromotionManager = defineAsyncComponent(() => import('../views/PromotionManager.vue'))

type StatusOperation = {
  action: ListingAction
  label: string
  target: ListingStatus
  consequence: string
}

const statusMeta = {
  PENDING: 'warn',
  ON_SALE: 'success',
  OFF_SHELF: 'muted',
}

const operations: StatusOperation[] = [
  { action: 'PUBLISH', label: '发布', target: 'ON_SALE', consequence: '发布后，小程序将展示这条规格。' },
  { action: 'UNPUBLISH', label: '取消发布', target: 'PENDING', consequence: '商品将回到待发布状态，小程序将隐藏这条规格。' },
  { action: 'OFF_SHELF', label: '停售', target: 'OFF_SHELF', consequence: '商品将标记为停售，小程序将隐藏这条规格。' },
]

type Dialog =
  | { kind: 'create' }
  | { kind: 'delete'; row: Listing }
  | { kind: 'detail' | 'edit'; row: Listing }
  | { kind: 'status'; row: Listing; operation: StatusOperation }

const pageSize = 10
const emptyFilters: ListingFilters = { productName: '', categoryCode: '', status: '', supplierCode: '' }
const filters = ref<ListingFilters>({ ...emptyFilters })
const table = ref<ListingPage | null>(null)
const labels = ref(listingLabels({}))
const categories = ref<CategoryOption[]>([])
const suppliers = ref<SupplierOption[]>([])
const dialog = ref<Dialog | null>(null)
const detail = ref<Listing | null>(null)
const editorUploading = ref(false)
const showImport = ref(false)
const showPromotions = ref(false)
const canImport = computed(() => can('onSale.import') && can('onSale.create'))
const cataloguePanel = ref<HTMLElement>()
let appliedFilters = { ...emptyFilters }
let attempt: { payload: string; key: string } | undefined

const { busy: loading, error: listError, run: runList } = useTask()
const { busy: dictLoading, error: dictError, run: runDicts } = useTask()
const { busy: categoryLoading, error: categoryError, run: runCategories } = useTask()
const { busy: supplierLoading, error: supplierError, run: runSuppliers } = useTask()
const { busy: dialogBusy, error: dialogError, notice, run: runDialog } = useTask()
const { busy: downloadBusy, error: downloadError, notice: downloadNotice, run: runDownload } = useTask()
const exportedCount = ref<number | null>(null)

const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })
const cards = computed(() => {
  const stats = table.value?.stats
  return [
    { label: '品类数量', value: stats?.publishedCategoryCount, unit: '个', tone: 'violet', icon: '▣', foot: '小程序在售品类', url: linkFor('categories') },
    { label: '商品数量', value: stats?.totalCount, unit: '个', tone: 'cyan', icon: '◈', foot: '已引入在售池' },
    { label: '在售商品数量', value: stats?.onSaleCount, unit: '个', tone: 'green', icon: '↗', foot: '小程序可见' },
    {
      label: '停售商品数量',
      value: stats ? stats.pendingCount + stats.offShelfCount : undefined,
      unit: '个',
      tone: 'orange',
      icon: '○',
      foot: [labels.value.status.OFF_SHELF, labels.value.status.PENDING].filter(Boolean).join(' / ') || '—',
    },
  ]
})

const dialogTitle = computed(() => {
  switch (dialog.value?.kind) {
    case 'create': return '新增 · 在售商品'
    case 'delete': return '删除未发布草稿'
    case 'edit': return '编辑 · 在售商品'
    case 'detail': return `查看 · ${detail.value?.productName ?? dialog.value.row.productName}`
    case 'status': return `确认${dialog.value.operation.label}`
    default: return ''
  }
})
const dialogEyebrow = computed(() => {
  switch (dialog.value?.kind) {
    case 'create': return 'CREATE LISTING'
    case 'edit': return 'EDIT LISTING'
    case 'detail': return 'LISTING DETAIL'
    case 'delete':
    case 'status': return 'CONFIRM'
    default: return ''
  }
})
const totalPages = computed(() => Math.max(1, Math.ceil((table.value?.total ?? 0) / (table.value?.size ?? pageSize))))
const pageNumbers = computed(() => {
  const current = table.value?.page ?? 1
  const last = totalPages.value
  if (last <= 7) return Array.from({ length: last }, (_, index) => index + 1)
  const neighbours = Array.from({ length: 5 }, (_, index) => current + index - 2)
  return [...new Set([1, ...neighbours.filter((n) => n > 1 && n < last), last])]
})

function loadPage(page = table.value?.page ?? 1, nextFilters = appliedFilters) {
  return runList(async () => {
    const result = await getListings(nextFilters, page, pageSize)
    const lastPage = Math.max(1, Math.ceil(result.total / result.size))
    table.value = page > lastPage ? await getListings(nextFilters, lastPage, pageSize) : result
    appliedFilters = nextFilters
  })
}

function loadCategories() {
  return runCategories(async () => {
    categories.value = (await getCategoryOptions()).items
  })
}

function loadLabels() {
  return runDicts(async () => {
    labels.value = await loadListingLabels()
    if (Object.values(labels.value).some(group => !Object.keys(group).length)) {
      throw new Error('部分字典未配置有效选项，请联系管理员检查配置。')
    }
  })
}

function loadSuppliers() {
  return runSuppliers(async () => {
    suppliers.value = (await getListingSupplierOptions()).items
  })
}

function downloadExport() {
  if (!can('onSale.export')) return
  exportedCount.value = null
  void runDownload(async () => { exportedCount.value = await exportListings() })
}

function downloadTemplate() {
  if (!canImport.value) return
  exportedCount.value = null
  void runDownload(downloadListingTemplate, '在售商品模板已下载。')
}

function search() {
  void loadPage(1, { ...filters.value, productName: filters.value.productName.trim() })
}

function resetFilters() {
  filters.value = { ...emptyFilters }
  search()
}

function loadDetail() {
  const current = dialog.value
  if (current?.kind !== 'detail' && current?.kind !== 'edit') return
  void runDialog(async () => {
    detail.value = await getListing(current.row.saleProductNo)
  })
}

function openDialog(next: Dialog) {
  detail.value = null
  editorUploading.value = false
  attempt = undefined
  dialogError.value = ''
  notice.value = ''
  dialog.value = next
  if (next.kind === 'detail' || next.kind === 'edit') loadDetail()
}

function closeDialog() {
  if (!dialogBusy.value && !editorUploading.value) dialog.value = null
}

function keyFor(payload: unknown) {
  const serialized = JSON.stringify(payload)
  if (attempt?.payload === serialized) return attempt.key
  const key = newRequestKey()
  attempt = { payload: serialized, key }
  return key
}

function save(draft: ListingDraft) {
  const current = dialog.value
  if (current?.kind === 'create' && can('onSale.create')) {
    void runDialog(async () => {
      await createListing(draft, keyFor(draft))
      dialog.value = null
      void loadPage(1)
    }, draft.status === 'ON_SALE' ? '在售商品已保存并发布。' : '商品草稿已保存。')
  } else if (current?.kind === 'edit' && can('onSale.edit') && detail.value) {
    const listing = detail.value
    void runDialog(async () => {
      await updateListing(listing, draft, keyFor(draft))
      dialog.value = null
      void loadPage()
    }, '商品修改已保存。')
  }
}

function changeStatus() {
  const current = dialog.value
  if (current?.kind !== 'status' || !can('onSale.status')) return
  const { row, operation } = current
  void runDialog(async () => {
    await changeListingStatus(row, operation.target, keyFor(operation.target))
    dialog.value = null
    void loadPage()
  }, `商品已${operation.label}。`)
}

function removeDraft() {
  const current = dialog.value
  if (current?.kind !== 'delete' || !can('onSale.delete') || !current.row.allowedActions.includes('DELETE')) return
  void runDialog(async () => {
    await deleteListing(current.row, keyFor(current.row.version))
    dialog.value = null
    void loadPage()
  }, '未发布草稿已删除。')
}

function listingSkuContext(row: Listing) {
  return `SKU 编码 ${row.skuCode}${row.spec ? ` · 规格 ${row.spec}` : ''}`
}

function actionsFor(row: Listing) {
  return operations.filter((operation) => labels.value.status[operation.target] && row.allowedActions.includes(operation.action))
}

function publishAction(row: Listing) {
  const action = listingPublishingStatus(row) === 'PUBLISHED' ? 'UNPUBLISH' : 'PUBLISH'
  return actionsFor(row).find((operation) => operation.action === action)
}

function changePublication(row: Listing) {
  if (!can('onSale.status')) return
  const operation = publishAction(row)
  if (operation) openDialog({ kind: 'status', row, operation })
}

onMounted(() => {
  void loadLabels()
  void loadPage()
  void loadCategories()
  void loadSuppliers()
})
</script>

<template>
  <PromotionManager v-if="showPromotions && can('onSale.promotions')" :labels="labels" @back="showPromotions = false" />
    <PageTitle />
    <div class="stat-grid">
      <component
        :is="card.url ? 'RouterLink' : 'button'" v-for="card in cards" :key="card.label"
        :to="card.url" :type="card.url ? undefined : 'button'"
        :class="['stat-card is-clickable', 'tone-' + card.tone]"
        @click="!card.url && cataloguePanel?.scrollIntoView({ block: 'start' })"
      >
        <span class="stat-head"><span class="stat-label">{{ card.label }}</span><span class="stat-icon" aria-hidden="true">{{ card.icon }}</span></span>
        <span class="stat-value listing-stat-value">{{ card.value ?? '—' }}<small class="unit">{{ card.unit }}</small></span>
        <span class="stat-foot">{{ card.foot }}</span>
      </component>
    </div>
    <section class="panel">
      <div class="toolbar listing-toolbar">
        <span class="toolbar-title">OPERATIONS · 操作区</span>
        <span class="spacer" aria-hidden="true"></span>
        <button v-if="can('onSale.promotions')" type="button" class="btn btn-soft" :disabled="dictLoading" @click="showPromotions = true">促销规则设置</button>
        <button
          v-if="canImport" type="button" class="btn" :disabled="downloadBusy"
          @click="downloadTemplate"
        >在售商品模板下载</button>
        <button v-if="canImport" type="button" class="btn" :disabled="dictLoading" @click="showImport = true">批量导入在售商品</button>
        <button v-if="can('onSale.create')" type="button" class="btn btn-primary" :disabled="dictLoading" @click="openDialog({ kind: 'create' })">
          新增在售商品
        </button>
      </div>
    </section>
    <section class="panel">
      <form class="filter-panel filter-row" @submit.prevent="search">
        <label class="field">
          <span>商品名称</span>
          <input v-model="filters.productName" type="search" placeholder="请输入商品名称" maxlength="100" />
        </label>
        <label class="field">
          <span>品类</span>
          <select v-model="filters.categoryCode" :disabled="categoryLoading || !!categoryError">
            <option value="">全部品类</option>
            <option v-for="category in categories" :value="category.categoryCode" :key="category.categoryCode">
              {{ category.categoryName }}
            </option>
          </select>
        </label>
        <label class="field">
          <span>商品状态</span>
          <select v-model="filters.status" :disabled="dictLoading || !Object.keys(labels.status).length">
            <option value="">全部状态</option>
            <option v-for="(label, status) in labels.status" :key="status" :value="status">
              {{ label }}
            </option>
          </select>
        </label>
        <label class="field">
          <span>供应商</span>
          <select v-model="filters.supplierCode" :disabled="supplierLoading || !!supplierError">
            <option value="">全部供应商</option>
            <option v-for="supplier in suppliers" :key="supplier.supplierCode" :value="supplier.supplierCode">
              {{ supplier.supplierName }}
            </option>
          </select>
        </label>
        <div class="filter-actions">
          <button class="btn btn-primary" :disabled="loading">查询</button>
          <button type="button" class="btn" :disabled="loading" @click="resetFilters">重置</button>
        </div>
      </form>
    </section>

    <p v-if="dictError" class="error" role="alert">
      在售商品或促销字典加载失败。{{ dictError }} <button class="btn btn-sm" @click="loadLabels">重试</button>
    </p>
    <p v-if="categoryError" class="error" role="alert">
      品类加载失败。{{ categoryError }} <button class="btn btn-sm" @click="loadCategories">重试</button>
    </p>
    <p v-if="supplierError" class="error" role="alert">
      供应商加载失败。{{ supplierError }} <button class="btn btn-sm" @click="loadSuppliers">重试</button>
    </p>
    <p v-if="listError" class="error" role="alert">
      {{ listError }} <button class="btn btn-sm" @click="search">重新查询</button>
    </p>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    <p v-if="downloadError" class="error" role="alert">{{ downloadError }}</p>
    <p v-if="downloadNotice" class="notice" role="status">{{ downloadNotice }}</p>
    <p v-else-if="exportedCount !== null" class="notice" role="status">已导出在售商品清单，共 {{ exportedCount }} 条。</p>

    <section ref="cataloguePanel" class="panel" :aria-busy="loading">
      <div class="panel-heading">
        <div><span class="eyebrow">DATA LIST</span><h2>在售商品清单</h2></div>
        <div class="right">
          <span class="count-badge">共 {{ table?.total ?? '—' }} 条</span>
          <button v-if="can('onSale.export')" class="btn btn-sm" type="button" :disabled="downloadBusy" @click="downloadExport">导出列表</button>
        </div>
      </div>
      <div v-if="table?.items.length" class="table-wrap">
        <table class="data-table listing-table">
          <thead>
            <tr>
              <th scope="col" class="listing-index">序号</th>
              <th scope="col" class="listing-photo">效果图</th>
              <th scope="col" class="listing-name">商品名称</th>
              <th scope="col">品类</th>
              <th scope="col">售卖价格</th>
              <th scope="col">成本价</th>
              <th scope="col">单位</th>
              <th scope="col">供应商名称</th>
              <th scope="col">库存</th>
              <th scope="col">累计销量</th>
              <th scope="col">发布状态</th>
              <th scope="col" class="state-cell">商品状态</th>
              <th scope="col" class="op-cell">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, index) in table.items" :key="row.saleProductNo">
              <td class="idx">{{ (table.page - 1) * table.size + index + 1 }}</td>
              <td>
                <div class="listing-cover">
                  <ListingImagePreview :image="row.coverImage" :alt="`${listingProductName(row)}效果图`" />
                </div>
              </td>
              <td class="listing-name" :title="listingSkuContext(row)">
                <b>{{ row.productName }}</b><br />
                <span class="muted">{{ row.saleProductNo }}</span>
                <span class="listing-sku-context">{{ listingSkuContext(row) }}</span>
              </td>
              <td>{{ row.categoryName }}</td>
              <td class="money">{{ currency.format(row.baseSalePrice) }}</td>
              <td class="money">{{ row.costPrice == null ? '—' : currency.format(row.costPrice) }}</td>
              <td>{{ listingUnit(row, labels.unit.CASE, labels.productUnit) }}</td>
              <td>{{ row.supplierName || '—' }}</td>
              <td>
                  <b :class="{ 'listing-stock-low': row.stockWarning && row.stockQuantity != null }">{{ listingQuantity(row.stockQuantity) }}</b>
                  <span v-if="row.stockWarning && row.stockQuantity != null" class="listing-stock-low" title="低于库存安全量" aria-label="低库存"> ⚠</span>
              </td>
              <td>{{ row.totalSalesQuantity == null ? '—' : `${listingQuantity(row.totalSalesQuantity)} ${productUnitLabel(labels.productUnit, row.baseUnit) || ''}` }}</td>
              <td>
                <span :class="`chip chip-${listingPublishingStatus(row) === 'PUBLISHED' ? 'success' : 'warn'}`">
                  {{ labels.publishing[listingPublishingStatus(row)] ?? '—' }}
                </span>
              </td>
              <td class="state-cell"><span :class="`chip chip-${statusMeta[listingProductStatus(row)]}`">{{ labels.status[listingProductStatus(row)] ?? '—' }}</span></td>
              <td class="op-cell">
                <div class="op-group">
                  <button type="button" class="op-btn" @click="openDialog({ kind: 'detail', row })">查看</button>
                  <button
                    v-if="can('onSale.edit') && row.allowedActions.includes('EDIT')"
                    type="button" class="op-btn" @click="openDialog({ kind: 'edit', row })"
                  >编辑</button>
                  <button
                    v-if="can('onSale.delete')"
                    type="button" class="op-btn danger" :disabled="!row.allowedActions.includes('DELETE')"
                    :title="row.allowedActions.includes('DELETE') ? '删除未发布草稿' : '仅可删除从未发布的草稿'"
                    @click="openDialog({ kind: 'delete', row })"
                  >删除</button>
                  <button
                    v-if="can('onSale.status')" type="button" class="op-btn muted" :disabled="!publishAction(row)"
                    :title="publishAction(row)?.label" @click="changePublication(row)"
                  >发布</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else-if="loading" class="empty-state" role="status">正在加载在售商品…</p>
      <p v-else-if="table && !listError" class="empty-state">没有符合条件的在售商品。</p>
      <nav v-if="table && !loading" class="pagination" aria-label="在售商品分页">
        <span>共 <b>{{ table.total }}</b> 条 · 每页 {{ table.size }} 条</span>
        <span class="pages">
          <button type="button" class="page-btn" aria-label="上一页" :disabled="table.page <= 1" @click="loadPage(table.page - 1)">‹</button>
          <button v-for="page in pageNumbers" :key="page" type="button" class="page-btn"
            :class="{ 'is-active': page === table.page }" :aria-current="page === table.page ? 'page' : undefined"
            @click="page !== table.page && loadPage(page)"
          >{{ page }}</button>
          <button type="button" class="page-btn" aria-label="下一页" :disabled="table.page >= totalPages" @click="loadPage(table.page + 1)">›</button>
        </span>
      </nav>
    </section>

    <ListingImportDialog v-if="showImport && canImport" :labels="labels" :can-edit="can('onSale.edit')" @close="showImport = false" @imported="loadPage()" />
    <EditorDialog
      v-if="dialog" :size="dialog.kind === 'delete' || dialog.kind === 'status' ? 'sm' : 'lg'"
      :title="dialogTitle" :eyebrow="dialogEyebrow"
      @close="closeDialog"
    >
      <p v-if="dialogError" class="error" role="alert">{{ dialogError }}</p>
      <ListingEditor
        v-if="dialog.kind === 'create' || (dialog.kind === 'edit' && detail)"
        :listing="dialog.kind === 'create' ? null : detail"
        :labels="labels"
        :busy="dialogBusy"
        @cancel="closeDialog"
        @save="save"
        @uploading="editorUploading = $event"
      />
      <template v-else-if="dialog.kind === 'delete'">
        <p><strong>{{ dialog.row.productName }}</strong> · {{ dialog.row.skuCode }}</p>
        <p>删除此规格的未发布货架草稿。</p>
      </template>
      <template v-else-if="dialog.kind === 'status'">
        <p><strong>{{ dialog.row.productName }}</strong> · {{ dialog.row.skuCode }}</p>
        <p>{{ dialog.operation.consequence }}</p>
      </template>
      <ListingDetail v-else-if="detail" :listing="detail" :labels="labels" />
      <p v-else-if="dialogBusy" role="status">正在加载商品详情…</p>
      <button v-else-if="dialogError" type="button" class="btn" @click="loadDetail">重试</button>
      <template #footer>
        <template v-if="dialog.kind === 'detail'">
          <button type="button" class="btn" @click="closeDialog">关闭</button>
          <button
            v-if="detail && can('onSale.edit') && detail.allowedActions.includes('EDIT')"
            type="button" class="btn btn-primary" @click="openDialog({ kind: 'edit', row: detail })"
          >编辑</button>
        </template>
        <template v-else-if="dialog.kind === 'delete'">
          <button type="button" class="btn" :disabled="dialogBusy" @click="closeDialog">取消</button>
          <button type="button" class="btn btn-danger" :disabled="dialogBusy" @click="removeDraft">
            {{ dialogBusy ? '正在删除…' : '确认删除草稿' }}
          </button>
        </template>
        <template v-else-if="dialog.kind === 'status'">
          <button type="button" class="btn" :disabled="dialogBusy" @click="closeDialog">取消</button>
          <button type="button" class="btn btn-primary" :disabled="dialogBusy" @click="changeStatus">
            {{ dialogBusy ? '处理中…' : `确认${dialog.operation.label}` }}
          </button>
        </template>
        <template v-else>
          <span v-if="detail" class="listing-editor-hint">记录编号：{{ detail.saleProductNo }}</span>
          <span v-else-if="dialog.kind === 'create'" class="listing-editor-hint">保存后加入在售商品列表，可再设置商品发布状态。</span>
          <button type="button" class="btn" :disabled="dialogBusy || editorUploading" @click="closeDialog">取消</button>
          <button type="submit" form="listing-edit-form" class="btn btn-primary"
            :disabled="dialogBusy || editorUploading || (dialog.kind === 'edit' && !detail)"
          >{{ dialogBusy ? '保存中…' : dialog.kind === 'edit' ? '保存修改' : '保存' }}</button>
        </template>
      </template>
    </EditorDialog>
</template>

<style scoped>
.listing-toolbar { border-bottom: 0; }
.listing-table { min-width: 1220px; }
.listing-table th { padding-block: 12px; }
.listing-table td { padding-block: 12px; }
.listing-table .listing-index { width: 56px; }
.listing-table .listing-photo { width: 70px; }
.listing-table .listing-name { min-width: 150px; max-width: 235px; white-space: normal; overflow-wrap: anywhere; }
.listing-sku-context { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.listing-table .op-btn:disabled { color: var(--text-3); background: transparent; cursor: not-allowed; }
.listing-table .op-cell { width: 168px; min-width: 168px; }
.listing-table .state-cell { --pin-right: 168px; }
.listing-stock-low { color: var(--danger); }
.listing-cover { width: 38px; height: 38px; }
.listing-stat-value { display: block; }
.listing-editor-hint { margin-right: auto; color: var(--text-3); font-size: 11px; }
.panel { scroll-margin-top: 76px; }
</style>
