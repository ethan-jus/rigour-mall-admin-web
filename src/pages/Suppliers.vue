<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref } from 'vue'
import { categoryOptions, type CategoryOption } from '../api/categories'
import { choices, dictLabel, loadDicts, type DictMap } from '../api/dicts'
import { newRequestKey } from '../api/http'
import FileUpload from '../components/FileUpload.vue'
import { signSupplierCertUrl } from '../api/media'
import {
  simpleProductOptions,
  type SimpleProductOption,
} from '../api/products'
import {
  deleteSupplier,
  getSupplierDetail,
  listSuppliers,
  saveSupplier,
  supplierDictCodes,
  supplierSummary,
  updateSupplierStatus,
  type CooperationStatus,
  type SupplierDetail,
  type SupplierDraft,
  type SupplierFilters,
  type SupplierItem,
  type SupplierSummary,
} from '../api/suppliers'
import { when, type Page } from '../api/system'
import { can, hasGlobalPermission } from '../router'
import { useTask } from '../task'
import PageTitle from '../components/PageTitle.vue'
import { masterWorkbook } from '../api/workbook'
import SupplierImport from '../views/SupplierImport.vue'
import SupplierRecord from '../views/SupplierDetail.vue'
import { headers, certificateType, systemFields, newOffer, matchProduct, offerNote, statusLabels, supplierIssues } from '../views/supplierForm'
import StatStrip from '../components/StatStrip.vue'
import Pager from '../components/Pager.vue'
import EditorDialog from '../components/EditorDialog.vue'

const { run, error, busy } = useTask()

const emptyFilters: SupplierFilters = {
  keyword: '',
  supplierType: '',
  cooperationStatus: '',
  supplierLevel: '',
  mainCategoryCode: '',
}
const filters = reactive<SupplierFilters>({ ...emptyFilters })
const applied = ref<SupplierFilters>({ ...emptyFilters })
const data = ref<Page<SupplierItem>>({ items: [], page: 1, size: 10, total: 0 })
const summary = ref<SupplierSummary>()
const categories = ref<CategoryOption[]>([])
const productChoices = ref<SimpleProductOption[]>([])
const dicts = ref<DictMap>({})

const canImport = computed(() => hasGlobalPermission('suppliers') && hasGlobalPermission('suppliers.create') && hasGlobalPermission('suppliers.import'))
const canExport = computed(() => hasGlobalPermission('suppliers') && hasGlobalPermission('suppliers.export'))
const workbook = masterWorkbook('suppliers', '供应商列表')
const issues = ref<ReturnType<typeof supplierIssues>>([])
const leadTime = ref('')
function focusIssue(id: string) {
  document.getElementById('supplier-' + id)?.focus()
}
const dialogMode = ref<'closed' | 'import' | 'view' | 'edit' | 'delete' | 'offers'>('closed')
const current = ref<SupplierItem>()
const currentDetail = ref<SupplierDetail>()
const certUploading = ref(false)

function label(type: string, code?: string | null) {
  return dictLabel(dicts.value, type, code) || '—'
}

function changeSettlement() {
  const mode = dicts.value.settlement_mode?.find(o => o.code === draft.settlementMode)
  draft.settlementDays = mode?.days ?? 0
}

function selectDefault(rows: { isDefault: boolean }[], index: number) {
  if (rows[index].isDefault) rows.forEach((row, i) => { row.isDefault = i === index })
}

function emptyDraft(): SupplierDraft {
  return {
    supplierCode: '',
    name: '',
    shortName: '',
    supplierType: '',
    supplierLevel: '',
    industry: '',
    mainCategoryCode: '',
    mainCategoryName: '',
    sourceChannel: '',
    cooperationStatus: 'PENDING_REVIEW',
    enabled: false,
    creditCode: '',
    registeredAddress: '',
    detailAddress: '',
    legalPerson: '',
    legalPhone: '',
    settlementMode: '',
    settlementDays: 0,
    invoiceType: '',
    taxRate: '',
    deliveryMode: '',
    leadTimeDays: null,
    ndaSigned: false,
    qaSigned: false,
    remark: '',
    contacts: [],
    bankAccounts: [],
    certificates: [],
    offers: [],
  }
}

const draft = reactive<SupplierDraft>(emptyDraft())

const cards = computed(() => [
  { label: '供应商数量', value: summary.value?.total, unit: '家', tone: 'violet', icon: '◈', foot: '全部建档供应商' },
  { label: '合作中供应商数', value: summary.value?.cooperating, unit: '家', tone: 'green', icon: '↗', foot: '可正常下单采购' },
  { label: '合作停止供应商数', value: summary.value?.stopped, unit: '家', tone: 'red', icon: '○', foot: '禁用后不可新增品类关联' },
])

