<script setup lang="ts">
import { computed, onMounted, reactive, ref, shallowRef } from 'vue'
import {
  clubDictCodes,
  clubSummary,
  deleteClub,
  getClubDetail,
  getClubLevelRules,
  listClubs,
  listSystemRegions,
  saveClub,
  saveClubLevelRules,
  updateClubStatus,
  type ClubDetail,
  type ClubDraft,
  type ClubFilters,
  type ClubItem,
  type ClubLevelRule,
  type ClubStatus,
  type ClubSummary,
  type SystemRegion,
} from '../api/clubs'
import { loadDicts, type DictMap } from '../api/dicts'
import { signClubLicenseUrl, uploadClubLicense, uploadPublicImage } from '../api/media'
import { when, type Page } from '../api/system'
import { can, hasGlobalPermission } from '../router'
import MasterBatch from '../components/MasterBatch.vue'
import { useTask } from '../task'
import PageTitle from '../components/PageTitle.vue'
import StatStrip from '../components/StatStrip.vue'
import Pager from '../components/Pager.vue'
import MemberRecords from '../components/MemberRecords.vue'
import EditorDialog from '../components/EditorDialog.vue'
import MasterThumb from '../components/MasterThumb.vue'

const { run, error, notice, busy } = useTask()

const emptyFilters: ClubFilters = {
  keyword: '',
  levelCode: '',
  ordered: '',
  cityCode: '',
  status: '',
}
const filters = reactive<ClubFilters>({ ...emptyFilters })
const applied = ref<ClubFilters>({ ...emptyFilters })
const data = ref<Page<ClubItem>>({ items: [], page: 1, size: 20, total: 0 })
const summary = ref<ClubSummary>()
const dicts = ref<DictMap>({})
const regions = shallowRef<SystemRegion[]>([])

type DetailTab = 'basic' | 'paid' | 'account' | 'after' | 'invoice'
const dialogMode = ref<'closed' | 'view' | 'edit' | 'delete' | 'levelConfig'>('closed')
const detailTab = ref<DetailTab>('basic')
const current = ref<ClubItem>()
const currentDetail = ref<ClubDetail>()
const levelRulesDraft = ref<ClubLevelRule[]>([])
const licenseUploading = ref(false)
const photoUploading = ref(false)

const tierOptions = computed(() => dicts.value.club_tier ?? [])
const tierLabelMap = computed(() => {
  const map = new Map<string, string>()
  for (const d of tierOptions.value) map.set(d.code, d.label)
  return map
})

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
    coordCode: '',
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

function onProvinceChange() {
  draft.cityCode = ''
  draft.districtCode = ''
}

function onCityChange() {
  draft.districtCode = ''
}

function levelChipClass(code: string) {
  if (code === 'A') return 'chip-brand'
  if (code === 'B') return 'chip-info'
  if (code === 'C') return 'chip-cyan'
  return 'chip-muted'
}

function levelText(code: string) {
  return tierLabelMap.value.get(code) || `${code} 级`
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
  { label: '下单俱乐部数', value: summary.value?.orderedClubs, unit: '家', tone: 'green', icon: '↗', foot: '近 12 个月有已结清订单' },
  { label: '未下单俱乐部数', value: summary.value?.unorderedClubs, unit: '家', tone: 'orange', icon: '○', foot: '近 12 个月无已结清订单' },
])

async function refreshReferences() {
  const [dictMap, regionList] = await Promise.all([
    loadDicts(clubDictCodes),
    regions.value.length ? Promise.resolve(regions.value) : listSystemRegions(),
  ])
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
  Object.assign(filters, emptyFilters)
  void run(() => load(1, true))
}

function openCreate() {
  void run(async () => {
    await refreshReferences()
    current.value = undefined
    currentDetail.value = undefined
    Object.assign(draft, emptyDraft())
    addManager()
    error.value = ''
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
      coordCode: c.coordCode || '',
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
        memberName: m.memberName,
        memberPhone: m.memberPhone,
      })),
      licenseFileName: license?.fileName || '',
      licenseFileKey: license?.fileKey || '',
      photos,
    })
    error.value = ''
    dialogMode.value = 'edit'
  })
}

