<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import {
  clubDictCodes,
  coordinateText,
  previewClubCoordinate,
  clubIssues,
  clubSummary,
  deleteClub,
  getClubDetail,
  getClubLevelRules,
  listClubs,
  listSystemRegions,
  saveClub,
  type ClubDetail,
  type ClubDraft,
  type ClubFilters,
  type ClubItem,
  type ClubSummary,
  type SystemRegion,
} from '../api/clubs'
import { loadDicts, type DictMap } from '../api/dicts'
import { signClubLicenseUrl, uploadClubLicense, uploadPublicImage } from '../api/media'
import type { Page } from '../api/system'
import { can, hasGlobalPermission } from '../router'
import { masterWorkbook } from '../api/workbook'
import ClubImport from '../views/ClubImport.vue'
import { useTask } from '../task'
import PageTitle from '../components/PageTitle.vue'
import StatStrip from '../components/StatStrip.vue'
import Pager from '../components/Pager.vue'
import UserRecords from '../views/UserRecords.vue'
import ClubLevels from '../views/ClubLevels.vue'
import EditorDialog from '../components/EditorDialog.vue'
import MasterThumb from '../components/MasterThumb.vue'

const { run, error, busy } = useTask()

const emptyFilters: ClubFilters = {
  keyword: '',
  levelCode: '',
  ordered: '',
  cityCode: '',
}
const filters = reactive<ClubFilters>({ ...emptyFilters })
const applied = ref<ClubFilters>({ ...emptyFilters })
const data = ref<Page<ClubItem>>({ items: [], page: 1, size: 10, total: 0 })
const summary = ref<ClubSummary>()
const dicts = ref<DictMap>({})
const regions = shallowRef<SystemRegion[]>([])

type DetailTab = 'basic' | 'paid' | 'account' | 'after' | 'invoice'
const dialogMode = ref<'closed' | 'records' | 'import' | 'view' | 'edit' | 'delete' | 'levelConfig'>('closed')
const detailTab = ref<DetailTab>('basic')
const current = ref<ClubItem>()
const currentDetail = ref<ClubDetail>()
const tabs = { basic: '基础信息', paid: '已购订单记录', account: '账期订单记录', after: '售后商品记录', invoice: '开票记录' }
const workbook = masterWorkbook('clubs', '俱乐部')
const canImport = computed(() => hasGlobalPermission('clubs.import') && hasGlobalPermission('clubs.create') && hasGlobalPermission('clubs'))
const canExport = computed(() => hasGlobalPermission('clubs.export') && hasGlobalPermission('clubs'))
const license = computed(() => currentDetail.value?.attachments.find(a => a.category === 'LICENSE'))
const extraTiers = ref<string[]>([])
const licenseUploading = ref(false)
const photoUploading = ref(false)

const tierOptions = computed(() => [...new Set([
  ...(dicts.value.club_tier ?? []).filter(t => t.enabled !== false).slice().sort((a, b) => a.sortOrder - b.sortOrder).map(t => t.code),
  ...extraTiers.value,
])])
const filterTiers = computed(() => tierOptions.value.slice().reverse())
const saving = computed(() => busy.value || licenseUploading.value || photoUploading.value)

const provinces = computed(() => regions.value.filter((r) => r.level === 1))
const cityGroups = computed(() => {
  const cities = regions.value.filter((r) => r.level === 2)
  return provinces.value.map((p) => ({
    province: p,
    cities: cities.filter((c) => c.parentCode === p.code),
  }))
})

function emptyDraft(): ClubDraft {
  return {
    clubCode: '',
    name: '',
    status: 'ENABLED',
    levelCode: 'NORMAL',
    provinceCode: '',
    cityCode: '',
    districtCode: '',
    detailAddress: '',
    ownerName: '',
    ownerPhone: '',
    invoiceTitle: '',
    taxNo: '',
    remark: '',
    managers: [],
    licenseFileName: '',
    licenseFileKey: '',
    photos: [],
  }
}

const draft = reactive<ClubDraft>(emptyDraft())

const draftCities = computed(() =>
  draft.provinceCode ? regions.value.filter((r) => r.level === 2 && r.parentCode === draft.provinceCode) : [],
)
const draftDistricts = computed(() =>
  draft.cityCode ? regions.value.filter((r) => r.level === 3 && r.parentCode === draft.cityCode) : [],
)

