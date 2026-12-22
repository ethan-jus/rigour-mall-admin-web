<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { toast } from '../toast'
import { ElAutocomplete } from 'element-plus'
import 'element-plus/theme-chalk/el-autocomplete.css'
import 'element-plus/theme-chalk/el-popper.css'
import {
  canKeepEmptyListingImages,
  listingCasePackQty,
  uploadListingImages,
  type Listing,
  type ListingDraft,
  type ListingImageReference,
  type ListingStatus,
  type SaleUnitMode,
} from '../api/listings'
import { getSaleableProducts, type SaleableProduct } from '../api/products'
import { canChangeListingSku, listingChoiceCounts, listingChoices, type ListingChoice } from './listingSelection'
import { listingProductName } from '../api/listingExport'
import { productUnitLabel, listingStatusOptions, type ListingLabels } from '../api/listingDisplay'
import ListingImagePreview from '../components/ListingImagePreview.vue'
import { hasGlobalPermission as can } from '../router'
import { imageTypes } from '../api/media'
import { useTask } from '../task'

const props = defineProps<{ listing: Listing | null; busy: boolean; labels: ListingLabels }>()
const emit = defineEmits<{ save: [draft: ListingDraft]; uploading: [active: boolean] }>()
const attempted = ref(false)
const productInputId = useId()
const fileInputId = useId()
const imageCountId = useId()
const imageLimit = 10
const casePackLimit = 2_147_483_647
const priceFormat = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
type EditorPhoto = ListingImageReference & { fileName?: string }

const switchable = computed(() => !!props.listing && can('onSale.edit') && canChangeListingSku(props.listing))
const originalLabel = props.listing ? listingProductName(props.listing) + ' · ' + props.listing.skuCode : ''
const keyword = ref(originalLabel)
const product = ref<ListingChoice | Listing | null>(props.listing)
const originalSelected = computed(() => !!props.listing && product.value?.skuCode === props.listing.skuCode)
const selectedLabel = computed(() => product.value && 'value' in product.value ? product.value.value : originalLabel)
const saleUnitMode = ref<SaleUnitMode>(props.listing?.saleUnitMode ?? 'SINGLE')
const casePackQty = ref(props.listing ? listingCasePackQty(props.listing) ?? 1 : null)
const status = ref<ListingStatus>(props.listing?.status ?? 'PENDING')
const description = ref(props.listing?.description ?? '')
const images = ref<EditorPhoto[]>([...(props.listing?.images ?? [])])
const imageRequired = computed(() => !canKeepEmptyListingImages(props.listing, status.value))
const { busy: loadingProducts, error: optionsError, run: loadOptions } = useTask()
const matchMessage = ref('')
const unitLabel = computed(() => productUnitLabel(props.labels.productUnit, product.value?.baseUnit) || '—')
const disableFields = computed(() => props.busy || !product.value)
const { busy: uploading, run: runUpload } = useTask()
watch(uploading, (active) => emit('uploading', active), { flush: 'sync' })

const statusChoices = computed(() => listingStatusOptions(props.labels, props.listing, can('onSale.status')))
const validStatus = computed(() => statusChoices.value.some(([code]) => code === status.value))
const drafts = new Map<string, {
  saleUnitMode: SaleUnitMode
  casePackQty: number | null
  status: ListingStatus
  description: string
  images: EditorPhoto[]
}>()
let products: SaleableProduct[] = []
const counts = ref<ReturnType<typeof listingChoiceCounts>>()
let candidateChoices = new Map<string, ListingChoice>()

// 已发布或有关联的货架无需查询选品，原绑定的展示信息始终取自当前详情。
if (!props.listing || switchable.value) loadProducts()

function loadProducts() {
  void loadOptions(async () => {
    products = await getSaleableProducts()
    counts.value = listingChoiceCounts(products)
    searchProducts(keyword.value)
  })
}