function statusChipClass(status: CooperationStatus) {
  if (status === 'COOPERATING') return 'chip-success'
  if (status === 'PENDING_REVIEW') return 'chip-warn'
  return 'chip-danger'
}

async function refreshReferences(forEdit = true) {
  const [dictMap, catList, prodList] = await Promise.all([
    loadDicts(supplierDictCodes, true),
    categoryOptions(false),
    forEdit ? simpleProductOptions() : [],
  ])
  dicts.value = dictMap
  categories.value = catList
  productChoices.value = prodList
}

async function load(page = 1, updateFilters = false) {
  const params = { ...(updateFilters ? filters : applied.value) }
  const [rows, totals] = await Promise.all([
    listSuppliers(params, page, data.value.size),
    supplierSummary(),
  ])
  data.value = rows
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
    issues.value = []
    leadTime.value = ''
    const first = (key: string) => choices(dicts.value, key)[0]?.code ?? ''
    Object.assign(draft, emptyDraft(), {
      supplierType: first('supplier_type'), industry: first('supplier_industry'),
      mainCategoryCode: categories.value[0]?.code ?? '', sourceChannel: first('supplier_source'),
      supplierLevel: first('supplier_level'), settlementMode: first('settlement_mode'),
      invoiceType: first('invoice_type'), taxRate: first('tax_rate'), deliveryMode: first('delivery_mode'),
      cooperationStatus: can('suppliers.status') ? 'COOPERATING' : 'PENDING_REVIEW',
      enabled: can('suppliers.status'),
    })
    changeSettlement()
    addOffer()
    addContact()
    addBank()
    addCert()
    dialogMode.value = 'edit'
  })
}

function openEdit(item: SupplierItem) {
  void run(async () => {
    const [, detail] = await Promise.all([refreshReferences(), getSupplierDetail(item.id)])
    issues.value = []
    const s = detail.supplier
    leadTime.value = s.leadTimeDays == null ? '' : s.leadTimeDays + ' 天'
    current.value = s
    currentDetail.value = detail
    Object.assign(draft, {
      supplierCode: s.supplierCode,
      name: s.name,
      shortName: s.shortName || '',
      supplierType: s.supplierType || '',
      supplierLevel: s.supplierLevel || '',
      industry: s.industry || '',
      mainCategoryCode: s.mainCategoryCode || '',
      mainCategoryName: s.mainCategoryName || '',
      sourceChannel: s.sourceChannel || '',
      cooperationStatus: s.cooperationStatus,
      enabled: s.enabled,
      creditCode: s.creditCode || '',
      registeredAddress: s.registeredAddress || '',
      detailAddress: s.detailAddress || '',
      legalPerson: s.legalPerson || '',
      legalPhone: s.legalPhone || '',
      settlementMode: s.settlementMode || '',
      settlementDays: s.settlementDays,
      invoiceType: s.invoiceType || '',
      taxRate: s.taxRate || '',
      deliveryMode: s.deliveryMode || '',
      leadTimeDays: s.leadTimeDays,
      ndaSigned: s.ndaSigned,
      qaSigned: s.qaSigned,
      remark: s.remark || '',
      contacts: detail.contacts.map((c) => ({
        id: c.id,
        contactName: c.contactName,
        contactType: c.contactType || '',
        phone: c.phone,
        email: c.email || '',
        position: c.position || '',
        isDefault: c.isDefault,
      })),
      bankAccounts: detail.bankAccounts.map((b) => ({
        accountName: b.accountName,
        bankName: b.bankName,
        accountNo: b.accountNo,
        branchName: b.branchName || '',
        cnapsCode: b.cnapsCode || '',
        isDefault: b.isDefault,
      })),
      certificates: detail.certificates.map((cert) => ({
        id: cert.id,
        certType: cert.certType || '',
        certName: cert.certName || '',
        certNo: cert.certNo || '',
        fileKey: cert.fileKey || '',
        expiresOn: cert.expiresOn || '',
      })),
      offers: (detail.offers || []).map((o) => ({
        id: o.id,
        skuId: o.skuId,
        skuCode: o.skuCode,
        spuId: o.spuId,
        productCode: o.productCode || '',
        productName: o.productName || '',
        supplyPrice: Number(o.supplyPrice),
        quoteUnit: o.quoteUnit,
        minOrderQty: o.minOrderQty || 1,
        supplyCycleDays: o.supplyCycleDays,
        validFrom: o.validFrom || '',
        validTo: o.validTo || '',
        remark: o.remark || '',
        enabled: o.enabled,
      })),
    })
    dialogMode.value = 'edit'
  })
}

function openView(item: SupplierItem) {
  void run(async () => {
    const detail = await getSupplierDetail(item.id)
    currentDetail.value = detail
    current.value = detail.supplier
    dialogMode.value = 'view'
  })
}

