<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { toast } from '../toast'
import type { ListingLabels } from '../api/listingDisplay'
import { getPromotionProducts, type PromotionOption } from '../api/promotions'
import type { DefaultPromotionDraft, PromotionDraft, PromotionItem, PromotionItemDraft, PromotionRule, PromotionType } from '../api/promotions'
import { useTask } from '../task'
import PromotionItemEditor from './PromotionItemEditor.vue'

const props = defineProps<{ formId: string; rule: PromotionRule | null; ruleType: PromotionType; busy: boolean; labels: ListingLabels }>()
const emit = defineEmits<{
  save: [draft: PromotionDraft]
  saveDefault: [draft: DefaultPromotionDraft]
}>()

function itemDraft(item: PromotionItem | null | undefined, initialQuantity: number): PromotionItemDraft {
  return { skuCode: item?.skuCode ?? '', quantity: item?.quantity ?? initialQuantity, unitMode: item?.unitMode ?? 'CASE' }
}

const isDefault = props.ruleType === 'DEFAULT_GIFT'
const name = ref(props.rule?.name ?? '')
// 原型新建初值仅用于表单，保留已有规则的零门槛。
const initialAmount = computed(() => props.rule?.minOrderAmount ?? (isDefault ? 2000 : 500))
const amount = ref<number | string>(initialAmount.value)
const condition = ref(itemDraft(props.rule?.condition, 2))
const gift = ref(itemDraft(props.rule?.gift, 1))
const products = shallowRef<PromotionOption[]>()
const { busy: loadingProducts, error: optionsError, run: loadOptions } = useTask()
const productsReady = computed(() => !!products.value && !loadingProducts.value && !optionsError.value)
const defaultChanged = computed(() => {
  if (!isDefault) return false
  const original = itemDraft(props.rule?.gift, 1)
  return amount.value !== initialAmount.value || gift.value.skuCode !== original.skuCode
    || gift.value.quantity !== original.quantity || gift.value.unitMode !== original.unitMode
})
const giftRevision = ref(0)
function resetDefault() {
  if (!isDefault || props.busy) return
  amount.value = initialAmount.value
  gift.value = itemDraft(props.rule?.gift, 1)
  giftRevision.value++
}
defineExpose({ productsReady, defaultChanged, resetDefault })

// 只在可编辑时加载。门槛和赠品共用本次表单的数据，关闭后释放，下次打开重新取数。
let closed = false
onBeforeUnmount(() => { closed = true })
watch(() => props.busy, busy => {
  if (!busy && !products.value && !optionsError.value) loadProducts()
}, { immediate: true })

function loadProducts() {
  void loadOptions(async () => {
    try {
      const result = await getPromotionProducts()
      if (!closed) products.value = result
    } catch (cause) {
      if (!closed) throw cause
    }
  })
}

function validItem(item: PromotionItemDraft) {
  const sku = products.value?.find(product => product.skuCode === item.skuCode)
  if (!sku || !props.labels.promotionUnit[item.unitMode]) return false
  const packQty = item.unitMode === 'CASE' ? sku.defaultPackQty : 1
  return Number.isInteger(packQty) && packQty > 0 && Number.isInteger(item.quantity) &&
    item.quantity > 0 && item.quantity * packQty <= 2147483647
}

function save() {
  if (props.busy) return
  if (!productsReady.value) {
    toast(optionsError.value ? '可售商品加载失败，请重新加载后再保存。' : '正在加载可售商品，请稍后保存。', 'info')
    return
  }
  const minOrderAmount = amount.value
  if (typeof minOrderAmount !== 'number' || !Number.isFinite(minOrderAmount) || minOrderAmount < 0 || (isDefault && minOrderAmount === 0)) {
    toast(isDefault ? '请填写有效的订单金额门槛（大于 0）。' : '订单金额不能为负。', 'error')
    return
  }
  if (!isDefault && !validItem(condition.value)) {
    toast('请选择满足条件的商品规格，并填写有效的商品数量。', 'error')
    return
  }
  if (!validItem(gift.value)) {
    toast('请选择赠送商品规格，并填写有效的赠送数量。', 'error')
    return
  }
  if (isDefault) {
    emit('saveDefault', { enabled: true, minOrderAmount, gift: { ...gift.value }, version: props.rule?.version ?? 0 })
  } else {
    emit('save', { name: name.value.trim() || undefined, condition: { ...condition.value }, minOrderAmount, gift: { ...gift.value } })
  }
}
</script>

