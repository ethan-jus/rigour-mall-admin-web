<script setup lang="ts">
import { computed, ref } from 'vue'
import { masterWorkbook, type FilterValues } from '../api/workbook'
import { hasGlobalPermission } from '../router'
import { useTask } from '../task'

const props = defineProps<{
  module: string
  title: string
  filters: FilterValues
  disabled: boolean
  state: string
  hint?: string
  templateLabel?: string
  importLabel?: string
  exportLabel?: string
}>()
const emit = defineEmits<{ imported: [] }>()
const input = ref<HTMLInputElement>()
const { run, busy, error } = useTask()
const notice = ref('')
const book = computed(() => masterWorkbook(props.module, props.title))
const allowed = (action: string) => hasGlobalPermission(props.module) && hasGlobalPermission(props.module + '.' + action)

function download(template: boolean) {
  notice.value = ''
  void run(() => template ? book.value.template() : book.value.export(props.filters))
}

function upload() {
  const file = input.value?.files?.[0]
  if (!file || !input.value) return
  input.value.value = ''
  if (!window.confirm('将按「' + file.name + '」批量新增' + props.title + '，保存为' + props.state +
    '。' + (props.hint ?? '') + '最多 500 行、2 MB，任一行有误将整批取消。确认导入？')) return
  notice.value = ''
  void run(async () => {
    const created = await book.value.import(file)
    emit('imported')
    notice.value = '已新增 ' + created + ' 条' + props.title + '，状态为' + props.state + '。'
  })
}
</script>

<template>
  <template v-if="allowed('create') && allowed('import')">
    <button type="button" class="btn" :disabled="busy || disabled" @click="download(true)">{{ templateLabel || '下载模板' }}</button>
    <button type="button" class="btn" :disabled="busy || disabled" @click="input?.click()">{{ importLabel || '批量导入' }}</button>
    <input ref="input" type="file" accept=".xlsx" hidden @change="upload" />
  </template>
  <button v-if="allowed('export')" type="button" class="btn" :disabled="busy || disabled" @click="download(false)">
    {{ exportLabel || '导出当前筛选' }}
  </button>
  <span v-if="busy" role="status">处理中…</span>
  <span v-else-if="error" class="error" role="alert">{{ error }}</span>
  <span v-else-if="notice" role="status">{{ notice }}</span>
</template>