function openOffersQuick(item: SupplierItem) {
  void run(async () => {
    currentDetail.value = await getSupplierDetail(item.id)
    current.value = currentDetail.value.supplier
    dialogMode.value = 'offers'
  })
}

function openDelete(item: SupplierItem) {
  current.value = item
  dialogMode.value = 'delete'
}

function closeDialog() {
  if (busy.value || certUploading.value) return
  dialogMode.value = 'closed'
  current.value = undefined
  currentDetail.value = undefined
}

function addOffer() {
  draft.offers.push(newOffer())
}

function addContact() {
  draft.contacts.push({
    contactName: '',
    contactType: choices(dicts.value, 'supplier_contact_type')[0]?.code ?? '',
    phone: '',
    email: '',
    position: '',
    isDefault: draft.contacts.length === 0,
  })
}

function addBank() {
  draft.bankAccounts.push({
    accountName: '',
    bankName: '',
    accountNo: '',
    branchName: '',
    cnapsCode: '',
    isDefault: draft.bankAccounts.length === 0,
  })
}

function addCert() {
  draft.certificates.push({
    id: newRequestKey(),
    certType: '',
    certName: '',
    certNo: '',
    fileKey: '',
    expiresOn: '',
  })
}

async function openCertAttachment(fileKey: string) {
  try {
    const url = await signSupplierCertUrl(fileKey)
    window.open(url, '_blank', 'noopener,noreferrer')
  } catch (err) {
    error.value = err instanceof Error ? err.message : '无法打开资质附件'
  }
}

function submitEdit() {
  if (certUploading.value) return
  issues.value = supplierIssues(draft, currentDetail.value)
  const days = leadTime.value.trim().match(/^(\d+)\s*天?$/)
  if (leadTime.value && (!days || Number(days[1]) > 365))
    issues.value.push({ id: 'lead', message: '预估交期须为 0 至 365 天' })
  if (issues.value.length) {
    void nextTick(() => document.querySelector('#supplier-edit-form .form-errors')?.scrollIntoView({ block: 'nearest' }))
    return
  }
  draft.leadTimeDays = days ? Number(days[1]) : null
  const editing = current.value
  void run(async () => {
    // 可选子表预留空行。只提交有内容的行，保留旧档案的非展示字段。
    await saveSupplier({
      ...draft,
      contacts: draft.contacts.filter(c => c.id || c.contactName || c.phone || c.email || c.position),
      bankAccounts: draft.bankAccounts.filter(b => b.accountName || b.bankName || b.accountNo || b.cnapsCode || b.branchName),
      certificates: draft.certificates.filter(c => c.certName || c.certNo || c.fileKey || c.expiresOn)
        .map(c => ({ ...c, certType: c.certType || certificateType(dicts.value, c.certName) })),
    }, editing, dicts.value, currentDetail.value)
    dialogMode.value = 'closed'
    current.value = undefined
    if (!editing) Object.assign(filters, emptyFilters)
    await load(editing ? data.value.page : 1, !editing)
  }, editing ? '修改已保存，可供应商品信息已同步' : '新增成功，可供应商品信息已一并保存')
}

function toggleEnabled(item: SupplierItem) {
  const nextEnabled = !item.enabled
  void run(async () => {
    await updateSupplierStatus(item, nextEnabled)
    await load(data.value.page)
  }, nextEnabled ? '供应商已启用' : '供应商已停用')
}

function confirmDelete() {
  const target = current.value
  if (!target) return
  void run(async () => {
    await deleteSupplier(target)
    dialogMode.value = 'closed'
    current.value = undefined
    const targetPage = data.value.items.length === 1 ? Math.max(1, data.value.page - 1) : data.value.page
    await load(targetPage)
  }, '供应商已删除')
}

onMounted(() =>
  run(async () => {
    await Promise.all([refreshReferences(false), load()])
  }),
)
</script>

