<script setup lang="ts">
import { computed, ref } from 'vue'
import { ElConfigProvider, ElDatePicker, ElTimePicker } from 'element-plus'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import 'element-plus/theme-chalk/el-scrollbar.css'
import 'element-plus/theme-chalk/el-popper.css'
import 'element-plus/theme-chalk/el-date-picker-panel.css'
import 'element-plus/theme-chalk/el-date-picker.css'
import 'element-plus/theme-chalk/el-time-picker.css'
import { formatCatalogTime } from '../api/catalogTime'
import { clearRequired } from '../fieldValidation'
import { calendarDay, dateRange } from './businessDate'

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
function update(next: string | null) {
  if (next && next === value.value) return
  model.value = next?.replace(' ', 'T') || ''
}
function disabledDay(day: Date) {
  const key = calendarDay(day).slice(0, props.type === 'month' ? 7 : 10)
  return !!(props.min && key < props.min || props.max && key > props.max)
}
function fillNow() {
  const now = Date.now()
  model.value = formatCatalogTime(now).replace(' ', 'T') + (props.precise ? '.' + String(now % 1000).padStart(3, '0') : '')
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
  <span ref="host" v-required class="business-date">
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
        popper-class="mall-calendar" @update:model-value="update" />
    </ElConfigProvider>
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