function openView(item: ClubItem, tab: DetailTab = 'basic') {
  void run(async () => {
    currentDetail.value = await getClubDetail(item.id)
    current.value = currentDetail.value.club
    detailTab.value = tab
    dialogMode.value = 'view'
  })
}

function openDelete(item: ClubItem) {
  current.value = item
  error.value = ''
  dialogMode.value = 'delete'
}

function openLevelConfig() {
  void run(async () => {
    const existing = await getClubLevelRules()
    const byCode = new Map(existing.map((r) => [r.levelCode, r]))
    levelRulesDraft.value = (['C', 'B', 'A'] as const).map((code) => {
      const hit = byCode.get(code)
      return {
        levelCode: code,
        levelName: hit?.levelName || `${code} 级俱乐部`,
        minCompletedAmount: Number(hit?.minCompletedAmount ?? (code === 'C' ? 10000 : code === 'B' ? 50000 : 150000)),
        discountRate: Number(hit?.discountRate ?? (code === 'C' ? 0.95 : code === 'B' ? 0.9 : 0.85)),
      }
    })
    error.value = ''
    dialogMode.value = 'levelConfig'
  })
}

function closeDialog() {
  if (busy.value || licenseUploading.value || photoUploading.value) return
  dialogMode.value = 'closed'
  current.value = undefined
  currentDetail.value = undefined
  error.value = ''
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
  error.value = ''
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
  error.value = ''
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
  error.value = ''
  try {
    const url = await signClubLicenseUrl(fileKey)
    window.open(url, '_blank', 'noopener,noreferrer')
  } catch (err) {
    error.value = err instanceof Error ? err.message : '无法查看营业执照'
  }
}

function submitEdit() {
  if (licenseUploading.value || photoUploading.value) return
  const editing = current.value
  void run(async () => {
    await saveClub(draft, editing)
    dialogMode.value = 'closed'
    current.value = undefined
    await load(editing ? data.value.page : 1, !editing)
  }, editing ? '俱乐部档案已更新' : '俱乐部已创建')
}

function submitLevelRules() {
  void run(async () => {
    await saveClubLevelRules(levelRulesDraft.value)
    dialogMode.value = 'closed'
  }, '俱乐部等级规则已保存并生效')
}

function toggleStatus(item: ClubItem) {
  const next: ClubStatus = item.status === 'ENABLED' ? 'DISABLED' : 'ENABLED'
  void run(async () => {
    await updateClubStatus(item, next)
    await load(data.value.page)
  }, next === 'ENABLED' ? '俱乐部已启用' : '俱乐部已停用')
}

function confirmDelete() {
  const target = current.value
  if (!target) return
  void run(async () => {
    await deleteClub(target)
    dialogMode.value = 'closed'
    current.value = undefined
    const targetPage = data.value.items.length === 1 ? Math.max(1, data.value.page - 1) : data.value.page
    await load(targetPage)
  }, '俱乐部已删除')
}

onMounted(() =>
  run(async () => {
    await Promise.all([refreshReferences(), load()])
  }),
)
</script>