<template>
  <PageTitle
    title="供应商列表"
    eyebrow="MODULE 04 · SUPPLIER MANAGEMENT"
    description="流程①：供应商全生命周期档案——基础信息、可供应商品信息、法人、联系人、银行账户、结算与资质证照；启用后可在品类 / 商品中关联。"
  />
  <StatStrip class="cols-3" :cards="cards" :on-select="reset" />

  <section v-if="canImport || can('suppliers.create')" class="panel">
    <div class="toolbar">
      <span class="toolbar-title operations-title">OPERATIONS · 操作区</span>
      <span class="spacer"></span>
      <button v-if="canImport" class="btn" :disabled="busy" @click="run(workbook.template)"><span>⇩</span>下载供应商模板</button>
      <button v-if="canImport" class="btn" :disabled="busy" @click="dialogMode = 'import'"><span>⇧</span>批量导入供应商</button>
      <button v-if="can('suppliers.create')" class="btn btn-primary" :disabled="busy" @click="openCreate"><span>＋</span>新供应商</button>
    </div>
  </section>

  <form class="panel filter-panel" @submit.prevent="run(() => load(1, true))">
    <div class="filter-row">
      <label class="field">
        <span>供应商名称 / 简称</span>
        <input v-model.trim="filters.keyword" placeholder="请输入名称或简称" maxlength="80" />
      </label>
      <label class="field">
        <span>供应商类型</span>
        <select v-model="filters.supplierType">
          <option value="">全部类型</option>
          <option v-for="t in choices(dicts, 'supplier_type')" :key="t.code" :value="t.code">{{ t.label }}</option>
        </select>
      </label>
      <label class="field">
        <span>供应商状态</span>
        <select v-model="filters.cooperationStatus">
          <option value="">全部状态</option>
          <option value="COOPERATING">合作中</option>
          <option value="PAUSED">停止合作</option>
          <option value="PENDING_REVIEW">待审核</option>
        </select>
      </label>
      <label class="field">
        <span>供应商等级</span>
        <select v-model="filters.supplierLevel">
          <option value="">全部等级</option>
          <option v-for="lv in choices(dicts, 'supplier_level')" :key="lv.code" :value="lv.code">{{ lv.label }}</option>
        </select>
      </label>
      <label class="field">
        <span>主营供货品类</span>
        <select v-model="filters.mainCategoryCode">
          <option value="">全部品类</option>
          <option v-for="c in categories" :key="c.id" :value="c.code">{{ c.shortName || c.name }}</option>
        </select>
      </label>
      <div class="filter-actions">
        <button class="btn btn-primary" :disabled="busy">查询</button>
        <button class="btn" type="button" :disabled="busy" @click="reset">重置</button>
      </div>
    </div>
  </form>


  <section class="panel" :aria-busy="busy">
    <div class="panel-heading">
      <div><span class="eyebrow">DATA LIST</span><h2>供应商列表清单</h2></div>
      <div class="right">
        <span class="count-badge">共 {{ data.total }} 条</span>
        <button v-if="canExport" class="btn btn-sm" :disabled="busy" @click="run(() => workbook.export({ ...applied }))">导出列表</button>
      </div>
    </div>

    <div class="table-wrap">
      <table class="data-table master-list supplier-list">
        <thead>
          <tr>
            <th style="width: 56px">序号</th>
            <th>供应商名称</th>
            <th>供应商编码</th>
            <th>供应商类型</th>
            <th>供应商等级</th>
            <th>主营供货品类</th>
            <th>可供应商品</th>
            <th>法人</th>
            <th>法人电话</th>
            <th>结算方式</th>
            <th>账期天数</th>
            <th>启用状态</th>
            <th>更新时间</th>
            <th class="state-cell">供应商状态</th>
            <th class="op-cell">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!data.items.length">
            <td colspan="15" class="empty-state">
              <span class="empty-icon">▤</span>
              暂无符合条件的数据，请调整筛选条件
            </td>
          </tr>
          <tr v-for="(item, idx) in data.items" :key="item.id">
            <td class="idx">{{ (data.page - 1) * data.size + idx + 1 }}</td>
            <td>
              <strong class="strong">{{ item.shortName || item.name }}</strong>
              <span v-if="item.shortName" class="cell-sub">{{ item.name }}</span>
            </td>
            <td class="muted">{{ item.supplierCode }}</td>
            <td>{{ label('supplier_type', item.supplierType) }}</td>
            <td>{{ label('supplier_level', item.supplierLevel) }}</td>
            <td>{{ item.mainCategoryName || '—' }}</td>
            <td>
              <button type="button" class="link-btn" :disabled="busy" @click="openOffersQuick(item)">
                {{ item.offerCount }} 项 →
              </button>
            </td>
            <td>{{ item.legalPerson || '—' }}</td>
            <td>{{ item.legalPhone || '—' }}</td>
            <td>{{ label('settlement_mode', item.settlementMode) }}</td>
            <td>{{ item.settlementDays }} 天</td>
            <td><span class="chip" :class="item.enabled ? 'chip-success' : 'chip-muted'">{{ item.enabled ? '启用' : '停用' }}</span></td>
            <td class="muted">{{ when(item.updatedAt) }}</td>
            <td class="state-cell"><span class="chip" :class="statusChipClass(item.cooperationStatus)">{{ statusLabels[item.cooperationStatus] }}</span></td>
            <td class="op-cell">
              <div class="op-group">
                <button class="op-btn" :disabled="busy" @click="openView(item)">查看</button>
                <button v-if="can('suppliers.edit')" class="op-btn" :disabled="busy" @click="openEdit(item)">编辑</button>
                <button v-if="can('suppliers.delete')" class="op-btn danger" :disabled="busy" @click="openDelete(item)">删除</button>
                <button v-if="can('suppliers.status')" class="op-btn muted" :disabled="busy" @click="toggleEnabled(item)">
                  {{ item.enabled ? '停用' : '启用' }}
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <Pager numbered :busy="busy" :page="data.page" :size="data.size" :total="data.total" @change="(p) => run(() => load(p))" />
  </section>

  <EditorDialog
    v-if="dialogMode === 'edit'"
    size="xl"
    :eyebrow="current ? 'EDIT RECORD' : 'CREATE RECORD'"
    :title="current ? '编辑 · 供应商列表' : '新增 · 供应商列表'"
    :description="current ? '修改后点击「保存修改」，列表即时更新。' : '带 * 为必填项；标注「自动生成」的字段由后台写入，无需录入。'"
    @close="closeDialog">
    <form id="supplier-edit-form" novalidate @submit.prevent="submitEdit">
      <div v-if="issues.length" class="form-errors" role="alert">
        <strong class="form-errors-head">还有 {{ issues.length }} 项需要完善</strong>
        <ul><li v-for="issue in issues" :key="issue.id">
          <button type="button" class="link-btn" @click="focusIssue(issue.id)">{{ issue.message }} →</button>
        </li></ul>
      </div>
      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">1</span>
          <h4>基础信息</h4>
        </div>
        <div class="form-grid">
          <div class="form-item">
            <label>供应商全称<span class="req">*</span></label>
            <input id="supplier-name" aria-required="true" v-model.trim="draft.name" maxlength="128" />
          </div>
          <div class="form-item">
            <label>供应商简称<span class="req">*</span></label>
            <input id="supplier-shortName" aria-required="true" v-model.trim="draft.shortName" maxlength="64" />
          </div>
          <div class="form-item">
            <label>统一社会信用代码<span class="req">*</span></label>
            <input id="supplier-creditCode" aria-required="true" v-model.trim="draft.creditCode" maxlength="18" pattern="[A-Za-z0-9]{18}" />
          </div>
          <div class="form-item">
            <label>供应商类型<span class="req">*</span></label>
            <select v-model="draft.supplierType">
              <option v-if="current" value="">请选择</option>
              <option v-for="t in choices(dicts, 'supplier_type', draft.supplierType)" :disabled="!t.enabled" :key="t.code" :value="t.code">{{ t.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>注册地址<span class="req">*</span></label>
            <input v-model.trim="draft.registeredAddress" maxlength="255" />
          </div>
          <div class="form-item">
            <label>实际经营地址<span class="req">*</span></label>
            <input v-model.trim="draft.detailAddress" maxlength="255" />
          </div>
          <div class="form-item">
            <label>所属行业<span class="req">*</span></label>
            <select v-model="draft.industry">
              <option v-if="current" value="">请选择</option>
              <option v-for="ind in choices(dicts, 'supplier_industry', draft.industry)" :disabled="!ind.enabled" :key="ind.code" :value="ind.code">{{ ind.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>主营供货品类<span class="req">*</span></label>
            <select v-model="draft.mainCategoryCode" @change="draft.mainCategoryName = ''">
              <option v-if="current || !categories.length" value="">{{ draft.mainCategoryName && !draft.mainCategoryCode ? draft.mainCategoryName + '（待匹配）' : '请选择主营品类' }}</option>
              <option v-for="c in categories" :key="c.id" :value="c.code">{{ c.name }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>供应商来源<span class="req">*</span></label>
            <select v-model="draft.sourceChannel">
              <option v-if="current" value="">请选择</option>
              <option v-for="src in choices(dicts, 'supplier_source', draft.sourceChannel)" :disabled="!src.enabled" :key="src.code" :value="src.code">{{ src.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>供应商等级<span class="req">*</span></label>
            <select v-model="draft.supplierLevel">
              <option v-if="current" value="">请选择</option>
              <option v-for="lv in choices(dicts, 'supplier_level', draft.supplierLevel)" :disabled="!lv.enabled" :key="lv.code" :value="lv.code">{{ lv.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>供应商状态<span class="req">*</span></label>
            <select v-model="draft.cooperationStatus" :disabled="!can('suppliers.status')">
              <option value="COOPERATING">合作中</option>
              <option value="PENDING_REVIEW">待审核</option>
              <option :value="current?.cooperationStatus === 'TERMINATED' ? 'TERMINATED' : 'PAUSED'">停止合作</option>
            </select>
          </div>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">2</span>
          <h4>法人信息</h4>
        </div>
        <div class="form-grid">
          <div class="form-item">
            <label>法人姓名<span class="req">*</span></label>
            <input v-model.trim="draft.legalPerson" maxlength="80" />
          </div>
          <div class="form-item">
            <label>法人联系电话<span class="req">*</span></label>
            <input v-model.trim="draft.legalPhone" maxlength="24" />
          </div>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">3</span>
          <h4>可供应商品信息（可多行添加）</h4>
        </div>
        <datalist id="supplier-goods"><option v-for="p in productChoices" :key="p.id" :value="p.name" :label="p.code"></option></datalist>
        <div class="sub-table-wrap">
          <div class="sub-note">{{ offerNote }}</div>
          <table class="sub-table">
            <thead><tr>
              <th v-for="(col, index) in headers.offers" :key="col">{{ col }}<span v-if="index < 5" class="req">*</span></th>
              <th style="width: 52px">操作</th>
            </tr></thead>
            <tbody>
              <tr v-for="(offer, i) in draft.offers" :key="i">
                <td>
                  <input :id="'supplier-goods' + i" v-model.trim="offer.productName" type="search" list="supplier-goods"
                    placeholder="输入 / 选择商品" autocomplete="off" :readonly="!!offer.skuId" @input="matchProduct(offer, productChoices)" />
                </td>
                <td><input :id="'supplier-code' + i" v-model.trim="offer.productCode" :readonly="!!offer.skuId"
                  @input="matchProduct(offer, productChoices, true)" /></td>
                <td><input :id="'supplier-cycle' + i" v-model.number="offer.supplyCycleDays" type="number" min="1" max="365" /></td>
                <td><input :id="'supplier-expire' + i" v-model="offer.validTo" type="date" /></td>
                <td><input :id="'supplier-price' + i" v-model.number="offer.supplyPrice" type="number" step="0.01" min="0.01" /></td>
                <td><input v-model.trim="offer.remark" maxlength="255" /></td>
                <td>
                  <select v-model="offer.enabled">
                    <option :value="true">可供</option>
                    <option :value="false">暂停</option>
                  </select>
                </td>
                <td>
                  <button type="button" class="op-btn danger" @click="draft.offers.splice(i, 1)">删除</button>
                </td>
              </tr>
            </tbody>
          </table>
          <div class="subtable-foot">
            <button type="button" id="supplier-add-offers" class="btn btn-sm btn-soft" @click="addOffer">＋ 添加可供应商品</button>
            <span class="hint">共 {{ draft.offers.length }} 条</span>
          </div>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">4</span>
          <h4>联系人（可多行添加）</h4>
        </div>
        <div class="sub-table-wrap">
          <table class="sub-table">
            <thead><tr>
              <th v-for="col in headers.contacts" :key="col">{{ col }}</th>
              <th style="width: 52px">操作</th>
            </tr></thead>
            <tbody>
              <tr v-for="(c, i) in draft.contacts" :key="i">
                <td><input v-model.trim="c.contactName" maxlength="80" /></td>
                <td>
                  <select v-model="c.contactType">
                    <option v-if="!c.contactType" value="">请选择</option>
                    <option v-for="ct in choices(dicts, 'supplier_contact_type', c.contactType)" :disabled="!ct.enabled" :key="ct.code" :value="ct.code">{{ ct.label }}</option>
                  </select>
                </td>
                <td><input v-model.trim="c.phone" maxlength="11" pattern="1[3-9][0-9]{9}" /></td>
                <td><input v-model.trim="c.email" type="email" maxlength="128" /></td>
                <td>
                  <select v-model="c.isDefault" @change="selectDefault(draft.contacts, i)">
                    <option :value="true">是</option>
                    <option :value="false">否</option>
                  </select>
                </td>
                <td><button type="button" class="op-btn danger" @click="draft.contacts.splice(i, 1)">删除</button></td>
              </tr>
            </tbody>
          </table>
          <div class="subtable-foot">
            <button type="button" class="btn btn-sm btn-soft" @click="addContact">＋ 添加联系人</button>
            <span class="hint">共 {{ draft.contacts.length }} 条</span>
          </div>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">5</span>
          <h4>银行账户（可多行添加）</h4>
        </div>
        <div class="sub-table-wrap">
          <table class="sub-table">
            <thead><tr>
              <th v-for="col in headers.bankAccounts" :key="col">{{ col }}</th>
              <th style="width: 52px">操作</th>
            </tr></thead>
            <tbody>
              <tr v-for="(b, i) in draft.bankAccounts" :key="i">
                <td><input v-model.trim="b.accountName" maxlength="128" /></td>
                <td><input v-model.trim="b.bankName" maxlength="128" /></td>
                <td><input v-model.trim="b.accountNo" maxlength="64" /></td>
                <td><input v-model.trim="b.cnapsCode" maxlength="12" pattern="[0-9]{12}" /></td>
                <td>
                  <select v-model="b.isDefault" @change="selectDefault(draft.bankAccounts, i)">
                    <option :value="true">是</option>
                    <option :value="false">否</option>
                  </select>
                </td>
                <td><button type="button" class="op-btn danger" @click="draft.bankAccounts.splice(i, 1)">删除</button></td>
              </tr>
            </tbody>
          </table>
          <div class="subtable-foot">
            <button type="button" class="btn btn-sm btn-soft" @click="addBank">＋ 添加银行账户</button>
            <span class="hint">共 {{ draft.bankAccounts.length }} 条</span>
          </div>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">6</span>
          <h4>合作结算信息</h4>
        </div>
        <div class="form-grid">
          <div class="form-item">
            <label>结算方式<span class="req">*</span></label>
            <select v-model="draft.settlementMode" @change="changeSettlement">
              <option v-if="current" value="">请选择</option>
              <option v-for="m in choices(dicts, 'settlement_mode', draft.settlementMode)" :disabled="!m.enabled" :key="m.code" :value="m.code">{{ m.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>账期天数<span class="req">*</span></label>
            <input v-model.number="draft.settlementDays" type="number" min="0" max="3650" />
          </div>
          <div class="form-item">
            <label>开票类型<span class="req">*</span></label>
            <select v-model="draft.invoiceType">
              <option v-if="current" value="">请选择</option>
              <option v-for="t in choices(dicts, 'invoice_type', draft.invoiceType)" :disabled="!t.enabled" :key="t.code" :value="t.code">{{ t.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>税率<span class="req">*</span></label>
            <select v-model="draft.taxRate">
              <option v-if="current" value="">请选择</option>
              <option v-for="r in choices(dicts, 'tax_rate', draft.taxRate)" :disabled="!r.enabled" :key="r.code" :value="r.code">{{ r.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>交付方式<span class="req">*</span></label>
            <select v-model="draft.deliveryMode">
              <option v-if="current" value="">请选择</option>
              <option v-for="d in choices(dicts, 'delivery_mode', draft.deliveryMode)" :disabled="!d.enabled" :key="d.code" :value="d.code">{{ d.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>预估交期<span class="req">*</span></label>
            <input id="supplier-lead" v-model.trim="leadTime" placeholder="如 7 天" />
            <span class="hint">如 7 天</span>
          </div>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">7</span>
          <h4>资质证照（可多行添加）</h4>
        </div>
        <div class="sub-table-wrap">
          <table class="sub-table">
            <thead><tr>
              <th v-for="col in headers.certificates" :key="col">{{ col }}</th>
              <th style="width: 52px">操作</th>
            </tr></thead>
            <tbody>
              <tr v-for="(cert, i) in draft.certificates" :key="cert.id">
                <td><input v-model.trim="cert.certName" maxlength="80" /></td>
                <td><input v-model.trim="cert.certNo" maxlength="64" /></td>
                <td><input v-model="cert.expiresOn" type="date" /></td>
                <td>
                  <FileUpload v-model="cert.fileKey" purpose="supplier-cert" :disabled="busy || certUploading"
                    @uploading="certUploading = $event" @preview="openCertAttachment" />
                </td>
                <td><button type="button" class="op-btn danger" :disabled="certUploading" @click="draft.certificates.splice(i, 1)">删除</button></td>
              </tr>
            </tbody>
          </table>
          <div class="subtable-foot">
            <button type="button" :disabled="certUploading || busy" class="btn btn-sm btn-soft" @click="addCert">＋ 添加资质证照</button>
            <span class="hint">共 {{ draft.certificates.length }} 条</span>
          </div>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">8</span>
          <h4>协议与备注</h4>
        </div>
        <div class="form-grid cols-1">
          <div class="form-item">
            <label>是否签署保密协议<span class="req">*</span></label>
            <select v-model="draft.ndaSigned">
              <option :value="true">已签署</option>
              <option :value="false">未签署</option>
            </select>
          </div>
          <div class="form-item">
            <label>是否签署质量协议<span class="req">*</span></label>
            <select v-model="draft.qaSigned">
              <option :value="true">已签署</option>
              <option :value="false">未签署</option>
            </select>
          </div>
          <div class="form-item">
            <label>备注<span class="req">*</span></label>
            <textarea v-model.trim="draft.remark" rows="2" maxlength="500" placeholder="可填写合作说明、返点政策等" />
            <span class="hint">可填写合作说明、返点政策等</span>
          </div>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">9</span>
          <h4>系统自动生成字段（页面不录入）</h4>
        </div>
        <div class="inline-note"><span class="note-ico">i</span>以下字段由后台自动写入，仅作展示，无需在页面填写。</div>
        <div class="form-grid">
          <div v-for="[label, value] in systemFields(current)" :key="String(label)" class="form-item">
            <label>{{ label }}<span class="auto-tag">自动生成</span></label>
            <input :value="value" readonly />
          </div>
        </div>
      </section>
    </form>
    <template #footer>
      <span class="dialog-footer-hint">{{ current ? '记录 ID：' + current.id : '保存后自动写入列表第一行' }}</span>
      <button type="button" class="btn" :disabled="busy || certUploading" @click="closeDialog">取消</button>
      <button type="submit" form="supplier-edit-form" class="btn btn-primary" :disabled="busy || certUploading">
        {{ current ? '保存修改' : '保存' }}
      </button>
    </template>
  </EditorDialog>

  <EditorDialog v-if="currentDetail && current && (dialogMode === 'offers' || dialogMode === 'view')"
    :size="dialogMode === 'offers' ? 'lg' : 'xl'"
    :eyebrow="dialogMode === 'offers' ? 'SUPPLIER SUPPLIES · ' + currentDetail.offers.length + ' ITEMS' : 'RECORD DETAIL · 供应商列表'"
    :title="dialogMode === 'offers' ? '可供应商品 · ' + (current.shortName || current.name) : '查看 · ' + current.name" @close="closeDialog">
    <SupplierRecord :detail="currentDetail" :dicts="dicts" :quick="dialogMode === 'offers'" @preview="openCertAttachment" />
    <template #footer>
      <span v-if="dialogMode === 'view'" class="dialog-footer-hint">记录 ID：{{ current.id }}</span>
      <button type="button" class="btn" @click="closeDialog">关闭</button>
      <button v-if="can('suppliers.edit')" type="button" class="btn btn-primary" :disabled="busy"
        @click="openEdit(current)">{{ dialogMode === 'offers' ? '编辑供应商' : '编辑该记录' }}</button>
    </template>
  </EditorDialog>

  <SupplierImport v-if="dialogMode === 'import' && canImport" @close="closeDialog" @imported="closeDialog(); reset()" />
  <EditorDialog v-if="dialogMode === 'delete' && current && can('suppliers.delete')"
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
</template>
<style scoped>
.confirm-box { text-align: center; padding: 12px 8px 4px; }
.confirm-icon {
  width: 52px; height: 52px; margin: 0 auto 14px; border-radius: 50%;
  background: var(--danger-soft); color: var(--danger); display: grid; place-items: center; font-size: 24px;
}
.confirm-box h4 { margin: 0 0 8px; font-size: 15px; }
.confirm-box p { margin: 0; font-size: 12px; color: var(--text-2); line-height: 1.7; overflow-wrap: anywhere; }
.auto-tag { font-size: 10px; color: var(--brand); background: var(--brand-soft); padding: 1px 6px; border-radius: 5px; margin-left: 5px; }
.form-errors { padding: 11px 14px; margin-bottom: 17px; border: 1px solid var(--danger); border-radius: 10px; background: var(--danger-soft); }
.form-errors-head { font-size: 12px; font-weight: 700; color: var(--danger); }
.form-errors ul { margin: 6px 0 0; padding-left: 18px; }
.form-errors li { font-size: 11.5px; line-height: 1.9; color: var(--text-2); }
.form-errors li button { border: 0; background: none; padding: 0; color: var(--text-2); cursor: pointer; font-size: 11.5px; }
.form-errors li button:hover { color: var(--danger); text-decoration: underline; }
.toolbar { border-bottom: 0; }
.supplier-list { --pin-right: 168px; }
.supplier-list .op-cell { width: var(--pin-right); min-width: var(--pin-right); max-width: var(--pin-right); }
.supplier-list .op-group { gap: 3px; }
.supplier-list .op-btn { padding-inline: 5px; }
.form-item { align-content: start; }
.hint { font-size: 10.5px; color: var(--text-3); }
.inline-note { margin-bottom: 12px; }
.sub-note { padding: 9px 11px; font-size: 10.5px; line-height: 1.6; color: var(--text-2); background: var(--brand-soft); border-bottom: 1px dashed var(--line-strong); }
.subtable-foot { padding: 9px 10px; border-top: 1px dashed var(--line); background: var(--surface-2); display: flex; align-items: center; gap: 10px; }
.subtable-foot .hint { margin-left: auto; }
.sub-table input[type="search"] { min-width: 154px; }
.sub-table input[type="date"] { min-width: 135px; }
@media (min-width: 1051px) and (max-width: 1500px) {
  .page-heading, .stat-grid, .panel { margin-inline: -8px; }
}
@media (max-width: 650px) {
  .form-grid { grid-template-columns: 1fr; }
  .supplier-list .state-cell, .supplier-list .op-cell { position: static; }
}
</style>
