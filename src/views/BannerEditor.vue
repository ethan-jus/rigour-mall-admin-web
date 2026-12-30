<script setup lang="ts">
import BusinessDate from '../components/BusinessDate.vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { validateRequired } from '../fieldValidation'
import { useToastError } from '../toast'
import {
  createBanner, getBannerCategories, getBannerListings, updateBanner,
  type BannerArticle, type BannerDetail, type BannerListing, type BannerTarget,
} from '../api/banners'
import type { BannerLabels } from '../api/bannerDisplay'
import { formatCatalogTime } from '../api/catalogTime'
import { ApiError } from '../api/http'
import type { CategoryOption } from '../api/listings'
import type { Page } from '../api/system'
import BannerPhone from '../components/BannerPhone.vue'
import EditorDialog from '../components/EditorDialog.vue'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'
import {
  bannerDraft, createBannerKey, imageAddress,
  toBannerConfig, validateBannerImage, wordCount,
} from './bannerContent'

const props = defineProps<{
  detail?: BannerDetail
  readonly?: boolean
  labels: BannerLabels
  dictError: string
}>()
const emit = defineEmits<{ close: []; saved: []; retry: [] }>()
const { busy, run } = useTask()
const { busy: loading, error: categoryError, run: loadCategories } = useTask()
const fields = ref<HTMLFieldSetElement>()
const imageMissing = ref(false)
const draft = ref(bannerDraft(props.detail))
const status = computed(() => props.detail?.status ?? 'PENDING')
const targetAvailable = computed(() => Object.hasOwn(props.labels.targets, draft.value.targetType))
if (!props.detail && !targetAvailable.value) draft.value.targetType = ''
const requestKey = createBannerKey()
const locked = ref(false)
const canSave = computed(() => !props.readonly && can('banners') && can(props.detail ? 'banners.edit' : 'banners.create'))
const original = imageAddress(props.detail?.imageUrl)
const image = ref(original)
const file = ref<File>()
const input = ref<HTMLInputElement>()
const decoding = ref(false)
const imageError = useToastError()
const categories = ref<CategoryOption[]>([])
const listings = ref<Page<BannerListing>>()
const keyword = ref('')
const searching = ref(false)
const listingError = useToastError()
const product = ref(props.detail?.productName ?? '')
const selectedCategory = computed(() => categories.value.find(c => c.categoryCode === draft.value.categoryCode))
const selectedListing = computed(() => listings.value?.items.find(p => p.saleProductNo === draft.value.saleProductNo))
const productName = computed(() => selectedListing.value?.productName || product.value)
let searchId = 0
let disposed = false

function resetImage(url = '') {
  if (image.value.startsWith('blob:')) URL.revokeObjectURL(image.value)
  image.value = url
  file.value = undefined
  imageError.value = ''
}

onBeforeUnmount(() => {
  disposed = true
  resetImage()
})

async function selectImage() {
  const selected = input.value?.files?.[0]
  if (!selected || !input.value || decoding.value) return
  input.value.value = ''
  decoding.value = true
  resetImage()
  let url = ''
  try {
    await validateBannerImage(selected)
    url = URL.createObjectURL(selected)
    const decoder = new Image()
    decoder.src = url
    await decoder.decode()
    if (decoder.naturalWidth * decoder.naturalHeight > 32_000_000) {
      throw new Error('图片超过 3200 万像素，请缩小后重试')
    }
    if (!disposed) {
      file.value = selected
      image.value = url
    }
  } catch (cause) {
    imageError.value = cause instanceof Error && !(cause instanceof DOMException)
      ? cause.message : '图片无法解码，请更换图片或恢复原图'
  } finally {
    if (url && image.value !== url) URL.revokeObjectURL(url)
    decoding.value = false
  }
}

function fetchCategories() {
  return loadCategories(async () => {
    categories.value = await getBannerCategories()
  })
}

onMounted(() => {
  if (canSave.value) fetchCategories()
})

function resetListing() {
  draft.value.saleProductNo = ''
  product.value = ''
  keyword.value = ''
}

watch(() => [draft.value.targetType, draft.value.categoryCode], () => {
  searchId++
  searching.value = false
  listings.value = undefined
  listingError.value = ''
  resetListing()
})
watch([selectedCategory, () => draft.value.targetType], () => {
  if (canSave.value && draft.value.targetType === 'LISTING' && selectedCategory.value) search()
})