const districtName = ref('')
const districtCode = computed(() => draftDistricts.value.find(r => r.name === districtName.value.trim())?.code ?? '')
const coordinate = ref('')
const coordinateHint = ref('')
watch([dialogMode, () => draft.provinceCode, () => draft.cityCode, districtCode, () => draft.detailAddress],
  ([mode, provinceCode, cityCode, districtCode, detailAddress], _, cleanup) => {
    coordinate.value = ''
    coordinateHint.value = ''
    if (mode !== 'edit') return
    const old = current.value
    if (old?.coordCode && old.provinceCode === provinceCode && old.cityCode === cityCode &&
        old.districtCode === districtCode && old.detailAddress === detailAddress) {
      coordinate.value = coordinateText(old.coordCode)
      return
    }
    if (!provinceCode || !cityCode || !districtCode || !detailAddress.trim()) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      coordinateHint.value = '正在获取经纬度…'
      try {
        const result = await previewClubCoordinate({ provinceCode, cityCode, districtCode, detailAddress }, controller.signal)
        if (controller.signal.aborted) return
        coordinate.value = coordinateText(result.coordCode)
        coordinateHint.value = result.message
      } catch {
        if (!controller.signal.aborted) coordinateHint.value = '暂未获取坐标，请检查地图服务或详细地址'
      }
    }, 900)
    cleanup(() => {
      clearTimeout(timer)
      controller.abort()
    })
  })

const issues = ref<ReturnType<typeof clubIssues>>([])

function focusIssue(id: string) {
  document.getElementById(id)?.focus()
}

function onProvinceChange() {
  draft.cityCode = ''
  draft.districtCode = ''
  districtName.value = ''
}

function onCityChange() {
  draft.districtCode = ''
  districtName.value = ''
}

function levelChipClass(code: string) {
  if (code === 'A') return 'chip-brand'
  if (code === 'B') return 'chip-info'
  if (code === 'C') return 'chip-cyan'
  return 'chip-muted'
}

function levelText(code: string) {
  return (code === 'NORMAL' ? '0' : code) + ' 级'
}

function provinceCityText(item: ClubItem): string {
  const p = item.provinceName?.trim()
  const c = item.cityName?.trim()
  if (p && c) return p === c ? p : `${p} / ${c}`
  return p || c || '未填写'
}

function fullRegionText(item: ClubItem): string {
  const parts = [item.provinceName, item.cityName, item.districtName].filter(Boolean)
  return parts.length ? Array.from(new Set(parts)).join(' / ') : '未填写'
}

