<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { getHomeNotices, type HomeNotices } from '../api/announcements'
import { formatCatalogTime } from '../api/catalogTime'
import { hotLabels, loadHotLabels, type HotLabels } from '../api/homeContentDisplay'
import {
  deleteHotManual, getHomeHotProducts, getHotManual, getHotManuals, getHotMode, getHotThresholds,
  saveHotMode, saveHotThreshold, setHotManualEnabled,
  type HomeHotProducts, type HotManualPage, type HotManualRow, type HotMode, type HotModeView,
  type HotThresholdPage, type HotThresholdRow,
} from '../api/hotProducts'
import { ApiError } from '../api/http'
import EditorDialog from '../components/EditorDialog.vue'
import HomeContentPhone from '../components/HomeContentPhone.vue'
import Pager from '../components/Pager.vue'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'
import { toast, useToastError } from '../toast'
import { imageAddress, refreshDelay } from './bannerContent'
import {
  hotPrice, manualEditable, mergeThresholdInputs, parseThreshold, reconcileModeRefresh, thresholdNote,
  thresholdUnchanged,
} from './hotContent'
import HotManualEditor from './HotManualEditor.vue'

type Confirmation = { kind: 'enable' | 'disable' | 'delete'; row: HotManualRow }

const pageSize = 10
const modeView = ref<HotModeView>()
const selectedMode = ref<HotMode>('AUTO')
const thresholds = ref<HotThresholdPage>()
const manuals = ref<HotManualPage>()
const notices = ref<HomeNotices>()
const homeHot = ref<HomeHotProducts>()
const manualPage = ref(1)
const thresholdInputs = ref<Record<string, string>>({})
// 保留未保存修改时记录其基准版本，服务端并发变更后保存仍会触发 409。
const editedThresholds = ref<Record<string, number | null>>({})
const modeBaseVersion = ref<number>()
const editor = ref<{ detail?: HotManualRow }>()
const confirm = ref<Confirmation>()
const labels = ref<HotLabels>(hotLabels({}))
const { busy, run } = useTask()
const { busy: dictLoading, error: dictError, run: readDicts } = useTask()
const { busy: modeBusy, run: runMode } = useTask()
const loading = ref(false)
const listError = useToastError()
const previewError = useToastError()
const hidden = ref(document.hidden)
const failedImages = ref(new Set<string>())
const modeDirty = computed(() => !!modeView.value && selectedMode.value !== modeView.value.mode)
const currentMode = computed(() => modeView.value?.mode ?? 'AUTO')
const manualRows = computed(() => manuals.value?.items ?? [])
const confirmLabel = computed(() => {
  if (!confirm.value) return ''
  if (confirm.value.kind === 'delete') return '删除'
  return confirm.value.kind === 'enable' ? '生效' : '下线'
})

let timer: number | undefined
let generation = 0

async function refresh(page = manualPage.value) {
  window.clearTimeout(timer)
  if (!can('banners')) return
  manualPage.value = page
  const current = ++generation
  const start = performance.now()
  loading.value = true
  // 配置与公开预览分别处理异常，预览故障时仍可维护模式、阈值和手动配置。
  const [mode, thresholdList, manualList, noticeList, hotHome] = await Promise.allSettled([
    getHotMode(), getHotThresholds(), getHotManuals(page, pageSize), getHomeNotices(), getHomeHotProducts(),
  ])
  if (current !== generation) return
  failedImages.value.clear()
  if (manualList.status === 'fulfilled') {
    const lastPage = Math.max(1, Math.ceil(manualList.value.total / pageSize))
    if (page > lastPage) {
      await refresh(lastPage)
      return
    }
    manuals.value = manualList.value
  } else manuals.value = undefined
  if (mode.status === 'fulfilled') {
    const next = reconcileModeRefresh(modeDirty.value, selectedMode.value, mode.value.mode)
    modeView.value = mode.value
    selectedMode.value = next.selectedMode
    if (next.clearBaseVersion) modeBaseVersion.value = undefined
  } else modeView.value = undefined
  thresholds.value = thresholdList.status === 'fulfilled' ? thresholdList.value : undefined
  if (thresholds.value) {
    thresholdInputs.value = mergeThresholdInputs(
      thresholds.value.items, new Set(Object.keys(editedThresholds.value)), thresholdInputs.value,
    )
    const present = new Set(thresholds.value.items.map(row => row.saleProductNo))
    editedThresholds.value = Object.fromEntries(
      Object.entries(editedThresholds.value).filter(([no]) => present.has(no)),
    )
  }
  notices.value = noticeList.status === 'fulfilled' ? noticeList.value : undefined
  homeHot.value = hotHome.status === 'fulfilled' ? hotHome.value : undefined
  const failed = [mode, thresholdList, manualList].find(result => result.status === 'rejected')
  listError.value = failed?.status === 'rejected' ? '读取热销配置失败。' + failed.reason.message : ''
  const previewFailed = [noticeList, hotHome].find(result => result.status === 'rejected')
  previewError.value = previewFailed?.status === 'rejected'
    ? '读取公开预览失败。' + previewFailed.reason.message : ''
  loading.value = false
  if (hidden.value) return
  const delays = [manuals.value, notices.value, homeHot.value].map(result => result
    ? refreshDelay(result.serverTime, result.nextChangeAt, performance.now() - start)
    : 60000)
  timer = window.setTimeout(() => refresh(), Math.min(...delays))
}

