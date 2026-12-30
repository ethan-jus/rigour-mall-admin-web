<script setup lang="ts">
import BusinessDate from '../components/BusinessDate.vue'
import { computed, onMounted, ref, watch } from 'vue'
import { formatCatalogTime } from '../api/catalogTime'
import { validateRequired } from '../fieldValidation'
import { ApiError } from '../api/http'
import {
  createHotManual, getHotCategories, getHotListings, updateHotManual,
  type HotListing, type HotManualRow, type HotOption,
} from '../api/hotProducts'
import type { HotLabels } from '../api/homeContentDisplay'
import type { Page } from '../api/system'
import EditorDialog from '../components/EditorDialog.vue'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'
import { useToastError } from '../toast'
import { imageAddress } from './bannerContent'
import { hotManualDraft, hotManualPreview, hotPrice, rowNoMax, toHotManualConfig } from './hotContent'
import { createUuidKey } from './requestKey'

const props = defineProps<{
  detail?: HotManualRow
  labels: HotLabels
}>()
const emit = defineEmits<{ close: []; saved: [] }>()
const { busy, run } = useTask()
const { busy: loading, error: categoryError, run: loadCategories } = useTask()
const listingError = useToastError()
const fields = ref<HTMLFieldSetElement>()
const draft = ref(hotManualDraft(props.detail))
const categoryCode = ref(props.detail?.categoryCode ?? '')
const categories = ref<HotOption[]>([])
const listings = ref<Page<HotListing>>()
const keyword = ref('')
const searching = ref(false)
const locked = ref(false)
const requestKey = createUuidKey()
let searchId = 0
const canSave = computed(() => can('banners') && can(props.detail ? 'banners.hot.edit' : 'banners.hot.create'))
const selectedCategory = computed(() => categories.value.find(item => item.categoryCode === categoryCode.value))
const selectedListing = computed(() => listings.value?.items.find(item => item.saleProductNo === draft.value.saleProductNo))
const chosenListing = ref<{ saleProductNo: string; productName: string }>()
const listingName = computed(() => selectedListing.value?.productName
  ?? (chosenListing.value?.saleProductNo === draft.value.saleProductNo ? chosenListing.value.productName : ''))
const preview = computed(() => hotManualPreview(props.detail, draft.value.saleProductNo, listingName.value))
const productName = computed(() => preview.value.productName)
const previewImage = computed(() => imageAddress(preview.value.imageUrl))
const previewFailed = ref(false)
watch(previewImage, () => {
  previewFailed.value = false
})

function rememberListing() {
  chosenListing.value = selectedListing.value
    ? { saleProductNo: draft.value.saleProductNo, productName: selectedListing.value.productName }
    : undefined
}

function fetchCategories() {
  return loadCategories(async () => {
    categories.value = await getHotCategories()
  })
}

onMounted(() => {
  if (!canSave.value) return
  fetchCategories()
  if (categoryCode.value) search()
})

async function search(page = 1) {
  if (!categoryCode.value) return
  const id = ++searchId
  searching.value = true
  listingError.value = ''
  try {
    const result = await getHotListings(categoryCode.value, keyword.value.trim(), page)
    if (id === searchId) listings.value = result
  } catch (cause) {
    if (id !== searchId) return
    listings.value = undefined
    listingError.value = cause instanceof Error ? cause.message : '读取在售商品失败'
  } finally {
    if (id === searchId) searching.value = false
  }
}

function changeCategory() {
  searchId++
  searching.value = false
  listings.value = undefined
  chosenListing.value = undefined
  draft.value.saleProductNo = ''
  keyword.value = ''
  search()
}

function save() {
  if (!canSave.value || busy.value || locked.value) return
  if (!fields.value || !validateRequired(fields.value)) return
  run(async () => {
    const config = toHotManualConfig(draft.value)
    try {
      if (props.detail) await updateHotManual(props.detail, config)
      else await createHotManual(config, requestKey)
    } catch (cause) {
      if (!(cause instanceof ApiError) || cause.status >= 500 || cause.status === 408) {
        locked.value = true
        throw new Error(`${cause instanceof Error ? cause.message : '网络异常'}。请关闭后刷新列表，先核对保存结果。`)
      }
      if (cause.status === 409 || cause.status === 404) {
        locked.value = true
        throw new Error(`${cause.message}。请关闭后刷新列表，再重新编辑。`)
      }
      throw cause
    }
    emit('saved')
  })
}
</script>

