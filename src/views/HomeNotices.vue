<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  deleteAnnouncement, getAnnouncement, getAnnouncements, getHomeNotices, setAnnouncementPublished,
  type AnnouncementPage, type AnnouncementRow, type HomeNotices,
} from '../api/announcements'
import { formatCatalogTime } from '../api/catalogTime'
import { loadNoticeLabels, noticeLabels, type NoticeLabels } from '../api/homeContentDisplay'
import { ApiError } from '../api/http'
import EditorDialog from '../components/EditorDialog.vue'
import HomeContentPhone from '../components/HomeContentPhone.vue'
import Pager from '../components/Pager.vue'
import StatStrip from '../components/StatStrip.vue'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'
import { toast, useToastError } from '../toast'
import AnnouncementEditor from './AnnouncementEditor.vue'
import { refreshDelay } from './bannerContent'
import { canDeleteNotice, noticeVisibilityTarget, returnsToDraft } from './announcementContent'

type Confirmation = { kind: 'visibility' | 'delete'; row: AnnouncementRow }

const pageSize = 10
const table = ref<AnnouncementPage>()
const home = ref<HomeNotices>()
const editor = ref<{ readonly: boolean; detail?: AnnouncementRow }>()
const confirm = ref<Confirmation>()
const { busy, run } = useTask()
const labels = ref<NoticeLabels>(noticeLabels({}))
const { busy: dictLoading, error: dictError, run: readDicts } = useTask()
const loading = ref(false)
const listError = useToastError()
const previewError = useToastError()
const hidden = ref(document.hidden)
const stats = computed(() => {
  const s = table.value?.summary
  const { statuses, phases } = labels.value
  return [
    { key: 'total', label: '公告总数', value: s?.total, unit: '篇', tone: 'violet', icon: '▤', foot: '全部未删除公告' },
    { key: 'published', label: statuses.PUBLISHED || 'PUBLISHED', value: s?.published, unit: '篇', tone: 'cyan', icon: '↑', foot: '含排期外与已下线前' },
    { key: 'visible', label: phases.ACTIVE || 'ACTIVE', value: s?.visible, unit: '篇', tone: 'green', icon: '◉', foot: '首页展示中' },
    { key: 'pending', label: statuses.PENDING || 'PENDING', value: s?.pending, unit: '篇', tone: 'orange', icon: '◷', foot: phases.PENDING || 'PENDING' },
    { key: 'offline', label: statuses.OFFLINE || 'OFFLINE', value: s?.offline, unit: '篇', tone: 'blue', icon: '↓', foot: phases.OFFLINE || 'OFFLINE' },
  ]
})
const confirmLabel = computed(() => {
  if (!confirm.value) return ''
  if (confirm.value.kind === 'delete') return '删除'
  return confirm.value.row.status === 'PUBLISHED' ? '下线' : '发布'
})

let timer: number | undefined
let generation = 0

async function refresh(page = table.value?.page ?? 1) {
  window.clearTimeout(timer)
  if (!can('banners')) return
  const current = ++generation
  const start = performance.now()
  loading.value = true
  // 列表和公开预览分别处理异常，预览故障时仍可编辑、发布和下架。
  const [list, live] = await Promise.allSettled([getAnnouncements(page, pageSize), getHomeNotices()])
  if (current !== generation) return
  if (list.status === 'fulfilled') {
    const lastPage = Math.max(1, Math.ceil(list.value.total / pageSize))
    if (page > lastPage) {
      await refresh(lastPage)
      return
    }
    table.value = list.value
  } else table.value = undefined
  home.value = live.status === 'fulfilled' ? live.value : undefined
  listError.value = list.status === 'rejected' ? '读取公告列表失败。' + list.reason.message : ''
  previewError.value = live.status === 'rejected' ? '读取公开预览失败。' + live.reason.message : ''
  loading.value = false
  if (hidden.value) return
  const delays = [table.value, home.value].map(result => result
    ? refreshDelay(result.serverTime, result.nextChangeAt, performance.now() - start)
    : 60000)
  timer = window.setTimeout(() => refresh(), Math.min(...delays))
}

watch(() => confirm.value && can('banners.notice.' + confirm.value.kind), allowed => {
  if (!allowed) confirm.value = undefined
})

function loadLabels() {
  if (!can('banners')) return
  return readDicts(async () => {
    try {
      labels.value = await loadNoticeLabels()
    } catch (cause) {
      labels.value = noticeLabels({})
      throw cause
    }
    if (!labels.value.complete) throw new Error('部分选项缺失，请联系管理员检查配置。')
  })
}