function searchProducts(query: string) {
  const { choices, message, match } = listingChoices(
    products, product.value && selectedLabel.value === query ? '' : query,
    switchable.value ? props.listing ?? undefined : undefined,
  )
  matchMessage.value = message
  candidateChoices = new Map(choices.map(option => [option.skuCode, option]))
  if (match && query === keyword.value) selectProduct(match.skuCode)
  return choices
}

function changeSearch(value: string | number) {
  matchMessage.value = ''
  const recorded = product.value
  if (!recorded || String(value) === selectedLabel.value) return
  drafts.set(recorded.skuCode, {
    saleUnitMode: saleUnitMode.value, casePackQty: casePackQty.value, status: status.value,
    description: description.value, images: [...images.value],
  })
  product.value = null
  saleUnitMode.value = 'SINGLE'
  casePackQty.value = null
  status.value = 'PENDING'
  description.value = ''
  images.value = []
}

function selectProduct(skuCode: unknown) {
  const option = typeof skuCode === 'string' ? candidateChoices.get(skuCode) : undefined
  if (option) choose(option)
}

function choose(option: Listing | ListingChoice) {
  if (props.busy || uploading.value || (props.listing && !switchable.value)) return
  if (product.value?.skuCode === option.skuCode) return
  changeSearch('')
  const draft = drafts.get(option.skuCode)
  if (props.listing && option.skuCode === props.listing.skuCode) {
    product.value = props.listing
    keyword.value = originalLabel
  } else {
    product.value = option
  }
  saleUnitMode.value = draft?.saleUnitMode ?? option.saleUnitMode
  casePackQty.value = draft ? draft.casePackQty : option.defaultPackQty
  status.value = draft?.status ?? 'PENDING'
  description.value = draft?.description ?? option.description ?? ''
  const image = 'image' in option ? option.image : null
  images.value = draft ? [...draft.images] : image?.file_key && image.url ? [image] : []
}

function selectImages(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (!files.length || disableFields.value || uploading.value) return

  void runUpload(async () => {
    if (images.value.length + files.length > imageLimit) {
      throw new Error('最多保留 ' + imageLimit + ' 张图片，请减少本次选择。')
    }
    const uploaded = await uploadListingImages(files)
    if (uploaded.length !== files.length || uploaded.some((image) => !image.file_key || !image.url)) {
      throw new Error('上传返回的图片信息不完整，请重试。')
    }
    const next = [...images.value, ...uploaded]
    if (new Set(next.map((image) => image.file_key)).size !== next.length) {
      throw new Error('上传返回了重复的图片，请检查后重试。')
    }
    images.value = next
  }, '已上传 ' + files.length + ' 张图片。')
}

function setMainImage(index: number) {
  const [image] = images.value.splice(index, 1)
  if (image) images.value.unshift(image)
}

function removeImage(index: number) {
  images.value.splice(index, 1)
}

function save() {
  if (props.busy || uploading.value) return
  attempted.value = true
  const chosen = product.value
  if (!chosen) {
    toast(optionsError.value || matchMessage.value || '请先选择可新增的商品规格。', 'error')
    return
  }
  if (props.listing && !originalSelected.value && !switchable.value) {
    toast('商品状态或权限已变化，请重新打开编辑。', 'error')
    return
  }
  if (imageRequired.value && !images.value.length) {
    toast('请至少添加一张商品效果图。', 'error')
    return
  }
  if (!validStatus.value || !props.labels.unit[saleUnitMode.value]) {
    toast('请选择有效的商品状态和单位方式。', 'error')
    return
  }
  const quantity = casePackQty.value
  if (quantity == null || !Number.isInteger(quantity) || quantity < 1) {
    toast('整箱数量须为大于 0 的整数。', 'error')
    return
  }
  if (quantity > casePackLimit) {
    toast('整箱数量不能超过 2147483647。', 'error')
    return
  }
  const trimmedDescription = description.value.trim()
  if (!trimmedDescription) {
    toast('请填写商品描述。', 'error')
    return
  }
  if (images.value.length > imageLimit) {
    toast('请保留 1 至 ' + imageLimit + ' 张效果图。', 'error')
    return
  }
  emit('save', {
    productCode: chosen.productCode,
    skuCode: chosen.skuCode,
    saleUnitMode: saleUnitMode.value,
    casePackQty: quantity,
    status: status.value,
    description: trimmedDescription,
    imageFileKeys: images.value.map((image) => image.file_key),
  })
}
</script>