async function search(page = 1) {
  const id = ++searchId
  searching.value = true
  listingError.value = ''
  const code = draft.value.categoryCode
  try {
    const result = await getBannerListings(code, keyword.value.trim(), page)
    if (id === searchId) listings.value = result
  } catch (cause) {
    if (id !== searchId) return
    listings.value = undefined
    listingError.value = cause instanceof Error ? cause.message : '读取在售商品失败'
  } finally {
    if (id === searchId) searching.value = false
  }
}

const invalidTarget = computed(() => {
  if (props.readonly) return props.detail?.invalidReason
  if (!draft.value.targetType) return '请选择跳转类型'
  if (!targetAvailable.value) return '跳转类型不可用，请重新选择或重试加载字典'
  if (draft.value.targetType === 'ALL_CATEGORIES') return ''
  if (!selectedCategory.value) return draft.value.categoryCode ? '原品类不可用，请重新选择' : '请选择品类'
  if (draft.value.targetType === 'LISTING' && (!draft.value.saleProductNo || !productName.value)) {
    return draft.value.saleProductNo ? '原商品不可用，请重新选择' : '请选择在售商品'
  }
  return ''
})
const buttonText = computed(() => {
  if (props.readonly) return props.detail?.buttonText ?? '目标不可用'
  if (draft.value.targetType === 'ALL_CATEGORIES') return '浏览全部品类'
  if (draft.value.targetType === 'CATEGORY') return '浏览' + (selectedCategory.value?.categoryName || '指定品类')
  return productName.value ? '查看商品 · ' + productName.value : '查看商品'
})
const preview = computed<BannerArticle>(() => ({
  id: props.detail?.id ?? 'draft',
  title: draft.value.title.trim(),
  subtitle: draft.value.subtitle.trim(),
  content: draft.value.content,
  imageUrl: image.value,
  endAt: null,
  target: {
    type: draft.value.targetType as BannerTarget,
    categoryCode: draft.value.categoryCode || null,
    saleProductNo: draft.value.saleProductNo || null,
    buttonText: buttonText.value,
  },
}))

function save() {
  if (!canSave.value || busy.value || decoding.value || locked.value) return
  imageMissing.value = !image.value || (!props.detail && !file.value)
  if (!fields.value || !validateRequired(fields.value) || imageMissing.value) return
  run(async () => {
    const config = toBannerConfig(draft.value)
    if (invalidTarget.value) throw new Error(invalidTarget.value)
    try {
      if (props.detail) await updateBanner(props.detail, config, file.value)
      else await createBanner(config, file.value!, requestKey)
    } catch (cause) {
      // 无法判断服务端是否已提交时先回列表核实，避免再次上传或重复创建。
      if (cause instanceof ApiError && cause.code?.startsWith('OBJECT_STORAGE_')) {
        throw cause
      }
      if (!(cause instanceof ApiError) || cause.status >= 500 || cause.status === 408) {
        locked.value = true
        throw new Error(`${cause instanceof Error ? cause.message : '网络异常'}。请关闭后刷新列表，先核对保存结果。`)
      }
      if (cause.status === 409 || cause.status === 404) {
        locked.value = true
        throw new Error(`${cause.message}。请关闭后刷新列表，再重新编辑。`)
      }
      if (cause.status === 413) throw new Error('上传超过限额，请检查图片大小和网关设置')
      throw cause
    }
    emit('saved')
  })
}
</script>