function reload() {
  loadLabels()
  refresh()
}

function visibilityChanged() {
  hidden.value = document.hidden
  if (hidden.value) window.clearTimeout(timer)
  else reload()
}

onMounted(() => {
  document.addEventListener('visibilitychange', visibilityChanged)
  reload()
})
onBeforeUnmount(() => {
  generation++
  document.removeEventListener('visibilitychange', visibilityChanged)
  window.clearTimeout(timer)
})

function openEditor(row: AnnouncementRow, readonly: boolean) {
  run(async () => {
    const detail = await getAnnouncement(row.id)
    editor.value = { detail, readonly }
  })
}

function closeEditor(saved: boolean) {
  const current = editor.value
  if (current && !current.readonly) {
    if (saved) {
      const created = !current.detail
      const backToDraft = !!current.detail && returnsToDraft(current.detail)
      toast(created ? '已保存为草稿，请确认排期后发布'
        : backToDraft ? '修改已保存，公告已回到草稿，需重新发布' : '修改已保存')
    }
    refresh(saved && !current.detail ? Math.ceil(((table.value?.total ?? 0) + 1) / pageSize) : undefined)
  }
  editor.value = undefined
}

function change(work: () => Promise<Response>, success: string, page?: number) {
  run(async () => {
    try {
      await work()
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        throw new Error(`${cause.message}。已请求最新列表，请核对后重试。`)
      }
      throw cause
    } finally {
      confirm.value = undefined
      await refresh(page)
    }
  }, success)
}

function applyConfirmation() {
  const action = confirm.value
  if (!action) return
  if (action.kind === 'delete') {
    change(() => deleteAnnouncement(action.row), '已删除公告')
  } else {
    const publish = noticeVisibilityTarget(action.row) === 'PUBLISHED'
    change(() => setAnnouncementPublished(action.row, publish), publish ? '公告已发布' : '公告已下线')
  }
}
</script>

<template>
  <StatStrip class="notice-stats" :cards="stats" />
  <p v-if="dictError" class="error" role="alert">
    缺少名称时显示编码。
    <button class="btn btn-sm" :disabled="dictLoading" @click="loadLabels">重试</button>
  </p>
  <p v-if="listError" class="error" role="alert">{{ listError }}</p>
  <div class="banner-layout">
    <aside class="panel">
      <header class="panel-heading">
        <h2>小程序首页预览</h2>
        <span v-if="home" class="right chip chip-success">{{ home.items.length }} 条展示中</span>
      </header>
      <div class="phone-panel">
        <HomeContentPhone :notices="home" />
        <p v-if="previewError" class="error" role="alert">{{ previewError }}</p>
      </div>
    </aside>
    <section class="panel records" aria-label="公告配置">
      <header class="panel-heading">
        <div>
          <h2>公告配置</h2>
          <p>全部排期按上海时间显示，按创建时间倒序</p>
        </div>
        <div class="right">
          <button class="btn" :disabled="loading || busy || dictLoading" @click="reload">
            {{ loading ? '读取中…' : '刷新' }}
          </button>
          <button
            v-if="can('banners.notice.create')" class="btn btn-primary" :disabled="busy"
            @click="editor = { readonly: false }"
          >＋ 新增公告</button>
        </div>
      </header>
      <div v-if="!table?.items.length" class="empty-state">
        <template v-if="loading">正在读取公告…</template>
        <template v-else-if="!table">列表暂不可用，请刷新重试。</template>
        <template v-else>暂无公告，首页公告条将不展示。</template>
      </div>
      <article v-for="(row, i) in table?.items" :key="row.id" class="record">
        <div class="index">
          <b>{{ (table!.page - 1) * pageSize + i + 1 }}</b>
          <span>公告</span>
        </div>
        <div class="info">
          <div class="title-row">
            <h3>{{ row.title }}</h3>
            <div class="labels">
              <span :class="['chip', row.status === 'PUBLISHED' ? 'chip-brand' : row.status === 'PENDING' ? 'chip-warn' : 'chip-muted']">
                {{ labels.statuses[row.status] || row.status }}
              </span>
              <span :class="['chip', row.visible ? 'chip-success' : 'chip-muted']">
                {{ labels.phases[row.displayPhase] || row.displayPhase }}
              </span>
            </div>
          </div>
          <p>展示 · {{ formatCatalogTime(row.startAt) }} 至 {{ formatCatalogTime(row.endAt) }}</p>
          <p>首次发布 · {{ row.firstPublishedAt ? formatCatalogTime(row.firstPublishedAt) : '尚未发布' }}</p>
          <p>更新于 {{ formatCatalogTime(row.updatedAt) }}</p>
        </div>
        <div class="actions">
          <button class="btn btn-sm" :disabled="busy" @click="openEditor(row, true)">查看</button>
          <button
            v-if="can('banners.notice.edit')" class="btn btn-sm" :disabled="busy"
            @click="openEditor(row, false)"
          >编辑</button>
          <button
            v-if="can('banners.notice.visibility')" class="btn btn-sm btn-soft" :disabled="busy"
            @click="confirm = { kind: 'visibility', row }"
          >{{ row.status === 'PUBLISHED' ? '下线' : '发布' }}</button>
          <button
            v-if="can('banners.notice.delete')" class="btn btn-sm btn-danger"
            :disabled="busy || !canDeleteNotice(row)" :title="!canDeleteNotice(row) ? '已发布公告请先下线' : ''"
            @click="confirm = { kind: 'delete', row }"
          >删除</button>
        </div>
      </article>
      <Pager v-if="table" :page="table.page" :total="table.total" :size="table.size" @change="refresh" />
    </section>
  </div>
  <AnnouncementEditor
    v-if="editor" :detail="editor.detail" :readonly="editor.readonly" :labels="labels"
    @close="closeEditor(false)" @saved="closeEditor(true)"
  />
  <EditorDialog
    v-if="confirm" size="sm" :title="'确认' + confirmLabel + '公告'"
    @close="!busy && (confirm = undefined)"
  >
    <div class="confirmation">
      <strong>《{{ confirm.row.title }}》</strong>
      <p v-if="confirm.kind === 'delete'">删除后将从配置列表移除，页面无法恢复。</p>
      <p v-else-if="confirm.row.status === 'PUBLISHED'">下线后用户将无法继续查看此公告。</p>
      <p v-else>发布后仅在排期内展示，到期自动隐藏。</p>
    </div>
    <template #footer>
      <button class="btn" :disabled="busy" @click="confirm = undefined">取消</button>
      <button
        :class="['btn', confirm.kind === 'delete' ? 'btn-danger' : 'btn-primary']"
        :disabled="busy" @click="applyConfirmation"
      >{{ busy ? '提交中…' : '确认' + confirmLabel }}</button>
    </template>
  </EditorDialog>