watch(() => confirm.value && can(confirm.value.kind === 'delete' ? 'banners.hot.delete' : 'banners.hot.visibility'),
  allowed => {
    if (!allowed) confirm.value = undefined
  })

function loadLabels() {
  if (!can('banners')) return
  return readDicts(async () => {
    try {
      labels.value = await loadHotLabels()
    } catch (cause) {
      labels.value = hotLabels({})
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

function markMode() {
  if (modeBaseVersion.value === undefined && modeView.value) modeBaseVersion.value = modeView.value.version
}

function saveMode() {
  const view = modeView.value
  if (!view || !modeDirty.value || !can('banners.hot.mode')) return
  const target = selectedMode.value
  const version = modeBaseVersion.value ?? view.version
  runMode(async () => {
    try {
      await saveHotMode(version, target)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        throw new Error(`${cause.message}。已请求最新配置，请核对后重试。`)
      }
      throw cause
    } finally {
      modeBaseVersion.value = undefined
      await refresh()
    }
  }, `已切换为${labels.value.modes[target] || target}`)
}

function markThreshold(saleProductNo: string, version: number | null) {
  if (saleProductNo in editedThresholds.value) return
  editedThresholds.value = { ...editedThresholds.value, [saleProductNo]: version }
}

function clearThresholdEdit(saleProductNo: string) {
  const next = { ...editedThresholds.value }
  delete next[saleProductNo]
  editedThresholds.value = next
}

function slotText(row: Pick<HotManualRow, 'rowNo' | 'position'>) {
  return row.rowNo && row.position
    ? `第 ${row.rowNo} 排 · ${row.position === 1 ? '左' : '右'}` : '待补齐排位'
}

function saveThreshold(row: HotThresholdRow) {
  if (!can('banners.hot.threshold')) return
  let threshold: number
  try {
    threshold = parseThreshold(thresholdInputs.value[row.saleProductNo] ?? '')
  } catch (cause) {
    toast(cause instanceof Error ? cause.message : '阈值无效', 'error')
    return
  }
  const base = row.saleProductNo in editedThresholds.value
    ? editedThresholds.value[row.saleProductNo] : row.version
  run(async () => {
    try {
      await saveHotThreshold(row.saleProductNo, threshold, base)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        throw new Error(`${cause.message}。已请求最新数据，请核对后重试。`)
      }
      throw cause
    } finally {
      clearThresholdEdit(row.saleProductNo)
      await refresh()
    }
  }, '阈值已保存')
}

function openEditor(row?: HotManualRow) {
  if (!row) {
    editor.value = {}
    return
  }
  if (!manualEditable(row)) {
    toast('已生效的手动热销配置须先下线再编辑', 'error')
    return
  }
  run(async () => {
    const detail = await getHotManual(row.id)
    if (!manualEditable(detail)) {
      await refresh()
      throw new Error('已生效的手动热销配置须先下线再编辑')
    }
    editor.value = { detail }
  })
}

function closeEditor(saved: boolean) {
  const current = editor.value
  if (current && saved) {
    const created = !current.detail
    toast(created ? '已新增手动热销草稿，请确认排期后生效' : '手动热销配置已保存')
    refresh(created ? Math.ceil(((manuals.value?.total ?? 0) + 1) / pageSize) : undefined)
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
    change(() => deleteHotManual(action.row), '已删除手动热销配置')
  } else if (action.kind === 'enable') {
    change(() => setHotManualEnabled(action.row, true), '手动热销配置已生效')
  } else {
    change(() => setHotManualEnabled(action.row, false), '手动热销配置已下线')
  }
}
</script>

<template>
  <p v-if="dictError" class="error" role="alert">
    缺少名称时显示编码。
    <button class="btn btn-sm" :disabled="dictLoading" @click="loadLabels">重试</button>
  </p>
  <p v-if="listError" class="error" role="alert">{{ listError }}</p>
  <div class="banner-layout">
    <aside class="panel">
      <header class="panel-heading">
        <h2>小程序首页预览</h2>
        <span v-if="homeHot" class="right chip chip-success">{{ homeHot.items.length }} 个热销商品</span>
      </header>
      <div class="phone-panel">
        <HomeContentPhone :notices="notices" :hot="homeHot" :labels="labels" show-hot />
        <p v-if="previewError" class="error" role="alert">{{ previewError }}</p>
      </div>
    </aside>
    <div class="stack">
      <section class="panel" aria-label="热销推荐模式">
        <header class="panel-heading">
          <div>
            <h2>推荐模式</h2>
            <p>切换只改变当前生效方式，已保存的阈值与手动配置都会保留</p>
          </div>
          <div class="right">
            <button class="btn" :disabled="loading || busy || dictLoading" @click="reload">
              {{ loading ? '读取中…' : '刷新' }}
            </button>
            <button
              v-if="can('banners.hot.mode')" class="btn btn-primary"
              :disabled="modeBusy || !modeDirty" @click="saveMode"
            >{{ modeBusy ? '保存中…' : '保存模式' }}</button>
          </div>
        </header>
        <div class="mode-choices">
          <label
            v-for="mode in (['AUTO', 'MANUAL'] as const)" :key="mode"
            :class="['mode-option', { active: selectedMode === mode }]"
          >
            <input
              v-model="selectedMode" type="radio" name="hot-mode" :value="mode"
              :disabled="!can('banners.hot.mode') || modeBusy"
              @change="markMode"
            />
            <div>
              <strong>{{ labels.modes[mode] || mode }}</strong>
              <small>
                {{ mode === 'AUTO'
                  ? '统计公开可买商品的成交订单数，严格超过阈值入榜，两列自动排位'
                  : '按排号和左右位置手动配置商品与排期，冲突排期不能同时生效' }}
              </small>
            </div>
          </label>
        </div>
        <p class="muted mode-note">
          当前生效：{{ labels.modes[currentMode] || currentMode }}
          <template v-if="thresholds">
            · 未单独设置的商品默认阈值 {{ thresholds.defaultThreshold }}（成交订单数严格超过 N 才入榜）
          </template>
        </p>
        <p v-if="modeDirty" class="mode-dirty-tip" role="status">下方为所选模式配置，保存后生效</p>
      </section>

      <section v-if="selectedMode === 'AUTO'" class="panel records" aria-label="成交订单数阈值">
        <header class="panel-heading">
          <div>
            <h2>按成交订单数推荐</h2>
            <p>
              按成交订单数统计：现金单实际支付或账期单合同已签各计 1 次；同一订单同一商品只计 1 次；
              严格超过 N 次才入榜；不代表财务已回款。
            </p>
          </div>
        </header>
        <div v-if="!thresholds?.items.length" class="empty-state">
          <template v-if="loading">正在读取商品与成交数据…</template>
          <template v-else-if="!thresholds">列表暂不可用，请刷新重试。</template>
          <template v-else>暂无可统计的公开可买商品。</template>
        </div>
        <article v-for="row in thresholds?.items" :key="row.saleProductNo" class="record">
          <div class="thumb-wrap">
            <img
              v-if="imageAddress(row.imageUrl) && !failedImages.has('threshold:' + row.saleProductNo)"
              :src="imageAddress(row.imageUrl)" alt="" loading="lazy" referrerpolicy="no-referrer"
              @error="failedImages.add('threshold:' + row.saleProductNo)"
            />
            <span v-else>{{ imageAddress(row.imageUrl) ? '图片加载失败' : '暂无图片' }}</span>
          </div>
          <div class="info">
            <div class="title-row">
              <h3>{{ row.name }}</h3>
              <div class="labels">
                <span :class="['chip', row.eligible ? 'chip-success' : 'chip-muted']">
                  {{ row.eligible ? '入榜' : '未入榜' }}
                </span>
              </div>
            </div>
            <p>{{ row.saleProductNo }} · {{ row.categoryName }} · {{ hotPrice(row.priceFrom) }}</p>
            <p>成交订单数 <b>{{ row.orderCount }}</b></p>
          </div>
          <div class="threshold-cell">
            <div class="threshold-edit">
              <label class="field">
                <span>入榜阈值</span>
                <input
                  v-model="thresholdInputs[row.saleProductNo]" type="number" min="0" step="1"
                  :disabled="!can('banners.hot.threshold') || busy"
                  @input="markThreshold(row.saleProductNo, row.version)"
                />
              </label>
              <button
                v-if="can('banners.hot.threshold')" class="btn btn-sm btn-soft"
                :disabled="busy || thresholdUnchanged(thresholdInputs[row.saleProductNo], row.threshold)"
                :title="thresholdUnchanged(thresholdInputs[row.saleProductNo], row.threshold) ? '与当前生效阈值一致' : undefined"
                @click="saveThreshold(row)"
              >保存阈值</button>
            </div>
            <p class="threshold-note">
              {{ thresholdNote(row.version, thresholdInputs[row.saleProductNo], row.threshold) }}
            </p>
          </div>
        </article>
      </section>

      <section v-else class="panel records" aria-label="手动热销配置">
        <header class="panel-heading">
          <div>
            <h2>手动配置热销商品</h2>
            <p>
              按排号、位置排序，仅已生效且在排期内、商品公开可买时展示；
              同排位或同商品排期重叠不能同时生效。
            </p>
          </div>
          <div class="right">
            <span v-if="manuals" class="count-badge">
              {{ manuals.summary.visible }} / {{ manuals.summary.total }} 展示中
            </span>
            <button
              v-if="can('banners.hot.create')" class="btn btn-primary" :disabled="busy"
              @click="openEditor()"
            >＋ 新增手动热销</button>
          </div>
        </header>
        <div v-if="!manualRows.length" class="empty-state">
          <template v-if="loading">正在读取手动热销配置…</template>
          <template v-else-if="!manuals">列表暂不可用，请刷新重试。</template>
          <template v-else>暂无手动热销配置。</template>
        </div>
        <article v-for="row in manualRows" :key="row.id" class="record">
          <div class="thumb-wrap">
            <img
              v-if="imageAddress(row.imageUrl) && !failedImages.has('manual:' + row.id)"
              :src="imageAddress(row.imageUrl)" alt="" loading="lazy" referrerpolicy="no-referrer"
              @error="failedImages.add('manual:' + row.id)"
            />
            <span v-else>{{ imageAddress(row.imageUrl) ? '图片加载失败' : '暂无图片' }}</span>
            <b>{{ slotText(row) }}</b>
          </div>
          <div class="info">
            <div class="title-row">
              <h3>{{ row.productName || '商品已失效' }}</h3>
              <div class="labels">
                <span :class="['chip', row.status === 'ENABLED' ? 'chip-brand' : row.status === 'PENDING' ? 'chip-warn' : 'chip-muted']">
                  {{ labels.statuses[row.status] || row.status }}
                </span>
                <span :class="['chip', row.visible ? 'chip-success' : 'chip-muted']">
                  {{ labels.phases[row.displayPhase] || row.displayPhase }}
                </span>
              </div>
            </div>
            <p>
              {{ row.saleProductNo }}
              <template v-if="row.categoryName"> · {{ row.categoryName }}</template>
              <template v-if="row.priceFrom != null"> · {{ hotPrice(row.priceFrom) }}</template>
            </p>
            <p>排期 · {{ formatCatalogTime(row.startAt) }} 至 {{ formatCatalogTime(row.endAt) }}</p>
            <p>首次生效 · {{ row.firstEnabledAt ? formatCatalogTime(row.firstEnabledAt) : '尚未生效' }}</p>
            <p v-if="row.invalidReason" class="warning">{{ row.invalidReason }}</p>
          </div>
          <div class="actions">
            <button
              v-if="can('banners.hot.edit')" class="btn btn-sm"
              :disabled="busy || !manualEditable(row)" :title="!manualEditable(row) ? '已生效请先下线' : ''"
              @click="openEditor(row)"
            >编辑</button>
            <button
              v-if="can('banners.hot.visibility')" class="btn btn-sm btn-soft" :disabled="busy"
              @click="confirm = { kind: row.status === 'ENABLED' ? 'disable' : 'enable', row }"
            >{{ row.status === 'ENABLED' ? '下线' : '生效' }}</button>
            <button
              v-if="can('banners.hot.delete')" class="btn btn-sm btn-danger"
              :disabled="busy || !manualEditable(row)" :title="!manualEditable(row) ? '已生效请先下线' : ''"
              @click="confirm = { kind: 'delete', row }"
            >删除</button>
          </div>
        </article>
        <Pager v-if="manuals" :page="manuals.page" :total="manuals.total" :size="manuals.size" @change="refresh" />
      </section>
    </div>
  </div>
  <HotManualEditor
    v-if="editor" :detail="editor.detail" :labels="labels"
    @close="closeEditor(false)" @saved="closeEditor(true)"
  />
  <EditorDialog
    v-if="confirm" size="sm" :title="'确认' + confirmLabel + '手动热销配置'"
    @close="!busy && (confirm = undefined)"
  >
    <div class="confirmation">
      <strong>
        {{ confirm.row.productName || confirm.row.saleProductNo }}
        · {{ slotText(confirm.row) }}
      </strong>
      <p v-if="confirm.kind === 'delete'">删除后将从手动热销配置移除，页面无法恢复。</p>
      <p v-else-if="confirm.kind === 'enable'">生效后仅在排期内且商品公开可买时展示；与已生效排期冲突时将被拒绝。</p>
      <p v-else>下线后首页将不再展示此排位。</p>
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
.banner-layout { display: grid; grid-template-columns: 340px minmax(0, 1fr); gap: 18px; align-items: start; }
aside { position: sticky; top: 82px; }
.phone-panel { padding: 20px 10px; background: linear-gradient(150deg, var(--surface-2), var(--brand-soft)); }
.phone-panel .error { margin: 12px 4px 0; }
.stack { min-width: 0; }
.records { container-type: inline-size; }
.panel-heading, .panel-heading .right { flex-wrap: wrap; }
.mode-choices { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; padding: 16px 18px 0; }
.mode-option { display: flex; align-items: flex-start; gap: 10px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface-2); cursor: pointer; }
.mode-option.active { border-color: var(--brand); background: var(--brand-soft); }
.mode-option input { margin-top: 3px; }
.mode-option strong { display: block; font-size: 13px; }
.mode-option small { display: block; margin-top: 4px; color: var(--text-3); font-size: 11px; line-height: 1.5; }
.mode-note { margin: 0; padding: 10px 18px 16px; font-size: 11.5px; }
.mode-dirty-tip { margin: 0; padding: 0 18px 16px; color: var(--brand-ink); font-size: 11.5px; }
.record {
  display: grid; align-items: center; padding: 18px; border-bottom: 1px solid var(--line);
  grid-template-columns: 134px minmax(0, 1fr) minmax(230px, 250px); gap: 10px 16px;
}
.record:last-of-type { border: none; }
.record:hover { background: var(--surface-hover); }
.thumb-wrap { position: relative; display: grid; place-items: center; aspect-ratio: 1.6; background: var(--surface-3); border-radius: 10px; overflow: hidden; color: var(--text-3); font-size: 11px; }
.thumb-wrap img { width: 100%; height: 100%; object-fit: cover; position: absolute; }
.thumb-wrap b { position: absolute; inset: auto 6px 6px; padding: 2px 7px; border-radius: 6px; background: rgb(15 10 38 / .72); color: white; font-size: 10px; text-align: center; }
.info, .confirmation { overflow-wrap: anywhere; }
.title-row, .labels, .actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.title-row { justify-content: space-between; }
.title-row h3 { margin: 0; font-size: 14px; }
.info p { margin: 6px 0 0; font-size: 12px; line-height: 1.5; color: var(--text-2); }
.info .warning { color: var(--danger); }
.actions { grid-column: 2; }
.threshold-cell { grid-column: 3; grid-row: 1; min-width: 0; }
.threshold-edit { display: flex; align-items: flex-end; gap: 10px; flex-wrap: wrap; }
.threshold-edit .field { flex: 1 1 110px; min-width: 100px; }
.threshold-edit .btn { height: 34px; }
.threshold-note { margin: 4px 0 0; color: var(--text-3); font-size: 11px; line-height: 1.4; }
@container (max-width: 680px) {
  .record { grid-template-columns: 134px minmax(0, 1fr); align-items: start; }
  .threshold-cell { grid-column: 2; grid-row: auto; }
}
@container (max-width: 560px) {
  .record { grid-template-columns: 92px minmax(0, 1fr); gap: 12px; padding: 14px; }
  .actions, .threshold-cell { grid-column: 1 / -1; }
  .panel-heading .right { margin-left: 0; }
}
@media (max-width: 1150px) {
  .banner-layout { grid-template-columns: 290px minmax(0, 1fr); }
}
@media (max-width: 980px) {
  .banner-layout { grid-template-columns: minmax(0, 1fr); gap: 0; }
  aside { position: static; }
  .mode-choices { grid-template-columns: minmax(0, 1fr); }
}
</style>
