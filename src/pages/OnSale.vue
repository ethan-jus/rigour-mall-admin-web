<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { newRequestKey } from '../api/http'
import { listingLabels, listingStatusActions, loadListingLabels, productUnitLabel, type StatusOperation } from '../api/listingDisplay'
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
  type ListingDraft,
  type ListingFilters,
  type ListingPage,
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
import Pager from '../components/Pager.vue'
import { hasGlobalPermission as can, linkFor } from '../router'
import { pageTurnFrom, useListTask } from '../views/useListTask'
import { useTask } from '../task'
import { resolveListPage, type PageTurn } from '../api/listPage'
import { toast } from '../toast'
import ListingDetail from '../views/ListingDetail.vue'
import { canChangeListingSku, supplierLabels } from '../views/listingSelection'
import ListingEditor from '../views/ListingEditor.vue'

const ListingImportDialog = defineAsyncComponent(() => import('../views/ListingImportDialog.vue'))
const PromotionManager = defineAsyncComponent(() => import('../views/PromotionManager.vue'))

const statusMeta = {
  PENDING: 'warn',
  ON_SALE: 'success',
  OFF_SHELF: 'muted',
}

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
const supplierNames = computed(() => supplierLabels(suppliers.value))
const dialog = ref<Dialog | null>(null)
// 每次打开单独跟踪读取，关闭后允许立即重开，旧请求不再回填或报错。
const detailTask = shallowRef<ReturnType<typeof useTask>>()
onBeforeUnmount(() => {
  detailTask.value = undefined
  pending?.controller.abort()
  pending = undefined
})
const detail = ref<Listing | null>(null)
const editorUploading = ref(false)
const showImport = ref(false)
const showPromotions = ref(false)
const canImport = computed(() => can('onSale') && can('onSale.import'))
const cataloguePanel = ref<HTMLElement>()
let appliedFilters = { ...emptyFilters }
let attempt: { payload: string; key: string } | undefined

const { busy: loading, error: listError, run: runList } = useListTask()
const { busy: dictLoading, error: dictError, run: runDicts } = useTask()
const { busy: categoryLoading, error: categoryError, run: runCategories } = useTask()
const { busy: supplierLoading, error: supplierError, run: runSuppliers } = useTask()
const { busy: dialogBusy, run: runDialog } = useTask()
const { busy: exportBusy, run: runDownload } = useTask()
const { busy: templateBusy, run: runTemplate } = useTask()