</template>

<style scoped>
.notice-stats { grid-template-columns: repeat(5, minmax(0, 1fr)); }
.notice-stats :deep(.stat-label), .notice-stats :deep(.stat-foot) { overflow-wrap: anywhere; }
.labels, .labels .chip { max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
.banner-layout { display: grid; grid-template-columns: 340px minmax(0, 1fr); gap: 18px; align-items: start; }
aside { position: sticky; top: 82px; }
.phone-panel { padding: 20px 10px; background: linear-gradient(150deg, var(--surface-2), var(--brand-soft)); }
.phone-panel .error { margin: 12px 4px 0; }
.records { container-type: inline-size; }
.panel-heading, .panel-heading .right { flex-wrap: wrap; }
.record { display: grid; grid-template-columns: 74px minmax(0, 1fr); gap: 10px 16px; padding: 18px; border-bottom: 1px solid var(--line); }
.record:last-of-type { border: none; }
.record:hover { background: var(--surface-hover); }
.index { display: grid; place-items: center; align-content: center; gap: 3px; aspect-ratio: 1.6; background: var(--surface-3); border-radius: 10px; color: var(--text-3); font-size: 11px; }
.index b { color: var(--text-1); font-size: 15px; }
.info, .confirmation { overflow-wrap: anywhere; }
.title-row, .labels, .actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.title-row { justify-content: space-between; }
.title-row h3 { margin: 0; font-size: 14px; }
.info p { margin: 6px 0 0; font-size: 12px; line-height: 1.5; color: var(--text-2); }
.actions { grid-column: 2; }
@container (max-width: 560px) {
  .record { grid-template-columns: 58px minmax(0, 1fr); gap: 12px; padding: 14px; }
  .actions { grid-column: 1 / -1; }
  .panel-heading .right { margin-left: 0; }
}
@media (max-width: 1150px) {
  .banner-layout { grid-template-columns: 290px minmax(0, 1fr); }
  .notice-stats { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 980px) {
  .banner-layout { grid-template-columns: minmax(0, 1fr); gap: 0; }
  aside { position: static; }
}
@media (max-width: 620px) {
  .notice-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
