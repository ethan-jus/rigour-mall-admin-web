<script setup lang="ts" generic="T, S">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { exportHawk, modes, type HawkPage, type HawkQuery } from '../api/hawk'
import { saveDownload } from '../api/http'
import { useTask } from '../task'
import Pager from './Pager.vue'

const props = defineProps<{
  title: string
  hint?: string
  searchLabel?: string
  exportKind?: 'clubs' | 'users'
  fixedMode?: HawkQuery['mode']
  load: (params: HawkQuery) => Promise<HawkPage<T, S>>
}>()
const { busy, error, run } = useTask()
const data = shallowRef<HawkPage<T, S>>()
const keyword = ref('')
const mode = ref<HawkQuery['mode']>(props.fixedMode ?? '')
const lifetime = new AbortController()
let exporting: AbortController | undefined
let applied = ''
let requestedPage = 1

function load(page: number) {
  return run(async () => {
    requestedPage = page
    data.value = undefined
    const args = { page, size: 20, keyword: applied, mode: mode.value, signal: lifetime.signal }
    const result = await props.load(args)
    const last = Math.max(1, Math.ceil(result.total / result.size))
    data.value = page > last ? await props.load({ ...args, page: last }) : result
  })
}

function search(reset = false) {
  if (busy.value) return
  if (reset) keyword.value = ''
  applied = keyword.value.trim()
  void load(1)
}

function download() {
  return run(async () => {
    const kind = props.exportKind
    if (!kind) return
    exporting = new AbortController()
    const { signal } = exporting
    const file = await exportHawk(kind, applied, signal)
    if (!signal.aborted && props.exportKind === kind) {
      saveDownload(file, kind === 'users' ? '鹰眼用户状态.csv' : '鹰眼俱乐部.csv')
    }
  })
}

watch(() => props.exportKind, () => exporting?.abort())
watch(() => props.fixedMode, value => {
  if (value !== undefined && value !== mode.value) {
    mode.value = value
    void load(1)
  }
})
onMounted(() => load(1))
onBeforeUnmount(() => {
  lifetime.abort()
  exporting?.abort()
})
</script>

<template>
  <slot name="stats" :summary="data?.summary" />
  <form v-if="searchLabel" class="panel filter-panel" @submit.prevent="search()">
    <div class="filter-row">
      <label class="field">
        <span>{{ searchLabel }}</span>
        <input v-model="keyword" type="search" maxlength="64" placeholder="输入关键词" :disabled="busy" />
      </label>
      <div class="filter-actions">
        <button class="btn btn-primary" :disabled="busy">查询</button>
        <button class="btn" type="button" :disabled="busy" @click="search(true)">重置</button>
      </div>
    </div>
  </form>

  <p v-if="error" role="alert" class="error">
    {{ error }}
    <button v-if="!data" class="link-btn" :disabled="busy" @click="load(requestedPage)">重试</button>
  </p>
  <section class="panel" :aria-busy="busy">
    <div class="panel-heading">
      <div>
        <h2>{{ title }}</h2>
        <p v-if="hint">{{ hint }}</p>
      </div>
      <div class="right">
        <label v-if="!searchLabel && !fixedMode" class="field">
          <select v-model="mode" :disabled="busy" aria-label="活动模式" @change="load(1)">
            <option value="">全部模式</option>
            <option v-for="m in modes" :key="m.code" :value="m.code">{{ m.label }}</option>
          </select>
        </label>
        <button
          v-if="exportKind" class="btn btn-sm" :disabled="busy || !data?.total"
          title="按已查询的条件导出，最多 5000 条" @click="download"
        >
          导出 CSV
        </button>
        <button class="btn btn-sm btn-soft" :disabled="busy" @click="load(requestedPage)">刷新</button>
      </div>
    </div>
    <div v-if="!data" class="empty-state" role="status">
      {{ busy ? '正在读取台球系统数据…' : '未能读取数据' }}
    </div>
    <div v-else-if="!data.items.length" class="empty-state">暂无符合条件的记录</div>
    <template v-else>
      <div class="table-wrap">
        <table class="data-table" :aria-label="title">
          <thead><tr><slot name="columns" /></tr></thead>
          <tbody><slot name="rows" :items="data.items" /></tbody>
        </table>
      </div>
      <Pager :page="data.page" :size="data.size" :total="data.total" @change="load" />
    </template>
  </section>
</template>
