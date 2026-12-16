<script setup lang="ts">
import { ElAutocomplete } from 'element-plus'
import 'element-plus/es/components/autocomplete/style/css'
import { ref, useId } from 'vue'
import { getProductOptions, type ProductOption } from '../api/listings'
import { promotionUnitLabel, type ListingLabels } from '../api/listingDisplay'
import type { PromotionItem, PromotionItemDraft } from '../api/promotions'

const props = defineProps<{
  productLabel: string
  quantityLabel: string
  placeholder: string
  quantityHint?: string
  initial: PromotionItem | null
  labels: ListingLabels
  busy: boolean
}>()
const item = defineModel<PromotionItemDraft>({ required: true })
const inputId = useId()
const selected = ref<Pick<ProductOption, 'skuCode' | 'baseUnit'> | null>(props.initial)
const pickedLabel = ref(props.initial ? `${props.initial.productName} · ${props.initial.skuCode}` : '')
const product = ref(pickedLabel.value)
const error = ref('')
let searchSequence = 0

type Suggestion = ProductOption & { value: string }

async function search(query: string, complete: (suggestions: Suggestion[]) => void) {
  const sequence = ++searchSequence
  error.value = ''
  const keyword = query === pickedLabel.value ? '' : query.trim()
  if (props.busy || keyword.length > 100) {
    complete([])
    return
  }
  try {
    const page = await getProductOptions(keyword, 1, 20, 'PROMOTION')
    if (sequence === searchSequence) {
      complete(page.items.map((option) => ({
        ...option,
        value: [option.productName, option.spec, option.skuCode].filter(Boolean).join(' · '),
      })))
    }
  } catch (cause) {
    if (sequence === searchSequence) {
      complete([])
      error.value = cause instanceof Error ? cause.message : '查询商品规格失败，请重试。'
    }
  }
}

function clearUnselected(value: string | number) {
  searchSequence++
  if (String(value) !== pickedLabel.value) {
    selected.value = null
    pickedLabel.value = ''
    item.value = { ...item.value, skuCode: '' }
  }
}

function select(option: Record<string, unknown>) {
  if (typeof option.skuCode !== 'string' || typeof option.baseUnit !== 'string' || typeof option.value !== 'string') return
  selected.value = { skuCode: option.skuCode, baseUnit: option.baseUnit }
  pickedLabel.value = option.value
  item.value = { ...item.value, skuCode: option.skuCode }
}
</script>

<template>
  <div class="promotion-item-picker">
    <label :for="inputId">{{ productLabel }}</label>
    <ElAutocomplete
      :id="inputId" v-model="product" :aria-label="productLabel" :placeholder="placeholder"
      :fetch-suggestions="search" :debounce="240" :teleported="false" :disabled="busy" maxlength="100"
      @input="clearUnselected" @select="select"
    />
    <small v-if="error" class="promotion-search-error" role="alert">{{ error }}</small>
  </div>

  <label class="field promotion-item-quantity">
    <span>{{ quantityLabel }}</span>
    <span class="quantity-controls">
      <input v-model.number="item.quantity" :aria-label="quantityLabel" type="number" min="1" max="2147483647" step="1" required :disabled="busy" />
      <select v-model="item.unitMode" :aria-label="`${quantityLabel}单位`" required :disabled="busy">
        <option v-for="code in Object.keys(labels.promotionUnit)" :key="code" :value="code">{{ promotionUnitLabel(labels.promotionUnit, code, selected?.baseUnit, labels.productUnit) }}</option>
      </select>
    </span>
    <small v-if="quantityHint">{{ quantityHint }}</small>
  </label>
</template>

<style scoped>
.field { min-width: 0; align-content: start; }
/* 搜索框由组件外壳绘制边框，避免通用 .field 输入样式再包一层。 */
.promotion-item-picker { display: grid; align-content: start; min-width: 0; gap: 6px; }
.promotion-item-picker > label { color: var(--text-2); font-size: 12px; font-weight: 600; }
.promotion-item-picker :deep(.el-autocomplete) { width: 100%; }
.promotion-item-picker :deep(.el-input__wrapper) {
  height: 34px; padding: 0 10px; border-radius: 8px; background: var(--surface);
  box-shadow: 0 0 0 1px var(--line-strong) inset;
}
.promotion-item-picker :deep(.el-input__wrapper.is-focus) { box-shadow: 0 0 0 1px var(--brand) inset, 0 0 0 2px var(--brand-soft); }
.promotion-item-picker :deep(.el-input__inner) { height: 32px; color: var(--text-1); font-size: 12px; }
.promotion-item-picker :deep(.el-input__inner::placeholder) { color: var(--text-3); }
.promotion-item-picker :deep(.el-autocomplete__popper) {
  --el-bg-color-overlay: var(--surface); --el-border-color-light: var(--line-strong);
  --el-text-color-regular: var(--text-1); --el-fill-color-light: var(--surface-hover);
}
.promotion-search-error { color: var(--danger); font-size: 11px; }
.quantity-controls { display: grid; grid-template-columns: minmax(0, 1fr) 84px; gap: 6px; }
.quantity-controls input, .quantity-controls select { min-width: 0; background: var(--surface); border-color: var(--line-strong); }
.promotion-item-quantity small { color: var(--text-3); font-size: 10.5px; }
</style>