function formatMoney(val: number | null | undefined): string {
  const n = Number(val ?? 0)
  return '¥' + (Number.isFinite(n) ? n : 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

const cards = computed(() => [
  { label: '俱乐部数', value: summary.value?.totalClubs, unit: '家', tone: 'violet', icon: '◫', foot: '全部已建档俱乐部' },
  { label: '下单俱乐部数', value: summary.value?.orderedClubs, unit: '家', tone: 'green', icon: '↗', foot: '近 12 个月有成交' },
  { label: '未下单俱乐部数', value: summary.value?.unorderedClubs, unit: '家', tone: 'orange', icon: '○', foot: '建议销售跟进' },
])

async function refreshReferences() {
  const [dictMap, regionList, rules] = await Promise.all([
    loadDicts(clubDictCodes),
    regions.value.length ? Promise.resolve(regions.value) : listSystemRegions(),
    getClubLevelRules(),
  ])
  extraTiers.value = rules.map(rule => rule.levelCode).filter(code => !['A', 'B', 'C'].includes(code))
  dicts.value = dictMap
  regions.value = regionList
}

async function load(page = 1, updateFilters = false) {
  const params = { ...(updateFilters ? filters : applied.value) }
  const [rows, totals] = await Promise.all([
    listClubs(params, page, data.value.size),
    clubSummary(),
  ])
  // 状态或归属变更可能使筛选结果的末页消失，只回查一次新的末页。
  const last = Math.max(1, Math.ceil(rows.total / rows.size))
  data.value = page > last ? await listClubs(params, last, rows.size) : rows
  summary.value = totals
  applied.value = params
}

function reset() {
  if (busy.value) return
  Object.assign(filters, emptyFilters)
  void run(() => load(1, true))
}

function openCreate() {
  void run(async () => {
    await refreshReferences()
    current.value = undefined
    currentDetail.value = undefined
    Object.assign(draft, emptyDraft())
    districtName.value = ''
    issues.value = []
    addManager()
    dialogMode.value = 'edit'
  })
}

function openEdit(item: ClubItem) {
  void run(async () => {
    const [, detail] = await Promise.all([refreshReferences(), getClubDetail(item.id)])
    const c = detail.club
    current.value = c
    currentDetail.value = detail
    const license = detail.attachments.find((a) => a.category === 'LICENSE')
    const photos = detail.attachments
      .filter((a) => a.category === 'PHOTO')
      .map((a) => ({ fileName: a.fileName, fileKey: a.fileKey }))
    Object.assign(draft, {
      clubCode: c.clubCode,
      name: c.name,
      status: c.status,
      levelCode: c.levelCode || 'NORMAL',
      provinceCode: c.provinceCode || '',
      cityCode: c.cityCode || '',
      districtCode: c.districtCode || '',
      detailAddress: c.detailAddress || '',
      ownerName: c.ownerName || '',
      ownerPhone: c.ownerPhone || '',
      invoiceTitle: c.invoiceTitle || '',
      taxNo: c.taxNo || '',
      remark: c.remark || '',
      managers: detail.managers.map((m) => ({
        id: m.id,
        memberName: m.memberName,
        memberPhone: m.memberPhone,
      })),
      licenseFileName: license?.fileName || '',
      licenseFileKey: license?.fileKey || '',
      photos,
    })
    if (!draft.managers.length) addManager()
    districtName.value = c.districtName ?? ''
    issues.value = []
    dialogMode.value = 'edit'
  })
}

function openView(item: ClubItem, tab: DetailTab = 'basic') {
  void run(async () => {
    currentDetail.value = await getClubDetail(item.id)
    current.value = currentDetail.value.club
    detailTab.value = tab
    dialogMode.value = tab === 'basic' ? 'view' : 'records'
  })
}

function openDelete(item: ClubItem) {
  current.value = item
  dialogMode.value = 'delete'
}

function imported() {
  closeDialog()
  reset()
}

function levelsSaved() {
  closeDialog()
  void run(refreshReferences)
}

function closeDialog() {
  if (busy.value || licenseUploading.value || photoUploading.value) return
  dialogMode.value = 'closed'
  current.value = undefined
  currentDetail.value = undefined
}

function addManager() {
  draft.managers.push({ memberName: '', memberPhone: '' })
}

async function onUploadLicense(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  licenseUploading.value = true
  try {
    const res = await uploadClubLicense(file)
    draft.licenseFileKey = res.fileKey
    draft.licenseFileName = res.fileName
  } catch (err) {
    error.value = err instanceof Error ? err.message : '营业执照上传失败'
  } finally {
    licenseUploading.value = false
  }
}

async function onUploadPhotos(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (!files.length) return
  if (draft.photos.length + files.length > 5) {
    error.value = '俱乐部门店照片最多上传 5 张'
    return
  }
  photoUploading.value = true
  try {
    for (const file of files) {
      const uploaded = await uploadPublicImage(file)
      draft.photos.push({ fileName: uploaded.fileName, fileKey: uploaded.fileKey })
    }
  } catch (err) {
    error.value = err instanceof Error ? err.message : '门店照片上传失败'
  } finally {
    photoUploading.value = false
  }
}

async function openLicensePreview(fileKey: string) {
  try {
    const url = await signClubLicenseUrl(fileKey)
    window.open(url, '_blank', 'noopener,noreferrer')
  } catch (err) {
    error.value = err instanceof Error ? err.message : '无法查看营业执照'
  }
}

function submitEdit() {
  if (licenseUploading.value || photoUploading.value) return
  draft.districtCode = districtCode.value
  issues.value = clubIssues(draft)
  if (issues.value.length) {
    void nextTick(() => document.querySelector('#club-edit .form-errors')?.scrollIntoView({ block: 'nearest' }))
    return
  }
  const editing = current.value
  void run(async () => {
    await saveClub(draft, editing)
    dialogMode.value = 'closed'
    current.value = undefined
    if (!editing) Object.assign(filters, emptyFilters)
    await load(editing ? data.value.page : 1, !editing)
  }, editing ? '俱乐部档案已更新' : '俱乐部已创建')
}

function confirmDelete() {
  const target = current.value
  if (!target) return
  void run(async () => {
    await deleteClub(target)
    dialogMode.value = 'closed'
    current.value = undefined
    data.value.items = data.value.items.filter(row => row.id !== target.id)
    data.value.total = Math.max(0, data.value.total - 1)
    summary.value = undefined
    await load(Math.min(data.value.page, Math.max(1, Math.ceil(data.value.total / data.value.size))))
  }, '俱乐部已删除')
}

onMounted(() =>
  run(async () => {
    await Promise.all([refreshReferences(), load()])
  }),
)
</script>

<template>
  <PageTitle class="clubs-heading"
    eyebrow="MODULE 03 · CLUB MANAGEMENT"
    description="俱乐部档案、等级权益与订单账款统一管理；等级由累计采购金额自动升级，规则可配置。"
  />
  <StatStrip class="cols-3" :cards="cards" :on-select="reset" />

  <section v-if="canImport || can('clubs.create') || can('clubs.levelConfig')" class="panel clubs-panel">
    <div class="toolbar" style="border-bottom: 0; border-radius: 15px">
      <span class="toolbar-title operations-title">OPERATIONS · 操作区</span>
      <span class="spacer"></span>
      <button v-if="canImport" class="btn" :disabled="busy" @click="run(workbook.template)"><span>⇩</span>导出俱乐部模板</button>
      <button v-if="canImport" class="btn" :disabled="busy" @click="dialogMode = 'import'"><span>⇧</span>批量导入俱乐部</button>
      <button v-if="can('clubs.levelConfig')" class="btn btn-soft" :disabled="busy" @click="dialogMode = 'levelConfig'">
        <span>★</span>等级配置
      </button>
      <button v-if="can('clubs.create')" class="btn btn-primary" :disabled="busy" @click="openCreate">
        <span>＋</span>新增俱乐部
      </button>
    </div>
  </section>

  <form class="panel filter-panel" @submit.prevent="run(() => load(1, true))">
    <div class="filter-row">
      <label class="field">
        <span>俱乐部名称 / 负责人</span>
        <input v-model.trim="filters.keyword" placeholder="请输入名称或负责人" maxlength="80" />
      </label>
      <label class="field">
        <span>俱乐部等级</span>
        <select v-model="filters.levelCode">
          <option value="">全部等级</option>
          <option v-for="code in filterTiers" :key="code" :value="code">{{ code === 'NORMAL' ? '0' : code }}</option>
        </select>
      </label>
      <label class="field">
        <span>下单情况</span>
        <select v-model="filters.ordered">
          <option value="">全部</option>
          <option value="true">已下单</option>
          <option value="false">未下单</option>
        </select>
      </label>
      <label class="field">
        <span>所在城市</span>
        <select v-model="filters.cityCode">
          <option value="">全部城市</option>
          <optgroup v-for="{ province, cities } in cityGroups" :key="province.code" :label="province.name">
            <option v-for="city in cities" :key="city.code" :value="city.code">{{ city.name }}</option>
          </optgroup>
        </select>
      </label>
      <div class="filter-actions">
        <button class="btn btn-primary" :disabled="busy">查询</button>
        <button class="btn" type="button" :disabled="busy" @click="reset">重置</button>
      </div>
    </div>
  </form>


  <section class="panel clubs-panel" :aria-busy="busy">
    <div class="panel-heading">
      <div><span class="eyebrow">DATA LIST</span><h2>俱乐部列表清单</h2></div>
      <div class="right">
        <span class="count-badge">共 {{ data.total }} 条</span>
        <button v-if="canExport" class="btn btn-sm" :disabled="busy" @click="run(() => workbook.export({ ...applied }))">导出列表</button>
      </div>
    </div>
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th style="width: 56px">序号</th>
            <th>俱乐部名称</th>
            <th style="width: 170px">省市</th>
            <th>负责人</th>
            <th>负责人电话</th>
            <th>等级</th>
            <th>已购商品总数</th>
            <th>已购金额</th>
            <th>已购订单数</th>
            <th>账期订单数</th>
            <th>账期未付金额</th>
            <th>售后数量</th>
            <th>申请开票数量</th>
            <th class="op-cell" style="width: 130px">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!data.items.length">
            <td colspan="14"><div class="empty-state"><span class="empty-icon">▤</span>暂无符合条件的数据，请调整筛选条件</div></td>
          </tr>
          <tr v-for="(item, idx) in data.items" :key="item.id">
            <td><span class="idx">{{ (data.page - 1) * data.size + idx + 1 }}</span></td>
            <td>
              <b>{{ item.name }}</b>
              <span class="cell-sub">{{ item.clubCode }}</span>
            </td>
            <td>{{ provinceCityText(item) }}</td>
            <td>{{ item.ownerName || '—' }}</td>
            <td>{{ item.ownerPhone || '—' }}</td>
            <td>
              <span class="chip" :class="levelChipClass(item.levelCode)">{{ levelText(item.levelCode) }}</span>
            </td>
            <td>{{ item.goodsCount }} 件</td>
            <td class="money">{{ formatMoney(item.paidAmount) }}</td>
            <td>
              {{ item.paidOrderCount }} 单
              <button type="button" class="link-btn" :disabled="busy" @click="openView(item, 'paid')">查看</button>
            </td>
            <td>
              {{ item.accountOrderCount }} 单
              <button type="button" class="link-btn" :disabled="busy" @click="openView(item, 'account')">查看</button>
            </td>
            <td class="money">{{ formatMoney(item.accountUnpaidAmount) }}</td>
            <td>
              {{ item.afterSaleCount }} 单
              <button type="button" class="link-btn" :disabled="busy" @click="openView(item, 'after')">查看</button>
            </td>
            <td>
              {{ item.invoiceCount }} 单
              <button type="button" class="link-btn" :disabled="busy" @click="openView(item, 'invoice')">查看</button>
            </td>
            <td class="op-cell">
              <div class="op-group">
                <button class="op-btn" :disabled="busy" @click="openView(item, 'basic')">查看</button>
                <button v-if="can('clubs.edit')" class="op-btn" :disabled="busy" @click="openEdit(item)">编辑</button>
                <button v-if="can('clubs.delete')" class="op-btn danger" :disabled="busy" @click="openDelete(item)">
                  删除
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <Pager numbered :busy="busy" :page="data.page" :size="data.size" :total="data.total" @change="(p) => run(() => load(p))" />
  </section>

  <EditorDialog v-if="dialogMode === 'delete' && current && can('clubs.delete')"
    size="sm" title="删除确认" eyebrow="DELETE CONFIRMATION" @close="closeDialog">
    <div class="confirm-box">
      <div class="confirm-icon" aria-hidden="true">!</div>
      <h4>删除确认</h4>
      <p>确定删除「{{ current.name }}」吗？删除后该记录将从列表移除，操作不可恢复。</p>
    </div>
    <template #footer>
      <button type="button" class="btn" :disabled="busy" @click="closeDialog">取消</button>
      <button type="button" class="btn btn-danger" :disabled="busy" @click="confirmDelete">确认删除</button>
    </template>
  </EditorDialog>

  <EditorDialog v-if="dialogMode === 'edit'" size="lg"
    :eyebrow="current ? 'EDIT RECORD' : 'CREATE RECORD'"
    :title="current ? '编辑 · 俱乐部列表' : '新增 · 俱乐部列表'"
    :description="current ? '修改后点击「保存修改」，列表即时更新。' : '带 * 为必填项；标注「自动生成」的字段由后台写入，无需录入。'"
    @close="closeDialog">
    <form id="club-edit" novalidate @submit.prevent="submitEdit">
      <div v-if="issues.length" class="form-errors has-error" role="alert">
        <div class="form-errors-head">还有 {{ issues.length }} 项需要完善</div>
        <ul><li v-for="issue in issues" :key="issue.id">
          <button type="button" class="link-btn" @click="focusIssue(issue.id)">{{ issue.message }} →</button>
        </li></ul>
      </div>
      <section class="form-section">
        <div class="form-section-head"><span class="sec-no">1</span><h4>基础信息</h4></div>
        <div class="form-grid">
          <div class="form-item">
            <label for="club-name">俱乐部名称<span class="req">*</span></label>
            <input id="club-name" v-model.trim="draft.name" aria-required="true" maxlength="128" />
          </div>
          <div class="form-item">
            <label for="club-coord">唯一坐标 ID<span class="auto-tag">自动生成</span></label>
            <output id="club-coord" for="club-province club-city club-district club-address">{{ coordinate || '—' }}</output>
            <span class="hint">{{ coordinateHint || '输入地址后自动获取经纬度' }}</span>
          </div>
          <div class="form-item">
            <label for="club-owner">俱乐部负责人<span class="req">*</span></label>
            <input id="club-owner" v-model.trim="draft.ownerName" aria-required="true" maxlength="80" />
          </div>
          <div class="form-item">
            <label for="club-phone">负责人电话<span class="req">*</span></label>
            <input id="club-phone" v-model.trim="draft.ownerPhone" aria-required="true" maxlength="11" type="tel" />
          </div>
          <div class="form-item">
            <label for="club-province">省 / 市 / 区<span class="req">*</span></label>
            <div class="region">
              <select id="club-province" v-model="draft.provinceCode" aria-required="true" @change="onProvinceChange">
                <option value="">省</option>
                <option v-for="r in provinces" :key="r.code" :value="r.code">{{ r.name }}</option>
              </select>
              <select id="club-city" v-model="draft.cityCode" aria-required="true" aria-label="市" @change="onCityChange">
                <option value="">市</option>
                <option v-for="r in draftCities" :key="r.code" :value="r.code">{{ r.name }}</option>
              </select>
              <input id="club-district" v-model.trim="districtName" list="club-districts" aria-required="true" placeholder="区 / 县" aria-label="区县" />
              <datalist id="club-districts"><option v-for="r in draftDistricts" :key="r.code" :value="r.name" /></datalist>
            </div>
          </div>
          <div class="form-item">
            <label for="club-address">俱乐部详细地址<span class="req">*</span></label>
            <input id="club-address" v-model.trim="draft.detailAddress" aria-required="true" maxlength="255" />
          </div>
          <div class="form-item">
            <label>店长 / 店长电话<span class="req">*</span></label>
            <div class="mgr-list">
              <div v-for="(m, i) in draft.managers" :key="i" class="mgr-row">
                <input :id="'club-manager-' + i" v-model.trim="m.memberName" maxlength="80" placeholder="店长姓名" />
                <input :id="'club-tel-' + i" v-model.trim="m.memberPhone" type="tel" maxlength="11" placeholder="店长电话" />
                <button type="button" class="op-btn danger mgr-del" @click="draft.managers.splice(i, 1)">删除</button>
              </div>
            </div>
            <button id="club-add-manager" type="button" class="btn btn-sm btn-soft mgr-add" @click="addManager">＋ 新增店长</button>
            <span class="hint">可添加多位店长，姓名与电话成对填写</span>
          </div>
          <div class="form-item">
            <label for="club-tier">等级<span class="req">*</span></label>
            <select id="club-tier" v-model="draft.levelCode" aria-required="true">
              <option v-if="!tierOptions.includes(draft.levelCode)" :value="draft.levelCode" disabled>{{ levelText(draft.levelCode) }}</option>
              <option v-for="code in tierOptions" :key="code" :value="code">{{ code === 'NORMAL' ? '0（默认）' : code }}</option>
            </select>
            <span class="hint">默认 0，后续按订单自动升级</span>
          </div>
        </div>
      </section>
      <section class="form-section">
        <div class="form-section-head"><span class="sec-no">2</span><h4>证照与门店照片</h4></div>
        <div class="form-grid cols-1">
          <div class="form-item">
            <label for="club-license">俱乐部营业执照<span class="req">*</span></label>
            <label class="upload-box">
              <input id="club-license" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" :disabled="saving" @change="onUploadLicense" />
              <span class="plus">＋</span><span>{{ licenseUploading ? '上传中…' : '点击上传' }}</span>
            </label>
            <div v-if="draft.licenseFileKey" class="attached">
              <button type="button" class="link-btn" @click="openLicensePreview(draft.licenseFileKey)">{{ draft.licenseFileName }}</button>
              <button type="button" class="op-btn danger" aria-label="移除执照" :disabled="saving" @click="draft.licenseFileKey = draft.licenseFileName = ''">×</button>
            </div>
            <span class="hint">非必上传项</span>
          </div>
          <div class="form-item">
            <label for="club-photos">俱乐部门店照片<span class="req">*</span></label>
            <label v-if="draft.photos.length < 5" class="upload-box">
              <input id="club-photos" type="file" accept="image/jpeg,image/png,image/webp" multiple :disabled="saving" @change="onUploadPhotos" />
              <span class="plus">＋</span><span>{{ photoUploading ? '上传中…' : '点击上传（最多 5 张）' }}</span>
            </label>
            <div v-if="draft.photos.length" class="attached">
              <div v-for="(photo, i) in draft.photos" :key="photo.fileKey">
                <MasterThumb :image-key="photo.fileKey" :alt="photo.fileName" />
                <button type="button" class="op-btn danger" :aria-label="'移除' + photo.fileName" :disabled="saving" @click="draft.photos.splice(i, 1)">×</button>
              </div>
            </div>
            <span class="hint">最多上传 5 张</span>
          </div>
        </div>
      </section>
    </form>
    <template #footer>
      <span class="dialog-footer-hint">{{ current ? '记录 ID：' + current.clubCode : '保存后自动写入列表第一行' }}</span>
      <button type="button" class="btn" :disabled="saving" @click="closeDialog">取消</button>
      <button type="submit" form="club-edit" class="btn btn-primary" :disabled="saving">{{ current ? '保存修改' : '保存' }}</button>
    </template>
  </EditorDialog>

  <EditorDialog v-if="dialogMode === 'view' && current && currentDetail" size="lg"
    eyebrow="RECORD DETAIL · 俱乐部列表" :title="'查看 · ' + current.name" @close="closeDialog">
    <div class="tabs">
      <button v-for="(label, key) in tabs" :key="key" type="button" class="tab"
        :class="{ 'is-active': detailTab === key }" @click="detailTab = key">{{ label }}</button>
    </div>
    <dl v-if="detailTab === 'basic'" class="detail-grid">
      <div><dt>俱乐部 ID</dt><dd>{{ current.clubCode }}</dd></div>
      <div><dt>俱乐部名称</dt><dd>{{ current.name }}</dd></div>
      <div><dt>唯一坐标 ID</dt><dd>{{ coordinateText(current.coordCode) || '—' }}</dd></div>
      <div><dt>负责人</dt><dd>{{ current.ownerName || '—' }}</dd></div>
      <div><dt>负责人电话</dt><dd>{{ current.ownerPhone || '—' }}</dd></div>
      <div><dt>店长</dt><dd>{{ currentDetail.managers.map(m => m.memberName).join('、') || '—' }}</dd></div>
      <div><dt>店长电话</dt><dd>{{ currentDetail.managers.map(m => m.memberPhone).join('、') || '—' }}</dd></div>
      <div><dt>所在区域</dt><dd>{{ fullRegionText(current) }}</dd></div>
      <div><dt>详细地址</dt><dd>{{ current.detailAddress || '—' }}</dd></div>
      <div><dt>营业执照</dt><dd>
        <button v-if="license" type="button" class="link-btn" @click="openLicensePreview(license.fileKey)">{{ license.fileName }}</button>
        <template v-else>未上传（非必填）</template>
      </dd></div>
      <div><dt>门店照片</dt><dd>{{ currentDetail.attachments.filter(a => a.category === 'PHOTO').length }} 张</dd></div>
      <div><dt>等级</dt><dd>{{ levelText(current.levelCode) }}</dd></div>
      <div><dt>已购商品总数</dt><dd>{{ current.goodsCount }} 件</dd></div>
      <div><dt>已购金额</dt><dd>{{ formatMoney(current.paidAmount) }}</dd></div>
      <div><dt>已购订单数</dt><dd>{{ current.paidOrderCount }} 单</dd></div>
      <div><dt>账期订单数</dt><dd>{{ current.accountOrderCount }} 单</dd></div>
      <div><dt>账期未付金额</dt><dd>{{ formatMoney(current.accountUnpaidAmount) }}</dd></div>
      <div><dt>售后数量</dt><dd>{{ current.afterSaleCount }} 单</dd></div>
      <div><dt>申请开票数量</dt><dd>{{ current.invoiceCount }} 单</dd></div>
    </dl>
    <UserRecords v-else :key="detailTab" :tab="detailTab" :detail="currentDetail" embedded />
    <template #footer>
      <span class="dialog-footer-hint">记录 ID：{{ current.clubCode }}</span>
      <button type="button" class="btn" :disabled="busy" @click="closeDialog">关闭</button>
      <button v-if="can('clubs.edit')" type="button" class="btn btn-primary" :disabled="busy" @click="openEdit(current)">编辑该记录</button>
    </template>
  </EditorDialog>

  <UserRecords v-if="dialogMode === 'records' && currentDetail && detailTab !== 'basic'"
    :tab="detailTab" :detail="currentDetail" @close="closeDialog" />
  <ClubImport v-if="dialogMode === 'import' && canImport" @close="closeDialog" @imported="imported" />
  <ClubLevels v-if="dialogMode === 'levelConfig' && can('clubs.levelConfig')" @close="closeDialog" @saved="levelsSaved" />
</template>

<style scoped>
#club-coord {
  display: flex; align-items: center; min-height: 35px; padding: 0 11px; border: 1px solid var(--line);
  border-radius: 9px; background: var(--surface-3); color: var(--text-3); font-size: 12px; overflow-wrap: anywhere;
}
.confirm-box { text-align: center; padding: 12px 8px 4px; }
.confirm-icon {
  width: 52px; height: 52px; margin: 0 auto 14px; border-radius: 50%;
  background: var(--danger-soft); color: var(--danger); display: grid; place-items: center; font-size: 24px;
}
.confirm-box h4 { margin: 0 0 8px; font-size: 15px; }
.confirm-box p { margin: 0; font-size: 12px; color: var(--text-2); line-height: 1.7; overflow-wrap: anywhere; }
/* 在原型的桌面断点下将俱乐部页边距从公共布局的 28px 收到 20px。 */
@media (min-width: 1051px) and (max-width: 1500px) {
  .clubs-heading { margin-top: -4px; }
  .clubs-heading, .stat-grid, .clubs-panel, .filter-panel { margin-inline: -8px; }
}
.stat-card:disabled { opacity: 1; cursor: default; color: ButtonText; }
.table-wrap { scroll-padding-inline-end: 130px; }

.stat-value { overflow-wrap: anywhere; }
.tabs { padding: 0; margin-bottom: 16px; }
.detail-grid {
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1px; background: var(--line);
  border: 1px solid var(--line); border-radius: 12px; overflow: hidden; margin: 0 0 18px;
}
.detail-grid div { background: var(--surface); padding: 12px 14px; }
.detail-grid dt, .hint { font-size: 10.5px; color: var(--text-3); }
.detail-grid dd { font-size: 13px; font-weight: 700; margin: 5px 0 0; word-break: break-all; }
.auto-tag { font-size: 10px; color: var(--brand); background: var(--brand-soft); padding: 1px 6px; border-radius: 5px; margin-left: 5px; }
@media (max-width: 650px) {
  .detail-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .form-grid { grid-template-columns: 1fr; }
}
.form-item { align-content: start; }
.region { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 6px; }
.region > *, .mgr-row input { min-width: 0; }
.attached { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.form-errors[hidden] { display: none; }
.form-errors.has-error { padding: 11px 14px; margin-bottom: 17px; border: 1px solid var(--danger); border-radius: 10px; background: var(--danger-soft); }
.form-errors-head { font-size: 12px; font-weight: 700; color: var(--danger); }
.form-errors ul { margin: 6px 0 0; padding-left: 18px; }
.form-errors li { font-size: 11.5px; line-height: 1.9; color: var(--text-2); }
.form-errors li button { border: 0; background: none; padding: 0; color: var(--text-2); cursor: pointer; font-size: 11.5px; }
.form-errors li button:hover { color: var(--danger); text-decoration: underline; }
.form-item .upload-box { position: relative; color: var(--text-3); font-weight: 400; }
.upload-box input { position: absolute; inset: 0; height: 100%; opacity: 0; cursor: pointer; }
.mgr-list { display: grid; gap: 8px; grid-column: 1 / -1; }
.mgr-row { display: grid; grid-template-columns: 1fr 1fr 56px; gap: 8px; align-items: center;
  padding: 8px 10px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface-2); }
.mgr-row input { width: 100%; }
.mgr-row .mgr-del { justify-self: end; }
.mgr-add { grid-column: 1 / -1; justify-self: start; }
.upload-box { height: 86px; border: 1px dashed var(--line-strong); border-radius: 10px; background: var(--surface-2); display: grid; place-items: center; color: var(--text-3); font-size: 11.5px; text-align: center; gap: 4px; cursor: pointer; }
.upload-box:hover { border-color: var(--brand); color: var(--brand); }
.upload-box .plus { font-size: 20px; line-height: 1; }
</style>