<template>
  <EditorDialog
    size="lg" :title="detail ? '编辑手动热销配置' : '新增手动热销配置'"
    description="请选择公开可买的在售商品，并确认排号、左右位置及展示排期。"
    @close="!busy && emit('close')"
  >
    <div class="layout">
      <fieldset ref="fields" class="form-stack" :disabled="busy || locked">
        <div v-if="detail" class="field">
          <span>管理状态</span>
          <strong>
            {{ labels.statuses[detail.status] || detail.status }}
            · {{ labels.phases[detail.displayPhase] || detail.displayPhase }}
          </strong>
          <small>首次生效 {{ detail.firstEnabledAt ? formatCatalogTime(detail.firstEnabledAt) : '尚未生效' }}</small>
          <span v-if="detail.invalidReason" class="warning">{{ detail.invalidReason }}</span>
        </div>
        <label class="field">
          <span>品类 *</span>
          <select v-model="categoryCode" required :disabled="loading" @change="changeCategory">
            <option value="" disabled>{{ loading ? '读取中…' : '选择小程序可见品类' }}</option>
            <option v-if="categoryCode && !selectedCategory" :value="categoryCode" disabled>
              {{ categoryCode }}（暂不可用）
            </option>
            <option v-for="item in categories" :key="item.categoryCode" :value="item.categoryCode">
              {{ item.categoryName }} · {{ item.categoryCode }}
            </option>
          </select>
        </label>
        <button v-if="categoryError" type="button" class="btn btn-sm" @click="fetchCategories">重试</button>
        <span v-else-if="!loading && !categories.length" class="muted">暂无可选品类</span>
        <div class="lookup">
          <label class="field">
            <span>搜索在售商品</span>
            <input v-model="keyword" maxlength="100" placeholder="按商品名称或编码搜索" @keyup.enter="search()" />
          </label>
          <button type="button" class="btn" :disabled="searching || !categoryCode" @click="search()">搜索</button>
        </div>
        <label class="field">
          <span>在售商品 *</span>
          <select v-model="draft.saleProductNo" required :disabled="searching || !categoryCode" @change="rememberListing">
            <option value="" disabled>{{ searching ? '读取中…' : '选择该品类下的在售商品' }}</option>
            <option v-if="draft.saleProductNo && !selectedListing" :value="draft.saleProductNo" disabled>
              {{ productName || '暂不可用' }} · {{ draft.saleProductNo }}
            </option>
            <option v-for="item in listings?.items" :key="item.saleProductNo" :value="item.saleProductNo">
              {{ item.productName }} · {{ item.saleProductNo }}
            </option>
          </select>
        </label>
        <div v-if="listings && !listingError" class="button-row">
          <span>共 {{ listings.total }} 款</span>
          <template v-if="listings.total > listings.size">
            <button type="button" class="btn btn-sm" :disabled="searching || listings.page <= 1" @click="search(listings.page - 1)">上一页</button>
            <span>第 {{ listings.page }} 页</span>
            <button
              type="button" class="btn btn-sm" :disabled="searching || listings.page * listings.size >= listings.total"
              @click="search(listings.page + 1)"
            >下一页</button>
          </template>
        </div>
        <div class="schedule">
          <label class="field">
            <span>排号 *</span>
            <input v-model.number="draft.rowNo" type="number" min="1" :max="rowNoMax" step="1" required />
          </label>
          <label class="field">
            <span>每排位置 *</span>
            <select v-model.number="draft.position" required>
              <option :value="1">1 · 左列</option>
              <option :value="2">2 · 右列</option>
            </select>
          </label>
        </div>
        <div class="schedule">
          <label class="field">
            <span>展示开始 *</span>
            <BusinessDate v-model="draft.startAt" type="datetime" required />
          </label>
          <label class="field">
            <span>展示结束 *</span>
            <BusinessDate v-model="draft.endAt" type="datetime" required />
          </label>
        </div>
        <small class="muted">时间按上海时区录入，开始即展示，截止即移除。同一排位或同一商品（含同一 SPU 的不同货架）排期重叠时不能同时生效。</small>
      </fieldset>
      <aside>
        <h3>商品预览</h3>
        <div class="preview-card">
          <img
            v-if="previewImage && !previewFailed" :src="previewImage" alt="" referrerpolicy="no-referrer"
            @error="previewFailed = true"
          />
          <span v-else class="placeholder">{{ previewImage ? '图片加载失败' : '商品图' }}</span>
          <strong>{{ productName || '待选择商品' }}</strong>
          <small>{{ draft.saleProductNo || '选择品类后搜索在售商品' }}</small>
          <small v-if="selectedCategory">{{ selectedCategory.categoryName }} · {{ selectedCategory.categoryCode }}</small>
          <small v-if="preview.priceFrom != null">售卖单位标价 {{ hotPrice(preview.priceFrom) }}</small>
          <small v-else-if="preview.hidesSnapshot" class="muted">已更换商品，保存生效后展示新商品图片与标价</small>
        </div>
        <p class="muted">保存后需确认生效，生效时复核商品可买、排期与排位冲突。</p>
      </aside>
    </div>
    <template #footer>
      <button class="btn" :disabled="busy" @click="emit('close')">{{ locked ? '关闭' : '取消' }}</button>
      <button v-if="canSave" class="btn btn-primary" :disabled="busy || locked || !categoryCode" @click="save">
        {{ busy ? '保存中…' : detail ? '保存修改' : '保存配置' }}
      </button>
    </template>
  </EditorDialog>
</template>

<style scoped>
.layout { display: grid; grid-template-columns: minmax(0, 1fr) 300px; align-items: start; gap: 30px; }
fieldset { border: 0; min-width: 0; padding: 0; }
.field, .field input, .field select { min-width: 0; }
.field strong { overflow-wrap: anywhere; }
.field .warning { color: var(--danger); }
.schedule, .lookup { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: end; gap: 12px; }
.lookup { grid-template-columns: minmax(0, 1fr) auto; }
aside { position: sticky; top: 0; text-align: center; background: var(--surface-2); border-radius: 18px; padding: 18px 12px; }
aside h3 { margin: 0 0 12px; font-size: 14px; }
aside p { margin: 14px 0 0; font-size: 11px; }
.preview-card { display: grid; gap: 4px; padding: 10px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); overflow-wrap: anywhere; }
.preview-card img, .preview-card .placeholder { display: block; width: 100%; aspect-ratio: 1.6; object-fit: cover; border-radius: 8px; }
.preview-card .placeholder { display: grid; place-items: center; background: var(--surface-3); color: var(--text-3); font-size: 11px; }
.preview-card strong { font-size: 13px; }
.preview-card small { color: var(--text-3); font-size: 11px; }
.preview-card small.muted { color: var(--text-2); }
@media (max-width: 740px) {
  .layout, .schedule { grid-template-columns: minmax(0, 1fr); }
  aside { position: static; }
}
</style>