<template>
  <EditorDialog
    size="xl" :title="readonly ? '查看 Banner' : detail ? '编辑 Banner' : '新增 Banner'"
    :description="readonly ? '查看当前保存的配置及模拟落地页' : '图片将在保存时上传。请确认图文、跳转目标及展示排期。'"
    @close="!busy && emit('close')"
  >
    <div class="layout">
      <fieldset ref="fields" class="form-stack" :disabled="readonly || busy || locked">
        <div class="field">
          <span>管理状态</span>
          <strong>
            {{ labels.statuses[status] || status }}
            <template v-if="detail"> · {{ labels.phases[detail.displayPhase] || detail.displayPhase }}</template>
          </strong>
          <small v-if="detail">更新于 {{ formatCatalogTime(detail.updatedAt) }} · 员工 ID {{ detail.updatedBy || '—' }}</small>
          <span v-if="detail?.invalidReason" class="warning">{{ detail.invalidReason }}</span>
        </div>
        <label class="field">
          <span>Banner 标题 * <small>{{ wordCount(draft.title) }} / 100</small></span>
          <input v-model="draft.title" placeholder="输入活动名称" required />
        </label>
        <label class="field">
          <span>副标题 <small>{{ wordCount(draft.subtitle) }} / 300</small></span>
          <textarea v-model="draft.subtitle" rows="2" placeholder="选填，可用一句话概括活动" />
        </label>

        <div class="field">
          <span>Banner 图片 *</span>
          <div class="artwork">
            <a v-if="image" :href="image" target="_blank" rel="noopener noreferrer" aria-label="查看原图">
              <img :src="image" alt="Banner 预览" referrerpolicy="no-referrer" />
            </a>
            <div v-if="!readonly" class="button-row">
              <input ref="input" type="file" aria-label="上传 Banner 图片" hidden accept="image/png,image/jpeg,image/webp" @change="selectImage" />
              <button class="btn btn-soft" :disabled="decoding" @click="input?.click()">
                {{ decoding ? '校验中…' : image ? '替换图片' : '选择图片' }}
              </button>
              <button v-if="image" class="btn" @click="resetImage()">移除</button>
              <button v-if="original && image !== original" class="btn" :disabled="decoding" @click="resetImage(original)">
                恢复原图
              </button>
              <small>单张 JPEG、PNG 或 WebP，最大 8 MiB、3200 万像素。点击缩略图查看原图。</small>
            </div>
            <span v-else>{{ image ? '点击缩略图查看原图' : '暂无可预览图片' }}</span>
          </div>
          <small v-if="imageMissing && !image" role="alert" class="field-feedback">请选择一张 Banner 图片</small>
        </div>

        <label class="field">
          <span>活动正文 * <small>{{ wordCount(draft.content) }} / 20000</small></span>
          <textarea v-model="draft.content" rows="6" required placeholder="输入活动介绍、规则和注意事项" />
          <small v-if="!readonly">空行分段。行首用 #、##、### 加空格设置标题，用 - 或 * 加空格创建列表。</small>
        </label>
        <label class="field">
          <span>跳转类型 *</span>
          <select v-model="draft.targetType" required @change="draft.categoryCode = ''">
            <option value="" disabled>请重新选择跳转类型</option>
            <option v-if="draft.targetType && !targetAvailable" :value="draft.targetType" disabled>
              {{ draft.targetType }}（暂不可用）
            </option>
            <option v-for="(label, value) in labels.targets" :key="value" :value="value">{{ label }}</option>
          </select>
        </label>
        <button v-if="dictError && !readonly" class="btn btn-sm" @click="emit('retry')">重新加载字典</button>
        <template v-if="draft.targetType && draft.targetType !== 'ALL_CATEGORIES'">
          <label class="field">
            <span>品类 *</span>
            <input v-if="readonly" :value="detail?.categoryName || draft.categoryCode || '目标已失效'" />
            <select v-else v-model="draft.categoryCode" required :disabled="loading">
              <option value="" disabled>{{ loading ? '读取中…' : '选择小程序可见品类' }}</option>
              <option v-if="draft.categoryCode && !selectedCategory" :value="draft.categoryCode" disabled>
                {{ draft.categoryCode }}（暂不可用）
              </option>
              <option v-for="item in categories" :key="item.categoryCode" :value="item.categoryCode">
                {{ item.categoryName }} · {{ item.categoryCode }}
              </option>
            </select>
          </label>
          <button v-if="categoryError" class="btn btn-sm" @click="fetchCategories">重试</button>
          <span v-else-if="!readonly && !loading && !categories.length" class="muted">暂无可选品类</span>
        </template>
        <template v-if="draft.targetType === 'LISTING'">
          <label v-if="readonly" class="field">
            <span>在售商品</span>
            <input :value="[product, draft.saleProductNo].filter(Boolean).join(' · ') || '目标已失效'" />
          </label>
          <template v-else-if="selectedCategory">
            <div class="lookup">
              <label class="field">
                <span>搜索在售商品</span>
                <input v-model="keyword" maxlength="100" placeholder="按商品名称或编码搜索" @keyup.enter="search()" />
              </label>
              <button class="btn" :disabled="searching" @click="search()">搜索</button>
            </div>
            <label class="field">
              <span>在售商品 *</span>
              <select v-model="draft.saleProductNo" :disabled="searching" @change="product = selectedListing?.productName || ''">
                <option value="" disabled>{{ searching ? '读取中…' : '选择该品类下的在售商品' }}</option>
                <option v-if="draft.saleProductNo && !selectedListing" :value="draft.saleProductNo" disabled>
                  {{ product || '暂不可用' }} · {{ draft.saleProductNo }}
                </option>
                <option v-for="item in listings?.items" :key="item.saleProductNo" :value="item.saleProductNo">
                  {{ item.productName }} · {{ item.saleProductNo }}
                </option>
              </select>
            </label>
            <div v-if="listings && !listingError" class="button-row">
              <span>共 {{ listings.total }} 款</span>
              <template v-if="listings.total > listings.size">
                <button class="btn btn-sm" :disabled="searching || listings.page <= 1" @click="search(listings.page - 1)">上一页</button>
                <span>第 {{ listings.page }} 页</span>
                <button
                  class="btn btn-sm" :disabled="searching || listings.page * listings.size >= listings.total"
                  @click="search(listings.page + 1)"
                >下一页</button>
              </template>
            </div>
          </template>
        </template>
        <div class="schedule">
          <label class="field">
            <span>排期开始 *</span>
            <BusinessDate v-model="draft.startAt" type="datetime" required />
          </label>
          <label class="field">
            <span>排期结束 *</span>
            <BusinessDate v-model="draft.endAt" type="datetime" required />
          </label>
        </div>
        <small class="muted">时间按上海时区录入，开始即展示，截止即移除。只有上架且资料有效的活动才会展示。</small>
      </fieldset>
      <aside>
        <h3>{{ readonly ? '手机预览' : '实时预览' }}</h3>
        <BannerPhone :preview="preview" :invalid-reason="invalidTarget" />
        <p class="muted">点击返回可查看首页轮播效果</p>
      </aside>
    </div>
    <template #footer>
      <button class="btn" :disabled="busy" @click="emit('close')">{{ readonly || locked ? '关闭' : '取消' }}</button>
      <button v-if="canSave" class="btn btn-primary" :disabled="busy || decoding || locked || !!imageError || !targetAvailable" @click="save">
        {{ busy ? '保存中…' : detail ? '保存修改' : '保存配置' }}
      </button>
    </template>
  </EditorDialog>
