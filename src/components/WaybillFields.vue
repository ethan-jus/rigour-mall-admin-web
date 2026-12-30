<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ElOption, ElSelect } from 'element-plus'
import 'element-plus/theme-chalk/el-scrollbar.css'
import 'element-plus/theme-chalk/el-popper.css'
import 'element-plus/theme-chalk/el-option.css'
import 'element-plus/theme-chalk/el-select.css'
import { carrierName, carrierOptions, suggestCarrier, supportedCarrier } from '../api/carriers'

const props = defineProps<{
  carriers?: string[]
  disabled?: boolean
  optional?: boolean
  maxLength?: number
  warehouse?: boolean
  numberLabel?: string
}>()
const number = defineModel<string>('trackingNo', { required: true })
const carrier = defineModel<string>('carrier', { required: true })
const tail = defineModel<string>('phoneTail')
const other = ref(false)
const manual = ref(!!carrier.value)
const options = computed(() => carrierOptions(props.carriers || []))
const suggestion = computed(() => suggestCarrier(number.value))
const standard = computed(() => carrierName(carrier.value))
const needsTail = computed(() => ['顺丰速运', '中通快递'].includes(standard.value))

watch(standard, () => {
  tail.value = undefined
})

function editNumber(event: Event) {
  const input = event.target as HTMLInputElement
  const value = input.value.trim()
  const detected = suggestCarrier(value)
  const next = detected ? value.toUpperCase() : value
  if (next !== number.value) tail.value = undefined
  input.value = next
  number.value = next
  if (!manual.value) carrier.value = detected
}

function choose(value?: string) {
  manual.value = !!value || props.optional === true
  other.value = value === '__other__'
  carrier.value = other.value ? '' : value || (props.optional ? '' : suggestion.value)
  tail.value = undefined
}
</script>

<template>
  <label class="field waybill-field">
    <span>{{ numberLabel || '运单号' }} *</span>
    <input :value="number" required maxlength="64" pattern="\S+" title="运单号不能包含空格"
      placeholder="输入或粘贴运单号" :disabled="disabled" @input="editNumber" />
    <small v-if="suggestion && !manual" class="matched">已根据单号识别为{{ suggestion }}</small>
    <small v-else-if="suggestion && carrier && suggestion !== standard" class="notice">
      单号可能属于{{ suggestion }}，请核对。将按所选公司登记。
    </small>
  </label>
  <div class="waybill-field picker">
    <span>承运商{{ optional ? '（选填）' : ' *' }}</span>
    <ElSelect :model-value="other ? '__other__' : carrier" filterable clearable :teleported="false"
      aria-label="承运商" placeholder="搜索或选择承运商" :disabled="disabled" @change="choose">
      <ElOption v-for="name in options" :key="name" :value="name" :label="name" />
      <ElOption value="__other__" label="其他物流（手动填写）" />
    </ElSelect>
    <label v-if="other" class="field waybill-field">
      <input v-model.trim="carrier" :maxlength="maxLength || 80" required pattern=".*\S.*"
        aria-label="其他物流公司" placeholder="输入物流公司名称" :disabled="disabled" />
    </label>
    <small v-if="carrier && !supportedCarrier(carrier)" class="notice">该承运商暂不支持自动查询物流轨迹</small>
  </div>
  <label v-if="needsTail" class="field waybill-field tail">
    <span>面单电话后四位（选填）</span>
    <input :value="tail" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" autocomplete="off"
      title="请输入四位数字" placeholder="面单电话不同时填写" :disabled="disabled"
      @input="tail = ($event.target as HTMLInputElement).value || undefined" />
    <small>留空时使用{{ warehouse ? '收货仓库' : '订单收件人' }}电话，缺失时可在物流详情补录。</small>
  </label>
</template>

<style scoped>
.waybill-field { min-width: 0; align-content: start; }
.picker { display: grid; gap: 6px; grid-template-columns: minmax(0, 1fr); }
.picker > span { font-size: 11px; font-weight: 600; color: var(--text-2); }
.picker :deep(.el-select__wrapper) { min-height: 34px; background: var(--surface-2); border-radius: 9px; font-size: 12px; }
.picker { --el-color-primary: var(--brand); --el-text-color-regular: var(--text-1); --el-bg-color-overlay: var(--surface); }
.tail { grid-column: 1 / -1; }
.tail input { max-width: 240px; }
small { color: var(--text-2); font-size: 12px; line-height: 1.5; }
.matched { color: var(--success); }
.notice { color: var(--warn); }
</style>