const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', maximumFractionDigits: 4 })
const cards = computed(() => {
  const stats = listError.value ? undefined : table.value?.stats
  return [
    { label: '品类数量', value: stats?.publishedCategoryCount, unit: '个', tone: 'violet', icon: '▣', foot: '已发布品类', categories: true, url: can('categories') ? linkFor('categories') : undefined },
    { label: '商品数量', value: stats?.totalCount, unit: '个', tone: 'cyan', icon: '◈', foot: '已引入在售池' },
    { label: '在售商品数量', value: stats?.onSaleCount, unit: '个', tone: 'green', icon: '↗', foot: stats?.visibleCount == null ? '按货架状态统计' : '小程序可见 ' + stats.visibleCount + ' 个' },
    { label: '停售商品数量', value: stats ? stats.offShelfCount + stats.pendingCount : undefined, unit: '个', tone: 'orange', icon: '○', foot: '停售 / 待发布' },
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
const dialogDescription = computed(() => {
  if (dialog.value?.kind === 'create') return '商品名称与搜索合并，效果图支持 1–10 张，保存后可在商品详情中预览全部图片。'
  if (dialog.value?.kind === 'edit' && detail.value) {
    return canChangeListingSku(detail.value) && can('onSale.edit')
      ? '此草稿从未发布且没有业务引用，可重新选择规格。保存前请核对箱规、描述和效果图。'
      : '当前记录不可更换商品规格。效果图支持 1–10 张，保存后可在商品详情中预览全部图片。'
  }
  return undefined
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

type ListRequest = { page: number; filters: typeof appliedFilters; turn?: PageTurn }
let pending: (ListRequest & { controller: AbortController }) | undefined
let requested: ListRequest = { page: 1, filters: appliedFilters }

function turnPage(page: number) {
  if (!table.value || loading.value) return
  return loadPage(page, appliedFilters, false, pageTurnFrom(table.value.total, () => {
    requested = { page: 1, filters: appliedFilters }
  }))
}

function loadPage(page = table.value?.page ?? 1, nextFilters = appliedFilters, searchOnly = false, turn?: PageTurn) {
  // 查询可被新条件替换，重复点击相同查询复用在途读取，保存后则始终强制刷新。
  if (searchOnly && pending?.page === page && JSON.stringify(pending.filters) === JSON.stringify(nextFilters)) return
  pending?.controller.abort()
  requested = { page, filters: nextFilters, turn }
  pending = { ...requested, controller: new AbortController() }
  if (loading.value) return
  return runList(async () => {
    while (pending) {
      const { page, filters, turn, controller: { signal } } = pending
      try {
        const result = await getListings(filters, page, pageSize, signal)
        if (signal.aborted) continue
        const current = await resolveListPage(page, result, target => getListings(filters, target, pageSize, signal), turn)
        if (signal.aborted) continue
        table.value = current
        appliedFilters = filters
      } catch (cause) {
        if (!signal.aborted) throw cause
      } finally {
        if (!signal.aborted) pending = undefined
      }
    }
  })
}

function jumpToCatalogue() {
  if (!loading.value && table.value && table.value.page !== 1) void turnPage(1)
  cataloguePanel.value?.scrollIntoView({ block: 'start' })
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
  if (!can('onSale') || !can('onSale.export')) return
  void runDownload(async () => {
    const count = await exportListings()
    toast(`已导出在售商品清单，共 ${count} 条。`)
  })
}

function downloadTemplate() {
  if (!canImport.value) return
  void runTemplate(downloadListingTemplate, '在售商品模板已下载。')
}

function search() {
  void loadPage(1, { ...filters.value, productName: filters.value.productName.trim() }, true)
}

function resetFilters() {
  filters.value = { ...emptyFilters }
  search()
}

function loadDetail() {
  const current = dialog.value
  if (current?.kind !== 'detail' && current?.kind !== 'edit') return
  const task = detailTask.value ??= useTask()
  void task.run(async () => {
    try {
      const result = await getListing(current.row.saleProductNo)
      if (detailTask.value === task) detail.value = result
    } catch (cause) {
      if (detailTask.value === task) throw cause
    }
  })
}

// 权限或详情返回的可用操作变化时，已打开的编辑器与确认按钮也同时收回。
function authorized(next: Dialog) {
  if (!can('onSale')) return false
  switch (next.kind) {
    case 'create': return can('onSale.create')
    case 'delete': return can('onSale.delete') && next.row.allowedActions.includes('DELETE')
    case 'status': return actionsFor(next.row).some(item =>
      item.action === next.operation.action && item.target === next.operation.target)
    case 'detail': return next.row.allowedActions.includes('VIEW')
    case 'edit': return can('onSale.edit') && next.row.allowedActions.includes('EDIT')
  }
}

function openDialog(next: Dialog) {
  if (dialogBusy.value || editorUploading.value || !authorized(next)) return
  detailTask.value = undefined
  detail.value = null
  editorUploading.value = false
  attempt = undefined
  dialog.value = next
  if (next.kind === 'detail' || next.kind === 'edit') loadDetail()
}

function closeDialog() {
  if (dialogBusy.value || editorUploading.value) return
  detailTask.value = undefined
  dialog.value = null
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
  if (!current || !authorized(current)) return
  if (current.kind === 'create') {
    if (draft.status && draft.status !== 'PENDING' && !(draft.status === 'ON_SALE' && can('onSale.status'))) return
    void runDialog(async () => {
      await createListing(draft, keyFor(draft))
      dialog.value = null
      void loadPage(1)
    }, draft.status === 'ON_SALE' ? '在售商品已保存并发布。' : '商品草稿已保存。')
  } else if (current.kind === 'edit' && detail.value?.allowedActions.includes('EDIT')) {
    const listing = detail.value
    if (draft.status && draft.status !== listing.status && !actionsFor(listing).some(item => item.target === draft.status)) return
    void runDialog(async () => {
      await updateListing(listing, draft, keyFor(draft))
      dialog.value = null
      void loadPage()
    }, '商品修改已保存。')
  }
}

function changeStatus() {
  const current = dialog.value
  if (current?.kind !== 'status' || !authorized(current)) return
  const { row, operation } = current
  void runDialog(async () => {
    await changeListingStatus(row, operation.target, keyFor(operation.target))
    dialog.value = null
    void loadPage()
  }, `商品已${operation.label}。`)
}

function removeDraft() {
  const current = dialog.value
  if (current?.kind !== 'delete' || !authorized(current)) return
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
  return listingStatusActions(labels.value, row, can('onSale.status'))
}

onMounted(() => {
  if (!can('onSale')) return
  void loadLabels()
  void loadPage()
  void loadCategories()
  void loadSuppliers()
})
</script>

<template>
  <template v-if="can('onSale')">
    <PromotionManager v-if="showPromotions && can('onSale.promotions')" :labels="labels" @back="showPromotions = false" />
    <PageTitle
      eyebrow="MODULE 10 · ON-SALE GOODS"
      description="新增在售商品时搜索商品名称即可自动带出品类、售价、效果图、描述、单位与供应商，发布后同步到小程序商城。"
    />
    <div class="stat-grid">
      <component
        :is="card.url ? 'RouterLink' : card.categories ? 'article' : 'button'" v-for="card in cards" :key="card.label"
        :to="card.url" :type="card.categories ? undefined : 'button'"
        :class="['stat-card', 'tone-' + card.tone, { 'is-clickable': card.url || !card.categories }]"
        @click="!card.categories && jumpToCatalogue()"
      >
        <span class="stat-head"><span class="stat-label">{{ card.label }}</span><span class="stat-icon" aria-hidden="true">{{ card.icon }}</span></span>
        <span class="stat-value listing-stat-value">{{ card.value ?? '—' }}<small class="unit">{{ card.unit }}</small></span>
        <span class="stat-foot">{{ card.foot }}</span>
      </component>
    </div>
    <section v-if="can('onSale.promotions') || canImport || can('onSale.create')" class="panel">
      <div class="toolbar listing-toolbar">
        <span class="toolbar-title" aria-hidden="true">OPERATIONS · 操作区</span>
        <span class="spacer" aria-hidden="true"></span>
        <button v-if="can('onSale.promotions')" type="button" class="btn btn-soft" :disabled="dictLoading" @click="showPromotions = true"><span aria-hidden="true">🎁</span> 促销规则设置</button>
        <button
          v-if="canImport" type="button" class="btn" :disabled="templateBusy"
          @click="downloadTemplate"
        ><span aria-hidden="true">⇩</span> {{ templateBusy ? '正在下载模板…' : '在售商品模板下载' }}</button>
        <button v-if="canImport" type="button" class="btn" :disabled="dictLoading || loading" @click="showImport = true"><span aria-hidden="true">⇧</span> 批量导入在售商品</button>
        <button v-if="can('onSale.create')" type="button" class="btn btn-primary" :disabled="dictLoading || loading" @click="openDialog({ kind: 'create' })">
          <span aria-hidden="true">＋</span> 新增在售商品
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
          <button v-if="categoryError" type="button" class="btn" @click="loadCategories">重新加载品类</button>
          <select v-else v-model="filters.categoryCode" :disabled="categoryLoading">
            <option value="">全部品类</option>
            <option v-for="category in categories" :value="category.categoryCode" :key="category.categoryCode">
              {{ category.categoryName }}
            </option>
          </select>
        </label>
        <label class="field">
          <span>商品状态</span>
          <button v-if="dictError" type="button" class="btn" @click="loadLabels">重新加载字典</button>
          <select v-else v-model="filters.status" :disabled="dictLoading || !Object.keys(labels.status).length">
            <option value="">全部状态</option>
            <option v-for="(label, status) in labels.status" :key="status" :value="status">
              {{ label }}
            </option>
          </select>
        </label>
        <label class="field">
          <span>供应商</span>
          <button v-if="supplierError" type="button" class="btn" @click="loadSuppliers">重新加载供应商</button>
          <select v-else v-model="filters.supplierCode" :disabled="supplierLoading">
            <option value="">全部供应商</option>
            <option v-for="supplier in suppliers" :key="supplier.supplierCode" :value="supplier.supplierCode">
              {{ supplierNames.get(supplier.supplierCode) }}
            </option>
          </select>
        </label>
        <div class="filter-actions">
          <button class="btn btn-primary" :aria-busy="loading">{{ listError ? '重新查询' : '查询' }}</button>
          <button type="button" class="btn" @click="resetFilters">重置</button>
        </div>
      </form>
    </section>

    <section ref="cataloguePanel" class="panel" :aria-busy="loading">
      <div class="panel-heading">
        <div><span class="eyebrow">DATA LIST</span><h2>在售商品清单</h2></div>
        <div class="right">
          <span class="count-badge">共 {{ loading || listError ? '—' : table?.total ?? '—' }} 条</span>
          <button v-if="can('onSale.export')" class="btn btn-sm" type="button" title="导出全部在售商品，不受当前筛选条件限制" :disabled="exportBusy" @click="downloadExport">{{ exportBusy ? '正在导出…' : '导出列表' }}</button>
        </div>
      </div>
      <div class="table-wrap listing-table-wrap" role="region" aria-label="在售商品表格" tabindex="0">
        <table class="data-table listing-table">
          <colgroup>
            <col style="width: 4%" /><col style="width: 5%" /><col style="width: 14%" />
            <col style="width: 7.5%" /><col style="width: 9%" /><col style="width: 7.5%" />
            <col style="width: 8%" /><col style="width: 7.5%" /><col style="width: 4%" />
            <col style="width: 6.5%" /><col span="2" style="width: 6%" /><col style="width: 15%" />
          </colgroup>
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
          <tbody v-if="table && !loading && !listError">
            <tr v-for="(row, index) in table.items" :key="row.saleProductNo">
              <td class="idx">{{ (table.page - 1) * table.size + index + 1 }}</td>
              <td>
                <div class="listing-cover">
                  <ListingImagePreview :image="row.coverImage" :alt="`${listingProductName(row)}效果图`" />
                </div>
              </td>
              <td class="listing-name" :title="listingSkuContext(row)">
                <b>{{ listingProductName(row) }}</b><br />
                <span class="muted">{{ row.saleProductNo }}</span>
                <span class="listing-sku-context">{{ listingSkuContext(row) }}</span>
              </td>
              <td>{{ row.categoryName }}</td>
              <td class="money">{{ currency.format(row.baseSalePrice) }} / {{ productUnitLabel(labels.productUnit, row.baseUnit) || '—' }}</td>
              <td class="money">{{ row.costPrice == null ? '—' : currency.format(row.costPrice) }}</td>
              <td>{{ listingUnit(row, labels.unit.CASE, labels.productUnit) }}</td>
              <td :title="row.supplierName || undefined">{{ (row.supplierCode && supplierNames.get(row.supplierCode)) || row.supplierName || '—' }}</td>
              <td>
                  <b :class="{ 'listing-stock-low': row.stockWarning && row.stockQuantity != null }">{{ listingQuantity(row.stockQuantity) }}</b>
                  <span v-if="row.stockWarning && row.stockQuantity != null" class="listing-stock-low" title="达到或低于安全库存" aria-label="低库存"> ⚠</span>
              </td>
              <td title="累计销量按进入履约的实购件数统计，净销量扣除已冲减应收或已退款的退货件数">
                {{ row.totalSalesQuantity == null ? '—' : `${listingQuantity(row.totalSalesQuantity)} ${productUnitLabel(labels.productUnit, row.baseUnit) || ''}` }}
                <div v-if="row.netSalesQuantity != null" class="muted">净销量 {{ listingQuantity(row.netSalesQuantity) }} {{ productUnitLabel(labels.productUnit, row.baseUnit) }}</div>
              </td>
              <td>
                <span :class="`chip chip-${listingPublishingStatus(row) === 'PUBLISHED' ? 'success' : 'warn'}`">
                  {{ labels.publishing[listingPublishingStatus(row)] ?? '—' }}
                </span>
              </td>
              <td class="state-cell"><span :class="`chip chip-${statusMeta[listingProductStatus(row)]}`">{{ labels.status[listingProductStatus(row)] ?? '—' }}</span></td>
              <td class="op-cell">
                <div class="op-group">
                  <button v-if="row.allowedActions.includes('VIEW')" :disabled="loading" type="button" class="op-btn" @click="openDialog({ kind: 'detail', row })">查看</button>
                  <button
                    v-if="can('onSale.edit') && row.allowedActions.includes('EDIT')"
                    type="button" class="op-btn" :disabled="loading" @click="openDialog({ kind: 'edit', row })"
                  >编辑</button>
                  <button
                    v-if="can('onSale.delete') && row.allowedActions.includes('DELETE')"
                    type="button" class="op-btn danger" :disabled="loading" title="删除未发布草稿"
                    @click="openDialog({ kind: 'delete', row })"
                  >删除</button>
                  <button
                    v-for="operation in actionsFor(row)" :key="operation.action"
                    type="button" class="op-btn" :disabled="loading" :class="{ danger: operation.action === 'OFF_SHELF' }"
                    @click="openDialog({ kind: 'status', row, operation })"
                  >{{ operation.label }}</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="listError" class="empty-state">清单加载失败。
        <button type="button" class="btn btn-sm" @click="loadPage(requested.page, requested.filters, false, requested.turn)">重试</button>
      </p>
      <p v-else-if="loading" class="empty-state" role="status">正在加载在售商品…</p>
      <p v-else-if="!table?.items.length" class="empty-state">没有符合条件的在售商品。</p>
      <Pager
        v-if="table && !listError" numbered aria-label="在售商品分页"
        :page="table.page" :size="table.size" :total="table.total" :busy="loading" @change="turnPage"
      />
    </section>

    <ListingImportDialog
      v-if="showImport && canImport" :labels="labels" :can-edit="can('onSale.edit')"
      :template-busy="templateBusy" @download="downloadTemplate" @close="showImport = false" @imported="loadPage()"
    />
    <EditorDialog
      v-if="dialog && authorized(dialog)" :size="dialog.kind === 'delete' || dialog.kind === 'status' ? 'sm' : 'lg'"
      class="listing-dialog" :title="dialogTitle" :eyebrow="dialogEyebrow" :description="dialogDescription"
      @close="closeDialog"
    >
      <ListingEditor
        v-if="dialog.kind === 'create' || (dialog.kind === 'edit' && detail?.allowedActions.includes('EDIT'))"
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
      <p v-else-if="dialog.kind === 'edit' && detail" role="status">商品状态或权限已变化，请关闭后刷新列表。</p>
      <ListingDetail v-else-if="detail" :listing="detail" :labels="labels" />
      <p v-else-if="detailTask?.busy.value" role="status">正在加载商品详情…</p>
      <button v-else-if="detailTask?.error.value" type="button" class="btn" @click="loadDetail">重试</button>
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
          <button v-if="dialog.kind === 'create' || detail?.allowedActions.includes('EDIT')" type="submit" form="listing-edit-form" class="btn btn-primary"
            :disabled="dialogBusy || editorUploading || (dialog.kind === 'edit' && !detail)"
          >{{ dialogBusy ? '保存中…' : dialog.kind === 'edit' ? '保存修改' : '保存' }}</button>
        </template>
      </template>
    </EditorDialog>
  </template>
</template>

<style scoped>
@media (min-width: 1051px) and (max-width: 1500px) {
  .page-heading, .stat-grid, .panel { margin-inline: -8px; }
}
.listing-toolbar { border-bottom: 0; }
.listing-toolbar .toolbar-title { font-size: 10.5px; letter-spacing: .14em; color: var(--text-3); }
.listing-toolbar .btn { display: inline-flex; gap: 6px; align-items: center; }
/* 让长名称、供应商和操作组在各自的列内换行，避免挤压相邻表头。 */
.listing-table-wrap { container-type: inline-size; }
.listing-table { min-width: 950px; table-layout: fixed; }
.listing-table th, .listing-table td {
  padding: 12px clamp(4px, 2cqi - 15px, 12px);
  white-space: normal;
  overflow-wrap: anywhere;
}
.listing-table .listing-photo, .listing-table td:nth-child(2) { padding-inline: 4px; }
.listing-table .chip { gap: 3px; padding-inline: 5px; max-width: 100%; white-space: normal; }
.listing-table .op-group { flex-wrap: wrap; gap: 2px; }
.listing-table th { padding-block: 11px; }
.listing-table .op-btn { padding-inline: 4px; }
.listing-table .state-cell { --pin-right: 15%; }
.listing-sku-context { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@container (width < 950px) {
  .listing-table .state-cell, .listing-table .op-cell { position: static; box-shadow: none; }
}
.listing-stock-low { color: var(--danger); }
.listing-cover { width: 38px; height: 38px; }
.listing-stat-value { display: block; }
.listing-dialog :deep(.reference-dialog-heading) { padding-top: 18px; font-size: 16px; }
.listing-editor-hint { margin-right: auto; color: var(--text-3); font-size: 11px; overflow-wrap: anywhere; }
@media (max-width: 500px) {
  .listing-editor-hint { flex-basis: 100%; }
}
.panel { scroll-margin-top: 76px; }
</style>
