<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { ElConfigProvider, ElDatePicker, ElTimePicker } from 'element-plus'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import 'element-plus/theme-chalk/el-scrollbar.css'
import 'element-plus/theme-chalk/el-popper.css'
import 'element-plus/theme-chalk/el-date-picker-panel.css'
import 'element-plus/theme-chalk/el-date-picker.css'
import 'element-plus/theme-chalk/el-time-picker.css'
import { formatCatalogTime } from '../api/catalogTime'
import { clearRequired } from '../fieldValidation'
import { calendarDay, dateRange, validCalendarInput, withMilliseconds } from './businessDate'

const props = withDefaults(defineProps<{
  type?: 'date' | 'datetime' | 'month' | 'time'
  id?: string
  ariaLabel?: string
  required?: boolean
  disabled?: boolean
  min?: string
  max?: string
  precise?: boolean
}>(), { type: 'date' })
const model = defineModel<string | null>()
const host = ref<HTMLElement>()
const dialog = computed(() => host.value?.closest('dialog') ?? undefined)
const dateTime = computed(() => props.type === 'datetime')
const format = computed(() => ({ month: 'YYYY-MM', date: 'YYYY-MM-DD', time: 'HH:mm', datetime: 'YYYY-MM-DD HH:mm:ss' })[props.type])
const value = computed(() =>
  dateTime.value ? model.value?.replace('T', ' ').slice(0, 19) : model.value || '')
// 在组件宽松解析前拦截无效日历值，避免 2 月 31 日等被转换到下月。
function validateTyping(event: Event) {
  const input = event.target
  if (!(input instanceof HTMLInputElement) || !input.classList.contains('el-input__inner')) return
  const text = input.value
  const day = text.slice(0, props.type === 'month' ? 7 : 10)
  const invalid = !validCalendarInput(text, props.type)
  const outside = text && (props.min && day < props.min || props.max && day > props.max)
  input.setCustomValidity(invalid ? '请输入有效的日期或时间，格式为 ' + format.value : outside ? '日期超出可选范围' : '')
  if (!input.validity.valid && text) event.stopPropagation()
}
// 日期时间浮层另有两个不经过主输入校验的编辑框，仅允许通过日历和时间列表选值。
const panelClass = 'mall-panel-' + useId()
function onVisible(visible: boolean) {
  if (!visible || !dateTime.value) return
  const inputs = document.querySelectorAll<HTMLInputElement>('.' + panelClass + ' .el-date-picker__editor-wrap input')
  inputs.forEach(input => { input.readOnly = true })
}
watch(model, () => host.value?.querySelector('input')?.setCustomValidity(''))
const fine = ref(false)
function setMilliseconds(event: Event) {
  const input = event.target as HTMLInputElement
  if (model.value) model.value = withMilliseconds(model.value, input.valueAsNumber)
}
function update(next: string | null) {
  host.value?.querySelector('input')?.setCustomValidity('')
  if (next && next === value.value) return
  const stamp = next?.replace(' ', 'T') || ''
  model.value = props.precise && fine.value ? withMilliseconds(stamp, Number(model.value?.slice(20) || 0)) : stamp
}
function disabledDay(day: Date) {
  const key = calendarDay(day).slice(0, props.type === 'month' ? 7 : 10)
  return !!(props.min && key < props.min || props.max && key > props.max)
}
function fillNow() {
  host.value?.querySelector('input')?.setCustomValidity('')
  const now = Date.now()
  const stamp = formatCatalogTime(now).replace(' ', 'T')
  model.value = props.precise ? withMilliseconds(stamp, now % 1000) : stamp
}
const shortcuts = computed(() => props.type === 'date' ? [
  { text: '今天', value: () => new Date(dateRange(1)[0] + 'T00:00:00') },
  { text: '昨天', value: () => new Date(dateRange(-1)[0] + 'T00:00:00') },
].filter(item => !disabledDay(item.value())) : [])

// Element Plus 把原生 required 传到浮层。保留项目已有表单及页脚按钮的原生校验。
function vRequired(element: HTMLElement) {
  const input = element.querySelector('input')
  if (!input) return
  input.required = props.required
  if (!props.required || model.value) clearRequired(input)
}
</script>

<template>
  <span ref="host" v-required class="business-date" @input.capture="validateTyping">
    <!-- 日历挂载到所在弹窗。容器就绪前和服务端渲染保留原字段值。 -->
    <input v-if="!host" :id="id" :value="value" :aria-label="ariaLabel" :required="required" :disabled="disabled" />
    <ElConfigProvider v-else :locale="zhCn">
      <ElTimePicker v-if="type === 'time'" :id="id" :aria-label="ariaLabel" :model-value="value"
        :format="format" :value-format="format" :automatic-dropdown="false" :append-to="dialog" :popper-options="{ strategy: 'fixed' }"
        :disabled="disabled" placeholder="选择时间" popper-class="mall-calendar" @update:model-value="update" />
      <ElDatePicker v-else :id="id" :aria-label="ariaLabel" :model-value="value" :type="type"
        :placeholder="dateTime ? '选择日期和时间' : type === 'month' ? '选择月份' : '选择日期'"
        :disabled="disabled" :disabled-date="disabledDay" :shortcuts="shortcuts" :show-now="false"
        :format="format" :value-format="format" :automatic-dropdown="false" :append-to="dialog" :popper-options="{ strategy: 'fixed' }"
        :popper-class="'mall-calendar ' + panelClass" @visible-change="onVisible" @update:model-value="update" />
    </ElConfigProvider>
    <template v-if="precise && model">
      <input v-if="fine" type="number" class="milliseconds" aria-label="毫秒" min="0" max="999" required
        :disabled="disabled" :value="Number(model.slice(20) || 0)" @input="setMilliseconds" />
      <button type="button" class="btn" :disabled="disabled" :aria-pressed="fine" @click="fine = !fine">毫秒</button>
    </template>
    <button v-if="dateTime" type="button" class="btn btn-soft" :disabled="disabled" @click="fillNow">此刻</button>
  </span>
</template>

<style scoped>
.business-date { display: flex; align-items: center; gap: 6px; width: 100%; min-width: 0; }
.business-date :deep(.el-date-editor.el-input) { width: 100%; min-width: 0; flex: 1; height: 34px; }
.business-date :deep(.el-input__wrapper) { padding-inline: 9px; border-radius: 9px; background: var(--surface-2); }
.business-date :deep(input.el-input__inner) {
  padding: 0; height: 32px; min-width: 0; border: none; background: transparent; color: var(--text-1); font-size: 12px; box-shadow: none;
}
.business-date :deep(.field-feedback) { position: absolute; inset: 100% auto auto 0; z-index: 1; background: var(--surface); }
.business-date input.milliseconds { width: 70px; }
.business-date .btn { padding-inline: 9px; }
</style>

<style>
.business-date, .mall-calendar {
  --el-color-primary: var(--brand);
  --el-color-primary-light-9: var(--brand-soft);
  --el-bg-color: var(--surface);
  --el-bg-color-overlay: var(--surface);
  --el-fill-color-light: var(--surface-3);
  --el-fill-color-blank: var(--surface);
  --el-border-color: var(--line);
  --el-border-color-light: var(--line);
  --el-border-color-lighter: var(--line);
  --el-text-color-regular: var(--text-1);
  --el-text-color-primary: var(--text-1);
  --el-text-color-secondary: var(--text-2);
  --el-text-color-placeholder: var(--text-3);
}
.mall-calendar.el-popper { border-radius: 12px; box-shadow: var(--shadow-lg); }
.mall-calendar .el-picker-panel { border-radius: 12px; }
</style>