<template>
  <form id="listing-edit-form" class="sale-editor" @invalid.capture="attempted = true" @submit.prevent="save">
    <section class="sale-section">
      <h3>选择商品并完善信息</h3>
      <p v-if="listing" class="sale-note">原商品编码 {{ listing.productCode }} · SKU 编码 {{ listing.skuCode }}，品类、售价和供应商由商品档案带出。</p>
      <p v-else class="sale-note">
        在商品名称栏搜索并选择规格，自动带出品类、售价、供应商、单位和可用效果图。
        <template v-if="counts">
          可售商品 {{ counts.products }} 款、{{ counts.skus }} 个规格，<strong>可新增 {{ counts.available }} 个</strong>。
          <template v-if="counts.listed">已录入 {{ counts.listed }} 个（含{{ labels.status.PENDING }}和{{ labels.status.OFF_SHELF }}）。</template>
          <template v-if="counts.unavailable">品类不可用 {{ counts.unavailable }} 个。</template>
          <template v-if="counts.withoutSkus">{{ counts.withoutSkus }} 款无有效规格。</template>
        </template>
      </p>
      <div class="sale-grid">
        <label class="sale-field sale-wide" :for="productInputId">
          <span>商品名称<b class="sale-required">*</b></span>
          <input v-if="listing && !switchable" :id="productInputId" :value="listingProductName(listing)" readonly />
          <ElAutocomplete
            v-else
            :id="productInputId"
            v-model="keyword"
            :fetch-suggestions="searchProducts"
            :teleported="false"
            :disabled="busy || uploading || loadingProducts || !!optionsError"
            :debounce="0"
            aria-label="商品名称"
            aria-required="true"
            fit-input-width
            placeholder="输入商品名称、商品编码或 SKU 编码搜索选择"
            @input="changeSearch"
            @clear="changeSearch('')"
            @select="selectProduct($event.skuCode)"
          />
        </label>
        <div v-if="listing && switchable && !originalSelected" class="sale-wide">
          <button type="button" class="btn btn-sm" :disabled="busy || uploading" @click="choose(listing)">选回原规格</button>
        </div>
        <p v-if="optionsError" class="sale-match sale-wide">
          <button type="button" class="btn btn-sm" @click="loadProducts">重新加载</button>
        </p>
        <p v-else-if="loadingProducts" class="sale-match sale-wide" role="status">正在加载可售商品…</p>
        <p v-else class="sale-match sale-wide" :class="{ 'is-matched': product, 'is-empty': matchMessage, 'is-missing': attempted && !product }" role="status">
          <template v-if="product">
            {{ originalSelected ? '已绑定' : '已选择' }} {{ product.productName }} · {{ product.skuCode }}，相关信息已自动带出。
            <template v-if="!originalSelected && !description.trim()">请填写商品描述。</template>
            <template v-if="!originalSelected && imageRequired && !images.length">请上传效果图。</template>
          </template>
          <template v-else-if="matchMessage">{{ matchMessage }}</template>
          <template v-else>请选择商品库中的商品及规格。</template>
        </p>
        <label class="sale-field">
          <span>品类<em>自动带出</em></span>
          <input :value="product?.categoryName ?? ''" readonly />
        </label>
        <label class="sale-field">
          <span>售卖价格（元{{ product ? '/' + unitLabel : '' }}）<em>自动带出</em></span>
          <input :value="product ? priceFormat.format(product.baseSalePrice) : ''" readonly />
        </label>
        <label class="sale-field">
          <span>供应商名称<em>自动带出</em></span>
          <input :value="product ? product.supplierName || (product.supplierCode ? '关联供应商不可用' : '未配置供应商') : ''" readonly />
        </label>
        <label class="sale-field">
          <span>单位方式<b class="sale-required">*</b></span>
          <select v-model="saleUnitMode" required :disabled="disableFields">
            <option v-for="(label, code) in labels.unit" :key="code" :value="code">{{ label }}</option>
          </select>
        </label>
        <label class="sale-field">
          <span>整箱数量<b class="sale-required">*</b></span>
          <input
            v-model.number="casePackQty" type="number" min="1" :max="casePackLimit" step="1" required :disabled="disableFields"
          />
        </label>
        <label class="sale-field">
          <span>商品状态<b class="sale-required">*</b></span>
          <select v-model="status" required :disabled="disableFields || (validStatus && statusChoices.length === 1)">
            <option v-for="[code, label] in statusChoices" :key="code" :value="code">{{ label }}</option>
          </select>
        </label>
        <p class="sale-unit-note sale-wide">
          <template v-if="product">
            基础单位为 {{ unitLabel }}。<template v-if="casePackQty">1 {{ labels.productAuxUnit['箱'] ?? '箱' }}等于 {{ casePackQty }} {{ unitLabel }}。</template>
          </template>
          <template v-else>选择商品后带出基础单位和箱规。</template>
        </p>
        <label class="sale-field sale-wide">
          <span>商品描述<b class="sale-required">*</b></span>
          <textarea v-model="description" rows="4" maxlength="6000" placeholder="选择商品后自动带出，可补充说明" required :disabled="disableFields" />
        </label>
      </div>
    </section>

    <section class="sale-section" :aria-busy="uploading">
      <h3>效果图 <b v-if="imageRequired" class="sale-required">*</b></h3>
      <p class="sale-note">{{ imageRequired ? '共 1–' + imageLimit + ' 张，可保留带出的图片或移除后重新上传。支持单张、批量及追加选择，第一张作为列表主图。' : '当前操作可保留空图集，发布前须添加至少 1 张效果图。' }}</p>
      <label class="sale-image-drop" :for="fileInputId" :class="{ 'is-disabled': disableFields || uploading || images.length >= imageLimit }">
        <input
          :id="fileInputId" type="file" :accept="imageTypes.join(',')" multiple :aria-describedby="imageCountId"
          :disabled="disableFields || uploading || images.length >= imageLimit"
          @change="selectImages"
        />
        <strong>{{ uploading ? '正在上传效果图…' : images.length >= imageLimit ? '已达到 10 张上限' : '＋ 上传效果图' }}</strong>
        <span>支持单张或多张追加，每张不超过 8 MiB。</span>
      </label>
      <p :id="imageCountId" class="sale-photo-count" :class="{ 'is-missing': attempted && imageRequired && !images.length }" role="status">
        已添加 {{ images.length }} / {{ imageLimit }} 张 · {{ images.length ? '第一张为主图' : imageRequired ? '请至少添加 1 张' : '发布前请添加图片' }}
      </p>
      <ol v-if="images.length" class="sale-photo-grid" aria-label="效果图展示顺序">
        <li v-for="(image, index) in images" :key="image.file_key" class="sale-photo-card">
          <div class="sale-photo-preview">
            <ListingImagePreview :image="image" :alt="(product?.productName || '商品') + '效果图 ' + (index + 1)" show-key />
          </div>
          <span class="sale-photo-caption">{{ image.fileName || '效果图 ' + (index + 1) }}</span>
          <div class="sale-photo-actions">
            <button
              type="button" class="btn btn-sm" :class="{ 'btn-soft': index === 0 }"
              :disabled="busy || uploading || index === 0" @click="setMainImage(index)"
            >{{ index === 0 ? '主图' : '设为主图' }}</button>
            <button type="button" class="btn btn-sm btn-danger" :disabled="busy || uploading" @click="removeImage(index)">移除</button>
          </div>
        </li>
      </ol>
      <p v-if="images.length" class="sale-photo-count">最多 {{ imageLimit }} 张。可在缩略图下设为主图或移除。</p>
    </section>

  </form>