<template>
  <form :id="formId" class="promotion-editor" @submit.prevent="save">
    <p v-if="optionsError" role="alert">
      可售商品加载失败，重新加载后可保存。
      <button type="button" class="btn btn-sm" :disabled="busy" @click="loadProducts">重新加载</button>
    </p>
    <p v-else-if="loadingProducts" role="status">正在加载可售商品…</p>
    <div v-if="isDefault" class="promotion-fields promotion-fields-default">
      <label class="field">
        <span>订单总金额门槛（元）</span>
        <input v-model.number="amount" type="number" min="0.0001" step="0.0001" placeholder="如 2000" required :disabled="busy" />
        <small>按订单折前商品金额计算</small>
      </label>
      <PromotionItemEditor :key="giftRevision"
        v-model="gift" product-label="赠送商品" quantity-label="赠送数量" placeholder="搜索选择赠送商品"
        :initial="rule?.gift ?? null" :labels="labels" :products="products" :busy="busy"
      />
    </div>
    <template v-else>
      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no" aria-hidden="true">§</span><h4>满足条件</h4><small>三个条件可组合，商品 + 数量 + 金额</small>
        </div>
        <div class="promotion-fields">
          <label class="field">
            <span>规则名称</span>
            <input v-model="name" maxlength="120" placeholder="如 方便面满 2 箱送 1 箱" :disabled="busy" />
          </label>
          <PromotionItemEditor
            v-model="condition" product-label="商品名称（可搜索）" quantity-label="商品数量"
            placeholder="输入或选择商品规格" :quantity-hint="`如 2 ${labels.promotionUnit.CASE}`" :initial="rule?.condition ?? null" :labels="labels" :products="products" :busy="busy"
          />
          <label class="field">
            <span>订单金额（元）</span>
            <input v-model.number="amount" type="number" min="0" step="0.0001" placeholder="如 500" required :disabled="busy" />
            <small>按折前商品金额计算，填 0 表示不限</small>
          </label>
        </div>
      </section>
      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no" aria-hidden="true">§</span><h4>赠送福利</h4><small>满足条件后赠送</small>
        </div>
        <div class="promotion-fields">
          <PromotionItemEditor
            v-model="gift" product-label="赠送商品（可搜索）" quantity-label="赠送数量"
            placeholder="搜索选择赠送商品" :quantity-hint="`如 1 ${labels.promotionUnit.CASE}`" :initial="rule?.gift ?? null" :labels="labels" :products="products" :busy="busy"
          />
        </div>
      </section>
      <p class="promotion-editor-tip">
        <template v-if="rule">保存修改后保留该规则的生效状态。</template>
        <template v-else>保存后该规则<strong>默认不生效</strong>，需在列表中点击「生效」才会应用。</template>
      </p>
    </template>
  </form>
</template>

<style scoped>
.promotion-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 13px 16px; }
.promotion-fields-default { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.promotion-fields .field { min-width: 0; font-size: 11.5px; align-content: start; }
.promotion-fields .field input { padding: 8px 10px; height: auto; font-size: 12px; background: var(--surface); border-color: var(--line-strong); border-radius: 8px; }
.promotion-fields .field > span { font-size: 11.5px; }
.promotion-fields small { color: var(--text-3); font-size: 10.5px; }
.promotion-editor-tip { margin: 14px 0 0; padding: 9px 12px; color: var(--warn); background: var(--warn-soft); border-radius: 8px; font-size: 11px; }
@media (max-width: 680px) {
  .promotion-fields-default { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 480px) {
  .promotion-fields, .promotion-fields-default { grid-template-columns: minmax(0, 1fr); }
}
</style>
