<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  deleteBanner, getBanner, getBannerInterval, getBanners, getHomeBanners,
  moveBanner, saveBannerInterval, setBannerEnabled,
  type Banner, type BannerDetail, type BannerInterval, type BannerPage, type HomeBanners,
} from '../api/banners'
import { bannerLabels, loadBannerLabels } from '../api/bannerDisplay'
import { formatCatalogTime } from '../api/catalogTime'
import { ApiError } from '../api/http'
import BannerPhone from '../components/BannerPhone.vue'
import EditorDialog from '../components/EditorDialog.vue'
import PageTitle from '../components/PageTitle.vue'
import Pager from '../components/Pager.vue'
import StatStrip from '../components/StatStrip.vue'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'
import { toast, useToastError } from '../toast'
import BannerEditor from '../views/BannerEditor.vue'
import HomeHotProducts from '../views/HomeHotProducts.vue'
import HomeNotices from '../views/HomeNotices.vue'
import { imageAddress, refreshDelay } from '../views/bannerContent'

type Confirmation =
  | { kind: 'interval'; settings: BannerInterval }
  | { kind: 'visibility' | 'delete'; row: Banner }

const tabs = [
  {
    key: 'banner', label: 'Banner设置',
    description: '设置首页轮播顺序与活动排期。用户点击轮播图后，先阅读活动详情，再进入品类或商品。',
  },
  {
    key: 'notice', label: '公告',
    description: '维护小程序首页公告条与公告正文。发布后仅在排期内展示，到期自动隐藏。',
  },
  {
    key: 'hot', label: '首页热销推荐商品',
    description: '设置首页热销推荐模式、入榜阈值与手动排位。保存模式后按所选方式在首页展示。',
  },
] as const
const tab = ref<(typeof tabs)[number]['key']>('banner')
const pageDescription = computed(() => tabs.find(item => item.key === tab.value)?.description ?? '')
const pageSize = 10
const table = ref<BannerPage>()
const home = ref<HomeBanners>()
const interval = ref<BannerInterval>()
const editor = ref<{ readonly: boolean; detail?: BannerDetail }>()
const confirm = ref<Confirmation>()
const { busy, run } = useTask()
const labels = ref(bannerLabels({}))
const { busy: dictLoading, error: dictError, run: readDicts } = useTask()
const hasTargets = computed(() => Object.keys(labels.value.targets).length > 0)
const loading = ref(false)
const listError = useToastError()
const previewError = useToastError()
const hidden = ref(document.hidden)
const failedImages = ref(new Set<string>())
const stats = computed(() => {
  const s = table.value?.summary
  const { statuses, phases } = labels.value
  return [
    { key: 'total', label: 'Banner 总数', value: s?.total, unit: '张', tone: 'violet', icon: '▤', foot: '全部未删除配置' },
    { key: 'enabled', label: statuses.ENABLED || 'ENABLED', value: s?.enabled, unit: '张', tone: 'cyan', icon: '↑', foot: '包含排期外活动' },
    { key: 'visible', label: phases.ACTIVE || 'ACTIVE', value: s?.visible, unit: '张', tone: 'green', icon: '◉', foot: '首页生效中' },
    { key: 'pending', label: statuses.PENDING || 'PENDING', value: s?.pending, unit: '张', tone: 'orange', icon: '◷', foot: phases.PENDING || 'PENDING' },
    { key: 'disabled', label: statuses.DISABLED || 'DISABLED', value: s?.disabled, unit: '张', tone: 'blue', icon: '↓', foot: phases.DISABLED || 'DISABLED' },
  ]
})
const confirmLabel = computed(() => {
  if (!confirm.value || confirm.value.kind === 'interval') return '设置轮播时间'
  if (confirm.value.kind === 'delete') return '删除'
  return confirm.value.row.status === 'ENABLED' ? '下架' : '上架'
})

let timer: number | undefined
let generation = 0