</template>

<style scoped>
.sale-editor { font-size: 14px; color: var(--text-1); }
.sale-section + .sale-section { margin-top: 24px; }
.sale-section h3 { margin: 0 0 10px; font-size: 16px; }
.sale-note { overflow-wrap: anywhere; margin: 0 0 16px; color: var(--text-3); font-size: 13px; line-height: 1.8; }
.sale-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 15px 18px; }
.sale-field { display: grid; gap: 8px; min-width: 0; }
.sale-field > span { color: var(--text-2); font-size: 14px; font-weight: 600; }
.sale-field em { margin-left: 8px; padding: 2px 6px; border-radius: 5px; background: var(--brand-soft); color: var(--brand); font-size: 12px; font-style: normal; }
.sale-required { margin-left: 3px; color: var(--danger); }
.sale-wide { grid-column: 1 / -1; }
.sale-field > input, .sale-field select, .sale-field textarea {
  width: 100%; padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px;
  background: var(--surface-2); color: var(--text-1); font-size: 14px;
}
.sale-field > input[readonly] { background: var(--brand-soft); }
.sale-field textarea { min-height: 105px; resize: vertical; }
.sale-field .el-autocomplete {
  --el-input-bg-color: var(--surface-2);
  --el-input-border-color: var(--line);
  --el-input-border-radius: 8px;
  --el-input-text-color: var(--text-1);
  --el-input-placeholder-color: var(--text-3);
  --el-input-hover-border-color: var(--line-strong);
  --el-input-focus-border-color: var(--brand);
}
.sale-field :deep(.el-autocomplete-suggestion li) {
  white-space: normal; overflow-wrap: anywhere; line-height: 1.6; padding: 7px 12px;
}
.sale-field :deep(.el-input__wrapper) { padding: 5px 13px; background: var(--surface-2); border-radius: 8px; }
.sale-field :deep(.el-input__wrapper:not(.is-focus):not(:hover)) { box-shadow: 0 0 0 1px var(--line) inset; }
.sale-field :deep(.el-input__inner) { height: 32px; }
.sale-match, .sale-unit-note { margin: 0; color: var(--text-3); font-size: 13px; line-height: 1.7; }
.sale-match.is-matched { color: var(--success); }
.sale-match.is-empty { color: var(--warn); }
.sale-image-drop {
  position: relative; display: grid; place-content: center; justify-items: center; gap: 8px;
  min-height: 100px; padding: 18px; border: 1px dashed var(--line-strong); border-radius: 10px;
  background: var(--surface-2); color: var(--brand); cursor: pointer;
}
.sale-image-drop:hover { border-color: var(--brand); background: var(--brand-soft); }
.sale-image-drop input { position: absolute; inset: 0; width: 100%; opacity: 0; cursor: pointer; }
.sale-image-drop.is-disabled { cursor: not-allowed; opacity: 0.7; }
.sale-image-drop input:disabled { cursor: not-allowed; }
.sale-image-drop:focus-within { outline: 3px solid var(--brand); outline-offset: 2px; }
.sale-image-drop strong { font-size: 16px; font-weight: 600; }
.sale-image-drop span { color: var(--text-2); font-size: 13px; }
.sale-photo-count { color: var(--text-3); font-size: 12px; }
.sale-photo-count { margin: 9px 0; }
.sale-match.is-missing, .sale-photo-count.is-missing { color: var(--danger); }
.sale-photo-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; margin: 0; padding: 0; list-style: none; }
.sale-photo-card { display: grid; gap: 5px; min-width: 0; padding: 8px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); }
.sale-photo-preview { min-width: 0; height: 100px; }
.sale-photo-preview :deep(.photo-preview img) { object-fit: contain; background: white; }
.sale-photo-caption { overflow: hidden; color: var(--text-2); font-size: 11px; white-space: nowrap; text-overflow: ellipsis; }
.sale-photo-actions { display: flex; flex-wrap: wrap; gap: 4px; }
@media (max-width: 980px) {
  .sale-photo-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
@media (max-width: 680px) {
  .sale-photo-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 650px) {
  .sale-grid { grid-template-columns: 1fr; }
}
@media (max-width: 430px) {
  .sale-photo-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
