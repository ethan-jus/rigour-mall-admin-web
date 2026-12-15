<script setup lang="ts">
import { computed, ref } from 'vue'
import { downloadFile, query, request } from '../api/http'
import type { CategoryFilters } from '../api/categories'
import type { ProductFilters } from '../api/products'
import type { SupplierFilters } from '../api/suppliers'
import { can } from '../router'
import { useTask } from '../task'

const props = defineProps<{
  module: 'suppliers' | 'categories' | 'products'
  title: string
  filters: SupplierFilters | CategoryFilters | ProductFilters
  disabled: boolean
}>()
const emit = defineEmits<{ imported: [] }>()
const input = ref<HTMLInputElement>()
const { run, busy, error } = useTask()
const notice = ref('')
const root = computed(() => '/api/admin/v1/master-data/' + props.module)
const allowImport = computed(() => can(props.module + '.create') && can(props.module + '.import'))

function download(template: boolean) {
  notice.value = ''
  const params = query({ ...props.filters, keyword: props.filters.keyword?.trim() })
  const path = template ? '/template' : '/export?' + params
  void run(() => downloadFile(root.value + path, props.title + (template ? '导入模板' : '清单') + '.xlsx'))
}

function upload() {
  const file = input.value?.files?.[0]
  if (!file || !input.value) return
  input.value.value = ''
  const state = props.module === 'suppliers' ? '待审核' : '草稿'
  const hint = props.module === 'products' ? '每行新建一款商品和一个规格。' : ''
  if (!window.confirm('将按「' + file.name + '」批量新增' + props.title + '，保存为' + state +
    '。' + hint + '最多 500 行、2 MB，任一行有误将整批取消。确认导入？')) return
  notice.value = ''
  void run(async () => {
    const body = new FormData()
    body.append('file', file)
    const response = await request(root.value + '/import', { method: 'POST', body })
    const { created } = await response.json()
    emit('imported')
    notice.value = '已新增 ' + created + ' 条' + props.title + '，状态为' + state + '。'
  })
}
</script>

<template>
  <template v-if="allowImport">
    <button class="btn" :disabled="busy || disabled" @click="download(true)">下载模板</button>
    <button class="btn" :disabled="busy || disabled" @click="input?.click()">批量导入</button>
    <input ref="input" type="file" accept=".xlsx" hidden @change="upload" />
  </template>
  <button v-if="can(module + '.export')" class="btn" :disabled="busy || disabled" @click="download(false)">
    导出当前筛选
  </button>
  <span v-if="busy" role="status">处理中…</span>
  <span v-else-if="error" class="error" role="alert">{{ error }}</span>
  <span v-else-if="notice" role="status">{{ notice }}</span>
</template>