async function refresh(page = table.value?.page ?? 1) {
  window.clearTimeout(timer)
  if (!can('banners')) return
  const current = ++generation
  const start = performance.now()
  loading.value = true
  // 列表和公开预览分别处理异常，预览故障时仍可下架和修正资料。
  const [list, settings, live] = await Promise.allSettled([
    getBanners(page, pageSize), getBannerInterval(), getHomeBanners(),
  ])
  if (current !== generation) return
  if (list.status === 'fulfilled') {
    const lastPage = Math.max(1, Math.ceil(list.value.total / pageSize))
    if (page > lastPage) {
      await refresh(lastPage)
      return
    }
    table.value = list.value
    failedImages.value.clear()
  } else table.value = undefined
  interval.value = settings.status === 'fulfilled' ? settings.value : undefined
  home.value = live.status === 'fulfilled' ? live.value : undefined
  listError.value = list.status === 'rejected' ? '读取列表失败。' + list.reason.message
    : settings.status === 'rejected' ? '读取轮播时间失败。' + settings.reason.message : ''
  previewError.value = live.status === 'rejected' ? '读取公开预览失败。' + live.reason.message : ''
  loading.value = false
  if (hidden.value || tab.value !== 'banner') return
  const delays = [table.value, home.value].map(result => result
    ? refreshDelay(result.serverTime, result.nextChangeAt, performance.now() - start)
    : 60000)
  timer = window.setTimeout(() => refresh(), Math.min(...delays))
}

watch(tab, value => {
  if (value === 'banner') reload()
  else window.clearTimeout(timer)
})

watch(() => confirm.value && can('banners.' + confirm.value.kind), allowed => {
  if (!allowed) confirm.value = undefined
})

function loadLabels() {
  if (!can('banners')) return
  return readDicts(async () => {
    try {
      labels.value = await loadBannerLabels()
    } catch (cause) {
      labels.value = bannerLabels({})
      throw cause
    }
    if (!labels.value.complete) throw new Error('部分选项缺失，请联系管理员检查配置。')
  })
}

// 进页、回到前台及手动刷新时同步名称。翻页和排期定时器不重复请求字典。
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

function openEditor(row: Banner, readonly: boolean) {
  run(async () => {
    const detail = await getBanner(row.id)
    if (!readonly && detail.status === 'ENABLED') {
      await refresh()
      throw new Error('当前记录已上架，请先下架再编辑')
    }
    editor.value = { detail, readonly }
  })
}