<template>
  <PageTitle
    eyebrow="MODULE 03 · CLUB MANAGEMENT"
    description="俱乐部档案、负责人与店长采购授权、等级权益与订单账款统一管理；可配置各等级的门槛与折扣。"
  />
  <StatStrip class="cols-3" :cards="cards" />

  <section v-if="can('clubs.create') || can('clubs.levelConfig') || hasGlobalPermission('clubs.export')" class="panel supply-operations">
    <div class="supply-actions">
      <MasterBatch
        module="clubs" title="俱乐部" state="启用" :filters="{ ...applied }" :disabled="busy"
        template-label="导出俱乐部模板" import-label="批量导入俱乐部" export-label="导出列表"
        hint="每行一个新编码，最多填一位店长。请核对采购身份和手机号，已有编码不会被覆盖。"
        @imported="run(() => load(1))"
      />
      <button v-if="can('clubs.levelConfig')" class="btn btn-soft" :disabled="busy" @click="openLevelConfig">
        ★ 等级配置
      </button>
      <button v-if="can('clubs.create')" class="btn btn-primary" :disabled="busy" @click="openCreate">
        ＋ 新增俱乐部
      </button>
    </div>
  </section>

  <form class="panel filter-panel" @submit.prevent="run(() => load(1, true))">
    <div class="filter-row">
      <label class="field">
        <span>俱乐部 / 负责人 / 店长</span>
        <input v-model.trim="filters.keyword" placeholder="输入名称、编号、姓名或手机号" maxlength="80" />
      </label>
      <label class="field">
        <span>俱乐部等级</span>
        <select v-model="filters.levelCode">
          <option value="">全部等级</option>
          <option v-for="t in tierOptions" :key="t.code" :value="t.code">{{ t.label }}</option>
        </select>
      </label>
      <label class="field">
        <span>成交情况</span>
        <select v-model="filters.ordered">
          <option value="">全部</option>
          <option value="true">近 12 个月有成交</option>
          <option value="false">近 12 个月无成交</option>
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
      <label class="field">
        <span>俱乐部状态</span>
        <select v-model="filters.status">
          <option value="">全部状态</option>
          <option value="ENABLED">启用</option>
          <option value="DISABLED">停用</option>
        </select>
      </label>
      <div class="filter-actions">
        <button class="btn btn-primary" :disabled="busy">查询</button>
        <button class="btn" type="button" :disabled="busy" @click="reset">重置</button>
      </div>
    </div>
  </form>

  <p v-if="error && dialogMode === 'closed'" class="error" role="alert">{{ error }}</p>
  <p v-if="notice" class="notice" role="status">{{ notice }}</p>

  <section class="panel" :aria-busy="busy">
    <div class="panel-heading supply-heading">
      <h2>俱乐部档案清单</h2>
      <div class="right">
        <span class="count-badge">共 {{ data.total }} 家</span>
      </div>
    </div>

    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>序号</th>
            <th>俱乐部名称</th>
            <th>省市</th>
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
            <th class="op-cell">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!data.items.length">
            <td colspan="14" class="empty-state">
              <span class="empty-icon">◫</span>
              暂无符合条件的俱乐部档案
            </td>
          </tr>
          <tr v-for="(item, idx) in data.items" :key="item.id">
            <td class="idx">{{ (data.page - 1) * data.size + idx + 1 }}</td>
            <td>
              <strong class="strong">{{ item.name }}</strong>
              <span class="cell-sub">{{ item.clubCode }}{{ item.status === 'DISABLED' ? ' · 已停用' : '' }}</span>
            </td>
            <td>{{ provinceCityText(item) }}</td>
            <td>{{ item.ownerName || '—' }}</td>
            <td class="muted">{{ item.ownerPhone || '—' }}</td>
            <td>
              <span class="chip" :class="levelChipClass(item.levelCode)">{{ levelText(item.levelCode) }}</span>
            </td>
            <td><strong>{{ item.goodsCount }}</strong> 件</td>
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
                <button v-if="can('clubs.status')" class="op-btn" :disabled="busy" @click="toggleStatus(item)">
                  {{ item.status === 'ENABLED' ? '停用' : '启用' }}
                </button>
                <button v-if="can('clubs.delete')" class="op-btn danger" :disabled="busy" @click="openDelete(item)">
                  删除
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <Pager :page="data.page" :size="data.size" :total="data.total" @change="(p) => run(() => load(p))" />
  </section>

  <EditorDialog
    v-if="dialogMode === 'edit'"
    size="xl"
    eyebrow="MODULE 03 · CLUB FORM"
    :title="current ? '编辑俱乐部档案' : '新增俱乐部'"
    description="标星项必填。负责人和店长手机号用于核验采购身份，请核对后再保存。"
    @close="closeDialog"
  >
    <form id="club-edit-form" @submit.prevent="submitEdit">
      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">1</span>
          <h4>基础信息</h4>
          <small>名称、区域、负责人与等级配置</small>
        </div>
        <div class="form-grid">
          <div class="form-item">
            <label>俱乐部名称<span class="req">*</span></label>
            <input v-model.trim="draft.name" required maxlength="128" placeholder="请输入俱乐部全称" />
          </div>
          <div class="form-item">
            <label>唯一坐标 ID</label>
            <input v-model.trim="draft.coordCode" maxlength="64" placeholder="经纬度坐标或定位编码（可选）" />
          </div>
          <div class="form-item">
            <label>俱乐部负责人<span class="req">*</span></label>
            <input v-model.trim="draft.ownerName" required maxlength="80" placeholder="负责人姓名" />
          </div>
          <div class="form-item">
            <label>负责人电话<span class="req">*</span></label>
            <input v-model.trim="draft.ownerPhone" required pattern="1[3-9][0-9]{9}" maxlength="11" placeholder="用于小程序绑定负责人身份" />
          </div>
        </div>
        <div class="form-grid cols-3" style="margin-top: 13px">
          <div class="form-item">
            <label>所在省份<span class="req">*</span></label>
            <select v-model="draft.provinceCode" required @change="onProvinceChange">
              <option value="">请选择省 / 直辖市</option>
              <option v-for="p in provinces" :key="p.code" :value="p.code">{{ p.name }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>所在城市<span class="req">*</span></label>
            <select v-model="draft.cityCode" required :disabled="!draft.provinceCode" @change="onCityChange">
              <option value="">请选择城市</option>
              <option v-for="c in draftCities" :key="c.code" :value="c.code">{{ c.name }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>所在区 / 县<span class="req">*</span></label>
            <select v-model="draft.districtCode" required :disabled="!draft.cityCode">
              <option value="">请选择区县</option>
              <option v-for="d in draftDistricts" :key="d.code" :value="d.code">{{ d.name }}</option>
            </select>
          </div>
        </div>
        <div class="form-grid" style="margin-top: 13px">
          <div class="form-item span-2">
            <label>俱乐部详细地址<span class="req">*</span></label>
            <input v-model.trim="draft.detailAddress" required maxlength="255" placeholder="街道、门牌号或商圈楼层" />
          </div>
          <div class="form-item">
            <label>等级（默认 0 级）</label>
            <select v-model="draft.levelCode">
              <option v-for="t in tierOptions" :key="t.code" :value="t.code">{{ t.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>状态</label>
            <select v-model="draft.status" :disabled="!can('clubs.status')">
              <option value="ENABLED">启用</option>
              <option value="DISABLED">停用</option>
            </select>
          </div>
          <div class="form-item">
            <label>默认开票抬头</label>
            <input v-model.trim="draft.invoiceTitle" maxlength="128" placeholder="可选" />
          </div>
          <div class="form-item">
            <label>默认税号</label>
            <input v-model.trim="draft.taxNo" maxlength="64" placeholder="纳税人识别号（可选）" />
          </div>
          <div class="form-item span-2">
            <label>备注</label>
            <textarea v-model.trim="draft.remark" rows="2" maxlength="500" placeholder="客户跟进或特殊说明" />
          </div>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">2</span>
          <h4>店长 / 店长电话（选填）</h4>
          <small>可添加多位店长。姓名和手机号须成对填写，手机号不能与负责人或其他店长重复。</small>
          <button type="button" class="btn btn-soft btn-sm" style="margin-left: auto" @click="addManager">
            ＋ 添加店长
          </button>
        </div>
        <div class="sub-table-wrap">
          <table class="sub-table">
            <thead>
              <tr>
                <th>店长姓名<span v-if="current && draft.managers.length" class="req">*</span></th>
                <th>店长电话<span v-if="current && draft.managers.length" class="req">*</span></th>
                <th style="width: 72px">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!draft.managers.length">
                <td colspan="3" class="sub-empty">暂无店长记录，点击右上角「＋ 添加店长」录入</td>
              </tr>
              <tr v-for="(m, i) in draft.managers" :key="i">
                <td><input v-model.trim="m.memberName" :required="!!current || !!m.memberPhone" placeholder="店长姓名" maxlength="80" /></td>
                <td><input v-model.trim="m.memberPhone" :required="!!current || !!m.memberName" pattern="1[3-9][0-9]{9}" placeholder="店长手机号" maxlength="11" /></td>
                <td><button type="button" class="op-btn danger" @click="draft.managers.splice(i, 1)">移除</button></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">3</span>
          <h4>证照与门店照片</h4>
          <small>两项均选填。营业执照仅限授权查看，门店照片可公开访问，最多上传 5 张。</small>
        </div>
        <div class="form-grid">
          <div class="form-item">
            <label>俱乐部营业执照</label>
            <div class="op-group" style="min-height: 35px">
              <label class="btn btn-soft btn-sm" style="cursor: pointer">
                {{ licenseUploading ? '上传中…' : (draft.licenseFileKey ? '更换营业执照' : '⇧ 上传营业执照') }}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  hidden
                  :disabled="licenseUploading || busy"
                  @change="onUploadLicense"
                />
              </label>
              <button
                v-if="draft.licenseFileKey && draft.licenseFileKey.startsWith('file:')"
                type="button"
                class="link-btn"
                @click="openLicensePreview(draft.licenseFileKey)"
              >
                {{ draft.licenseFileName || '查看已上传执照' }}
              </button>
              <button
                v-if="draft.licenseFileKey"
                type="button"
                class="op-btn danger"
                @click="draft.licenseFileKey = ''; draft.licenseFileName = ''"
              >
                移除
              </button>
            </div>
          </div>
          <div class="form-item">
            <label>俱乐部门店照片（{{ draft.photos.length }} / 5）</label>
            <div class="op-group" style="flex-wrap: wrap">
              <label v-if="draft.photos.length < 5" class="btn btn-soft btn-sm" style="cursor: pointer">
                {{ photoUploading ? '上传中…' : '⇧ 上传门店照片' }}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  hidden
                  :disabled="photoUploading || busy"
                  @change="onUploadPhotos"
                />
              </label>
              <div v-for="(p, i) in draft.photos" :key="p.fileKey + i" class="photo-chip">
                <MasterThumb :image-key="p.fileKey" :alt="p.fileName" fallback="◫" />
                <button type="button" class="op-btn danger" @click="draft.photos.splice(i, 1)">×</button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">4</span>
          <h4>系统自动生成字段（页面不录入）</h4>
        </div>
        <div class="auto-grid">
          <div class="auto-item"><span>俱乐部编码</span><strong>{{ current?.clubCode || '后台自动生成' }}</strong></div>
          <div class="auto-item"><span>创建时间</span><strong>{{ current ? when(current.createdAt) : '系统自动写入' }}</strong></div>
          <div class="auto-item"><span>更新时间</span><strong>{{ current ? when(current.updatedAt) : '系统自动写入' }}</strong></div>
        </div>
      </section>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
    </form>

    <template #footer>
      <span class="dialog-footer-hint">{{ current ? `版本号 v${current.version}` : '保存后可在「用户列表」中选择归属该俱乐部' }}</span>
      <button type="button" class="btn" :disabled="busy" @click="closeDialog">取消</button>
      <button type="submit" form="club-edit-form" class="btn btn-primary" :disabled="busy || licenseUploading || photoUploading">
        {{ busy ? '保存中…' : '保存' }}
      </button>
    </template>
  </EditorDialog>

  <EditorDialog
    v-if="dialogMode === 'view' && Boolean(currentDetail)"
    size="xl"
    eyebrow="MODULE 03 · CLUB DETAIL"
    :title="currentDetail ? `${currentDetail.club.name} · 俱乐部全景档案` : '俱乐部详情'"
    @close="closeDialog"
  >
    <template v-if="currentDetail">
      <div class="tabs" style="padding: 0; margin-bottom: 16px">
        <button type="button" class="tab" :class="{ 'is-active': detailTab === 'basic' }" @click="detailTab = 'basic'">基础信息</button>
        <button type="button" class="tab" :class="{ 'is-active': detailTab === 'paid' }" @click="detailTab = 'paid'">
          已购订单记录 <span class="tab-count">{{ currentDetail.club.paidOrderCount }}</span>
        </button>
        <button type="button" class="tab" :class="{ 'is-active': detailTab === 'account' }" @click="detailTab = 'account'">
          账期订单记录 <span class="tab-count">{{ currentDetail.club.accountOrderCount }}</span>
        </button>
        <button type="button" class="tab" :class="{ 'is-active': detailTab === 'after' }" @click="detailTab = 'after'">
          售后商品记录 <span class="tab-count">{{ currentDetail.club.afterSaleCount }}</span>
        </button>
        <button type="button" class="tab" :class="{ 'is-active': detailTab === 'invoice' }" @click="detailTab = 'invoice'">
          开票记录 <span class="tab-count">{{ currentDetail.club.invoiceCount }}</span>
        </button>
      </div>

      <template v-if="detailTab === 'basic'">
        <dl class="detail-kv cols-3">
          <div><dt>俱乐部 ID</dt><dd>{{ currentDetail.club.id }}</dd></div>
          <div><dt>俱乐部编码</dt><dd>{{ currentDetail.club.clubCode }}</dd></div>
          <div><dt>唯一坐标 ID</dt><dd>{{ currentDetail.club.coordCode || '—' }}</dd></div>
          <div><dt>俱乐部名称</dt><dd>{{ currentDetail.club.name }}</dd></div>
          <div><dt>负责人 / 电话</dt><dd>{{ [currentDetail.club.ownerName, currentDetail.club.ownerPhone].filter(Boolean).join(' / ') || '—' }}</dd></div>
          <div><dt>等级</dt><dd><span class="chip" :class="levelChipClass(currentDetail.club.levelCode)">{{ levelText(currentDetail.club.levelCode) }}</span></dd></div>
          <div><dt>所在区域</dt><dd>{{ fullRegionText(currentDetail.club) }}</dd></div>
          <div class="full"><dt>详细地址</dt><dd>{{ currentDetail.club.detailAddress || '—' }}</dd></div>
          <div><dt>店长列表</dt><dd>{{ currentDetail.managers.length ? currentDetail.managers.map((m) => `${m.memberName}（${m.memberPhone}）`).join('、') : '—' }}</dd></div>
          <div><dt>默认开票抬头 / 税号</dt><dd>{{ [currentDetail.club.invoiceTitle, currentDetail.club.taxNo].filter(Boolean).join(' · ') || '—' }}</dd></div>
          <div>
            <dt>营业执照</dt>
            <dd>
              <button
                v-if="currentDetail.attachments.find((a) => a.category === 'LICENSE')?.fileKey?.startsWith('file:')"
                type="button"
                class="link-btn"
                @click="openLicensePreview(currentDetail.attachments.find((a) => a.category === 'LICENSE')!.fileKey)"
              >
                查看营业执照 →
              </button>
              <span v-else class="muted">未上传（非必填）</span>
            </dd>
          </div>
          <div><dt>已购商品 / 金额</dt><dd>{{ currentDetail.club.goodsCount }} 件 · {{ formatMoney(currentDetail.club.paidAmount) }}</dd></div>
          <div><dt>已购 / 账期订单</dt><dd>{{ currentDetail.club.paidOrderCount }} 单 / {{ currentDetail.club.accountOrderCount }} 单</dd></div>
          <div><dt>账期未付金额</dt><dd class="money">{{ formatMoney(currentDetail.club.accountUnpaidAmount) }}</dd></div>
          <div><dt>售后 / 开票</dt><dd>{{ currentDetail.club.afterSaleCount }} 单 / {{ currentDetail.club.invoiceCount }} 单</dd></div>
          <div class="full"><dt>备注</dt><dd>{{ currentDetail.club.remark || '—' }}</dd></div>
        </dl>

        <div v-if="currentDetail.attachments.some((a) => a.category === 'PHOTO')" class="form-section" style="margin-top: 16px">
          <div class="form-section-head"><span class="sec-no">2</span><h4>门店照片</h4></div>
          <div class="op-group" style="flex-wrap: wrap; gap: 10px">
            <MasterThumb
              v-for="p in currentDetail.attachments.filter((a) => a.category === 'PHOTO')"
              :key="p.id"
              :image-key="p.fileKey"
              :alt="p.fileName"
              fallback="◫"
              large
            />
          </div>
        </div>
      </template>

      <MemberRecords v-else :key="detailTab" :tab="detailTab" :detail="currentDetail" />
      <p v-if="error" class="error" role="alert">{{ error }}</p>
    </template>
    <template #footer>
      <button type="button" class="btn btn-primary" @click="closeDialog">关闭</button>
    </template>
  </EditorDialog>

  <EditorDialog
    v-if="dialogMode === 'levelConfig'"
    size="lg"
    eyebrow="MODULE 03 · CLUB LEVEL RULES"
    title="俱乐部等级升级规则配置"
    description="设置 C / B / A 级对应的采购金额门槛和折扣率，0.90 代表 9 折。"
    @close="closeDialog"
  >
    <form id="club-level-form" @submit.prevent="submitLevelRules">
      <div class="sub-table-wrap">
        <table class="sub-table">
          <thead>
            <tr>
              <th style="width: 90px">等级编码</th>
              <th>等级名称</th>
              <th>升级门槛金额（元）</th>
              <th>对应折扣率（0.10 ~ 1.00）</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in levelRulesDraft" :key="r.levelCode">
              <td><span class="chip" :class="levelChipClass(r.levelCode)">{{ r.levelCode }} 级</span></td>
              <td><input v-model.trim="r.levelName" required maxlength="64" /></td>
              <td><input v-model.number="r.minCompletedAmount" type="number" step="0.01" min="0" required /></td>
              <td><input v-model.number="r.discountRate" type="number" step="0.01" min="0.1" max="1" required /></td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="error" class="error" role="alert" style="margin-top: 12px">{{ error }}</p>
    </form>
    <template #footer>
      <span class="dialog-footer-hint">保存后将生成新版本规则并即时生效</span>
      <button type="button" class="btn" :disabled="busy" @click="closeDialog">取消</button>
      <button type="submit" form="club-level-form" class="btn btn-primary" :disabled="busy">
        {{ busy ? '保存中…' : '保存规则' }}
      </button>
    </template>
  </EditorDialog>

  <EditorDialog
    v-if="dialogMode === 'delete' && Boolean(current)"
    size="sm"
    title="确认删除俱乐部"
    @close="closeDialog"
  >
    <p v-if="current">
      确认逻辑删除俱乐部「<strong>{{ current.name }}</strong>」（<code>{{ current.clubCode }}</code>）吗？若存在历史订单将被系统拦截。
    </p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <template #footer>
      <button type="button" class="btn" :disabled="busy" @click="closeDialog">取消</button>
      <button type="button" class="btn btn-danger" :disabled="busy" @click="confirmDelete">确认删除</button>
    </template>
  </EditorDialog>
</template>

<style scoped>
@media (max-width: 580px) {
  .stat-grid.cols-3 { grid-template-columns: 1fr; }
}
.photo-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface-2);
}
</style>
