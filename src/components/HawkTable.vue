<script setup lang="ts" generic="T, S">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { exportHawk, modes, type HawkPage, type HawkQuery } from '../api/hawk'
import { saveDownload } from '../api/http'
import { useTask } from '../task'
import Pager from './Pager.vue'

const props = defineProps<{
  title: string
  hint?: string
  filters?: 'clubs' | 'users'
  modeFilter?: boolean
  searchLabel?: string
  exportKind?: 'clubs' | 'users'
  fixedMode?: HawkQuery['mode']
  load: (params: HawkQuery) => Promise<HawkPage<T, S>>
}>()
const { busy, error, run } = useTask()
const data = shallowRef<HawkPage<T, S>>()
const fields = ref<Record<string, string>>({ hasDevices: '' })
let appliedFilters: Record<string, string> = {}
const keyword = ref('')
const mode = ref<HawkQuery['mode']>(props.fixedMode ?? '')
const lifetime = new AbortController()
let exporting: AbortController | undefined
let applied = ''
let requestedPage = 1

const table = ref<HTMLTableElement>()
const overflow = ref(false)

watch(table, (element, _, onCleanup) => {
  const wrap = element?.parentElement
  if (!element || !wrap) return
  const observer = new ResizeObserver(() => {
    overflow.value = wrap.scrollWidth > wrap.clientWidth
  })
  observer.observe(wrap)
  observer.observe(element)
  onCleanup(() => observer.disconnect())
})

function load(page: number) {
  return run(async () => {
    requestedPage = page
    data.value = undefined
    const args = { page, size: 20, keyword: applied, filters: appliedFilters, mode: mode.value, signal: lifetime.signal }
    const result = await props.load(args)
    const last = Math.max(1, Math.ceil(result.total / result.size))
    data.value = page > last ? await props.load({ ...args, page: last }) : result
  })
}

function search(reset = false) {
  if (busy.value) return
  if (reset) {
    keyword.value = ''
    fields.value = { hasDevices: '' }
  }
  appliedFilters = { ...fields.value }
  applied = keyword.value.trim()
  void load(1)
}

function download() {
  return run(async () => {
    const kind = props.exportKind
    if (!kind) return
    exporting = new AbortController()
    const { signal } = exporting
    const file = await exportHawk(kind, applied, signal, appliedFilters)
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
      <label v-if="filters !== 'users'" class="field">
        <span>{{ searchLabel }}</span>
        <input v-model="keyword" type="search" maxlength="64" placeholder="输入关键词" :disabled="busy" />
      </label>
      <template v-if="filters === 'clubs'">
        <label class="field">
          <span>所在地区</span>
          <input v-model="fields.region" maxlength="64" placeholder="省或市" :disabled="busy" />
        </label>
        <label class="field">
          <span>设备分布</span>
          <select v-model="fields.hasDevices" :disabled="busy" @change="fields.hasDevices === 'NO' && (fields.device = '')">
            <option value="">全部</option>
            <option value="YES">有设备</option>
            <option value="NO">无设备</option>
          </select>
        </label>
      </template>
      <template v-if="filters === 'users'">
        <label class="field">
          <span>用户名称</span>
          <input v-model="fields.userName" maxlength="64" placeholder="输入姓名" :disabled="busy" />
        </label>
        <label class="field">
          <span>手机号</span>
          <input v-model="fields.phone" type="tel" maxlength="11" pattern="[0-9]{11}" placeholder="完整手机号" :disabled="busy" />
        </label>
        <label class="field">
          <span>最近活动俱乐部</span>
          <input v-model="fields.latestClub" maxlength="64" placeholder="俱乐部名称" :disabled="busy" />
        </label>
      </template>
      <label v-if="filters" class="field">
        <span>{{ filters === 'users' ? '最近活动设备' : '当前设备' }}</span>
        <input v-model="fields.device" maxlength="64" placeholder="名称 / SN" :disabled="busy || fields.hasDevices === 'NO'" />
      </label>
      <template v-if="filters === 'users'">
        <label class="field">
          <span>最近活动起始日</span>
          <input v-model="fields.fromDate" type="date" :max="fields.toDate" :disabled="busy" />
        </label>
        <label class="field">
          <span>最近活动截止日</span>
          <input v-model="fields.toDate" type="date" :min="fields.fromDate" :disabled="busy" />
        </label>
      </template>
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
        <label v-if="modeFilter" class="field">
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
      <p v-if="overflow" class="scroll-hint">左右滚动查看完整表格</p>
      <div class="table-wrap hawk-wrap">
        <table ref="table" class="data-table" :aria-label="title">
          <thead><tr><slot name="columns" /></tr></thead>
          <tbody><slot name="rows" :items="data.items" :offset="(data.page - 1) * data.size" /></tbody>
        </table>
      </div>
      <Pager :page="data.page" :size="data.size" :total="data.total" @change="load" />
    </template>
  </section>
</template>

<style scoped>
.scroll-hint { margin: 8px 12px; font-size: 12px; color: var(--text-3); }
.hawk-wrap { container-type: inline-size; }
.data-table :deep(.hawk-name) { min-width: 70px; max-width: 180px; white-space: normal; overflow-wrap: anywhere; }
.data-table :deep(.wrap-cell) { overflow-wrap: anywhere; }
@container (max-width: 1180px) {
  .data-table :deep(th), .data-table :deep(td) { padding-inline: 6px; }
}
</style>