</template>

<style scoped>
.layout { display: grid; grid-template-columns: minmax(0, 1fr) 340px; align-items: start; gap: 30px; }
fieldset { border: 0; min-width: 0; padding: 0; }
.field, .field input, .field select { min-width: 0; }
.field strong { overflow-wrap: anywhere; }
.field > span small { float: right; }
.field textarea { min-height: 54px; }
.field .warning { color: var(--danger); }
.schedule, .lookup { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: end; gap: 12px; }
.lookup { grid-template-columns: minmax(0, 1fr) auto; }
.artwork { display: flex; align-items: center; gap: 14px; padding: 14px; border: 1px dashed var(--line-strong); border-radius: 10px; }
.artwork img { width: 116px; height: 74px; object-fit: cover; border-radius: 8px; display: block; }
aside { position: sticky; top: 0; text-align: center; background: var(--surface-2); border-radius: 18px; padding: 18px 10px; }
aside h3 { margin: 0 0 12px; font-size: 14px; }
aside p { margin: 16px 0 0; font-size: 11px; }
.error { margin-right: auto; }
@media (max-width: 930px) {
  .layout { grid-template-columns: minmax(0, 1fr) 300px; gap: 18px; }
  .schedule { grid-template-columns: minmax(0, 1fr); }
  .artwork { flex-wrap: wrap; }
}
@media (max-width: 740px) {
  .layout, .schedule { grid-template-columns: minmax(0, 1fr); }
  aside { position: static; }
}
</style>