function closeEditor(saved: boolean) {
  const created = !editor.value?.detail
  if (!editor.value?.readonly) {
    if (saved) toast(created ? '已保存，请确认排期后上架' : '修改已保存')
    refresh(saved && created ? Math.ceil(((table.value?.total ?? 0) + 1) / pageSize) : undefined)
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
  if (action.kind === 'interval') {
    change(() => saveBannerInterval(action.settings), '轮播时间已更新')
  } else if (action.kind === 'delete') {
    change(() => deleteBanner(action.row), '已删除 Banner')
  } else {
    change(() => setBannerEnabled(action.row, action.row.status !== 'ENABLED'), `已${confirmLabel.value}`)
  }
}

function move(row: Banner, direction: 'UP' | 'DOWN', index: number) {
  const page = table.value!.page
  const destination = index + (direction === 'UP' ? -1 : 1)
  change(() => moveBanner(row, direction), '轮播顺序已更新', page + Math.floor(destination / pageSize))
}
</script>

<template>
  <PageTitle :description="pageDescription">
    <div v-if="tab === 'banner'" class="heading-actions">
      <button class="btn" :disabled="loading || busy || dictLoading" @click="reload">{{ loading ? '读取中…' : '刷新' }}</button>
    </div>
  </PageTitle>
  <template v-if="can('banners')">
    <div class="home-tabs" role="tablist" aria-label="首页内容设置">
      <button
        v-for="item in tabs" :key="item.key" type="button" role="tab"
        :aria-selected="tab === item.key" @click="tab = item.key"
      >{{ item.label }}</button>
    </div>
    <template v-if="tab === 'banner'">
    <StatStrip class="banner-stats" :cards="stats" />
    <p v-if="dictError" class="error" role="alert">
      缺少名称时显示编码，未加载的跳转类型不可选。
      <button class="btn btn-sm" :disabled="dictLoading" @click="loadLabels">重试</button>
    </p>

    <div class="banner-layout">
      <aside class="panel">
        <header class="panel-heading">
          <h2>小程序首页预览</h2>
          <span v-if="home" class="right chip chip-success">{{ home.items.length }} 张生效</span>
        </header>
        <div class="phone-panel">
          <BannerPhone :home="home" :paused="hidden || !!editor || !!confirm" @refresh="refresh()" />
        </div>
      </aside>
      <section class="panel records" aria-label="轮播图配置">
        <header class="panel-heading">
          <div>
            <h2>轮播图配置</h2>
            <p>全部排期按上海时间显示</p>
          </div>
          <div class="right">
            <button
              v-if="interval && can('banners.interval')" class="btn" :disabled="busy"
              @click="confirm = { kind: 'interval', settings: { ...interval } }"
            >轮播时间 {{ interval.intervalSeconds }} 秒</button>
            <span v-else-if="interval" class="count-badge">轮播时间 {{ interval.intervalSeconds }} 秒</span>
            <button
              v-if="can('banners.create')" class="btn btn-primary" :disabled="busy || !hasTargets"
              @click="editor = { readonly: false }"
            >＋ 新增 Banner</button>
          </div>
        </header>
        <div v-if="!table?.items.length" class="empty-state">
          <template v-if="loading">正在读取轮播图…</template>
          <template v-else-if="!table">列表暂不可用，请刷新重试。</template>
          <template v-else>暂无 Banner，首页将显示品牌默认图。</template>
        </div>
        <article v-for="(row, i) in table?.items" :key="row.id" class="record">
          <div class="thumb-wrap">
            <img
              v-if="imageAddress(row.imageUrl) && !failedImages.has(row.id)" :src="imageAddress(row.imageUrl)"
              alt="" loading="lazy" referrerpolicy="no-referrer" @error="failedImages.add(row.id)"
            />
            <span v-else>{{ row.imageUrl ? '图片加载失败' : '暂无图片' }}</span>
            <b>{{ (table!.page - 1) * pageSize + i + 1 }}</b>
          </div>
          <div class="info">
            <div class="title-row">
              <h3>{{ row.title }}</h3>
              <div class="labels">
                <span :class="['chip', row.status === 'ENABLED' ? 'chip-brand' : row.status === 'PENDING' ? 'chip-warn' : 'chip-muted']">
                  {{ labels.statuses[row.status] || row.status }}
                </span>
                <span :class="['chip', row.visible ? 'chip-success' : 'chip-muted']">
                  {{ labels.phases[row.displayPhase] || row.displayPhase }}
                </span>
              </div>
            </div>
            <p v-if="row.subtitle" class="subtitle">{{ row.subtitle }}</p>
            <p>
              跳转 · {{ Object.hasOwn(labels.targets, row.targetType) ? labels.targets[row.targetType] : row.targetType || '原目标待完善' }}
              <template v-if="row.productName || row.categoryName"> · {{ row.productName || row.categoryName }}</template>
            </p>
            <p>排期 · {{ formatCatalogTime(row.startAt) }} 至 {{ formatCatalogTime(row.endAt) }}</p>
            <p v-if="row.invalidReason" class="warning">{{ row.invalidReason }}</p>
          </div>
          <div class="actions">
            <template v-if="can('banners.reorder')">
              <button
                class="btn btn-sm" :disabled="busy || !row.canMoveUp || !row.previous"
                :aria-label="'上移 ' + row.title" title="上移" @click="move(row, 'UP', i)"
              >↑</button>
              <button
                class="btn btn-sm" :disabled="busy || !row.canMoveDown || !row.next"
                :aria-label="'下移 ' + row.title" title="下移" @click="move(row, 'DOWN', i)"
              >↓</button>
            </template>
            <button class="btn btn-sm" :disabled="busy" @click="openEditor(row, true)">查看预览</button>
            <button
              v-if="can('banners.edit')" class="btn btn-sm" :disabled="busy || !hasTargets || row.status === 'ENABLED'"
              :title="row.status === 'ENABLED' ? '请先下架' : ''" @click="openEditor(row, false)"
            >编辑</button>
            <button
              v-if="can('banners.visibility')" class="btn btn-sm btn-soft" :disabled="busy"
              @click="confirm = { kind: 'visibility', row }"
            >{{ row.status === 'ENABLED' ? '下架' : '上架' }}</button>
            <button
              v-if="can('banners.delete')" class="btn btn-sm btn-danger" :disabled="busy || row.status === 'ENABLED'"
              :title="row.status === 'ENABLED' ? '请先下架' : ''" @click="confirm = { kind: 'delete', row }"
            >删除</button>
          </div>
        </article>
        <Pager
          v-if="table" :page="table.page" :total="table.total" :size="table.size"
          @change="refresh"
        />
      </section>
    </div>
    <BannerEditor
      v-if="editor" :detail="editor.detail" :readonly="editor.readonly"
      :labels="labels" :dict-error="dictError" @retry="loadLabels"
      @close="closeEditor(false)" @saved="closeEditor(true)"
    />
    <EditorDialog
      v-if="confirm" size="sm" :title="confirm.kind === 'interval' ? confirmLabel : '确认' + confirmLabel + ' Banner'"
      @close="!busy && (confirm = undefined)"
    >
      <div v-if="confirm.kind === 'interval'" class="choices">
        <label v-for="seconds in [3, 5]" :key="seconds">
          <input v-model="confirm.settings.intervalSeconds" type="radio" :value="seconds" :disabled="busy" />
          {{ seconds }} 秒
        </label>
      </div>
      <div v-else class="confirmation">
        <strong>《{{ confirm.row.title }}》</strong>
        <p v-if="confirm.kind === 'delete'">删除后将从配置列表移除，页面无法恢复。</p>
        <p v-else-if="confirm.row.status === 'ENABLED'">下架后用户将无法继续访问此活动。</p>
        <p v-else>上架后仅在排期内且目标有效时展示。到期后自动隐藏。</p>
      </div>
      <template #footer>
        <button class="btn" :disabled="busy" @click="confirm = undefined">取消</button>
        <button
          :class="['btn', confirm.kind === 'delete' ? 'btn-danger' : 'btn-primary']"
          :disabled="busy" @click="applyConfirmation"
        >{{ busy ? '提交中…' : confirm.kind === 'interval' ? '保存设置' : '确认' + confirmLabel }}</button>
      </template>
    </EditorDialog>
    </template>
    <HomeNotices v-else-if="tab === 'notice'" />
    <HomeHotProducts v-else />
  </template>
  <p v-else class="error">当前账号未获得首页 Banner 的全局访问权限。</p>
</template>

<style scoped>
.home-tabs { display: flex; align-items: center; gap: 7px; width: fit-content; max-width: 100%; margin-bottom: 18px; padding: 5px; overflow: auto; background: var(--surface-2); border: 1px solid var(--line); border-radius: 12px; }
.home-tabs button { padding: 11px 19px; border: 0; border-radius: 9px; background: transparent; color: var(--text-2); font-size: 13px; white-space: nowrap; }
.home-tabs button[aria-selected='true'] { background: var(--brand); color: white; }
.banner-stats { grid-template-columns: repeat(5, minmax(0, 1fr)); }
.banner-stats :deep(.stat-label), .banner-stats :deep(.stat-foot) { overflow-wrap: anywhere; }
.labels, .labels .chip { max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
.banner-layout { display: grid; grid-template-columns: 340px minmax(0, 1fr); gap: 18px; align-items: start; }
aside { position: sticky; top: 82px; }
.phone-panel { padding: 20px 10px; background: linear-gradient(150deg, var(--surface-2), var(--brand-soft)); }
.records { container-type: inline-size; }
.panel-heading, .panel-heading .right { flex-wrap: wrap; }
.record { display: grid; grid-template-columns: 134px minmax(0, 1fr); gap: 10px 16px; padding: 18px; border-bottom: 1px solid var(--line); }
.record:last-of-type { border: none; }
.record:hover { background: var(--surface-hover); }
.thumb-wrap { position: relative; display: grid; place-items: center; aspect-ratio: 1.6; background: var(--surface-3); border-radius: 10px; overflow: hidden; color: var(--text-3); font-size: 11px; }
.thumb-wrap img { width: 100%; height: 100%; object-fit: cover; position: absolute; }
.thumb-wrap b { position: absolute; top: 6px; left: 6px; padding: 2px 7px; border-radius: 6px; background: rgb(15 10 38 / .72); color: white; }
.info, .confirmation { overflow-wrap: anywhere; }
.title-row, .labels, .actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.title-row { justify-content: space-between; }
.title-row h3 { margin: 0; font-size: 14px; }
.info p { margin: 6px 0 0; font-size: 12px; line-height: 1.5; color: var(--text-2); }
.info .subtitle { color: var(--text-3); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.info .warning { color: var(--danger); }
.actions { grid-column: 2; }
@container (max-width: 560px) {
  .record { grid-template-columns: 92px minmax(0, 1fr); gap: 12px; padding: 14px; }
  .actions { grid-column: 1 / -1; }
  .panel-heading .right { margin-left: 0; }
}
@media (max-width: 1150px) {
  .banner-layout { grid-template-columns: 290px minmax(0, 1fr); }
  .banner-stats { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 980px) {
  .banner-layout { grid-template-columns: minmax(0, 1fr); gap: 0; }
  aside { position: static; }
}
@media (max-width: 620px) {
  .banner-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .home-tabs button { padding: 10px 12px; font-size: 11px; }
}
</style>
