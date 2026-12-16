<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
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
  unchangedOffer,
  updateSupplierStatus,
  type CooperationStatus,
  type SupplierDetail,
  type SupplierDraft,
  type SupplierFilters,
  type SupplierItem,
  type SupplierSummary,
  type SupplierOffer,
} from '../api/suppliers'
import { when, type Page } from '../api/system'
import { can } from '../router'
import { useTask } from '../task'
import PageTitle from '../components/PageTitle.vue'
import MasterBatch from '../components/MasterBatch.vue'
import MasterAudit from '../components/MasterAudit.vue'
import StatStrip from '../components/StatStrip.vue'
import RelatedProducts from '../components/RelatedProducts.vue'
import Pager from '../components/Pager.vue'
import EditorDialog from '../components/EditorDialog.vue'

const { run, error, notice, busy } = useTask()

const emptyFilters: SupplierFilters = {
  keyword: '',
  supplierType: '',
  cooperationStatus: '',
  supplierLevel: '',
  mainCategoryCode: '',
  enabled: '',
}
const filters = reactive<SupplierFilters>({ ...emptyFilters })
const applied = ref<SupplierFilters>({ ...emptyFilters })
const data = ref<Page<SupplierItem>>({ items: [], page: 1, size: 20, total: 0 })
const summary = ref<SupplierSummary>()
const categories = ref<CategoryOption[]>([])
const productChoices = ref<SimpleProductOption[]>([])
const dicts = ref<DictMap>({})

const detailTabs = ['基础信息', '法人信息', '可供应商品信息', '联系人', '银行账户', '合作结算信息', '资质证照', '协议与备注', '系统自动生成字段', '平台关联商品']
const detailTab = ref(detailTabs[0])
const dialogMode = ref<'closed' | 'view' | 'edit' | 'delete' | 'offers'>('closed')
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

const productChoiceMap = computed(() => {
  const map = new Map<string, SimpleProductOption>()
  for (const p of productChoices.value) {
    map.set(p.id, p)
  }
  return map
})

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
  { label: '停止合作供应商', value: summary.value?.stopped, unit: '家', tone: 'red', icon: '○', foot: '统计暂停及停止合作的供应商' },
])

function statusChipClass(status: CooperationStatus) {
  if (status === 'COOPERATING') return 'chip-success'
  if (status === 'PENDING_REVIEW') return 'chip-warn'
  if (status === 'PAUSED') return 'chip-info'
  return 'chip-danger'
}

function formatPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '—'
  return '¥' + Number(val).toFixed(2)
}

async function refreshReferences() {
  const [dictMap, catList, prodList] = await Promise.all([
    loadDicts(supplierDictCodes, true),
    categoryOptions(false),
    simpleProductOptions(),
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
    Object.assign(draft, emptyDraft())
    error.value = ''
    dialogMode.value = 'edit'
  })
}

function openEdit(item: SupplierItem) {
  void run(async () => {
    const [, detail] = await Promise.all([refreshReferences(), getSupplierDetail(item.id)])
    const s = detail.supplier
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
    error.value = ''
    dialogMode.value = 'edit'
  })
}

function openView(item: SupplierItem) {
  void run(async () => {
    const detail = await getSupplierDetail(item.id)
    currentDetail.value = detail
    current.value = detail.supplier
    detailTab.value = detailTabs[0]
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
  error.value = ''
  dialogMode.value = 'delete'
}

function closeDialog() {
  if (busy.value || certUploading.value) return
  dialogMode.value = 'closed'
  current.value = undefined
  currentDetail.value = undefined
  error.value = ''
}

function offerStatus(o: SupplierOffer) {
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
  if (o.validTo && o.validTo < today) return '已过期'
  if (!o.enabled) return '暂停'
  if (o.validFrom && o.validFrom > today) return '未生效'
  return '可供'
}

function addOffer() {
  draft.offers.push({
    spuId: '',
    productCode: '',
    productName: '',
    supplyPrice: 0,
    quoteUnit: '',
    minOrderQty: 1,
    supplyCycleDays: draft.leadTimeDays || 1,
    validFrom: '',
    validTo: '',
    remark: '',
    enabled: true,
  })
}

function onSelectOfferProduct(idx: number) {
  const row = draft.offers[idx]
  if (!row) return
  row.validFrom = ''
  row.validTo = ''
  row.remark = ''
  const chosen = productChoiceMap.value.get(row.spuId)
  if (chosen) {
    row.productCode = chosen.code
    row.productName = chosen.name
    row.quoteUnit = chosen.unitName
    row.supplyPrice = 0
  } else {
    row.productCode = ''
    row.productName = ''
    row.quoteUnit = ''
    row.supplyPrice = 0
  }
}

function addContact() {
  draft.contacts.push({
    contactName: '',
    contactType: '',
    phone: '',
    email: '',
    position: '',
    isDefault: draft.contacts.length === 0,
  })
}

function addBank() {
  draft.bankAccounts.push({
    accountName: draft.name || '',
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
  error.value = ''
  try {
    const url = await signSupplierCertUrl(fileKey)
    window.open(url, '_blank', 'noopener,noreferrer')
  } catch (err) {
    error.value = err instanceof Error ? err.message : '无法打开资质附件'
  }
}

function submitEdit() {
  if (certUploading.value) return
  const editing = current.value
  void run(async () => {
    await saveSupplier(draft, editing, dicts.value, currentDetail.value)
    dialogMode.value = 'closed'
    current.value = undefined
    await load(editing ? data.value.page : 1, !editing)
  }, editing ? '供应商档案已更新' : '供应商档案已创建')
}

function toggleEnabled(item: SupplierItem) {
  const nextEnabled = !item.enabled
  const nextCoop: CooperationStatus = nextEnabled ? 'COOPERATING' : 'PAUSED'
  void run(async () => {
    await updateSupplierStatus(item, nextEnabled, nextCoop)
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
    await Promise.all([refreshReferences(), load()])
  }),
)
</script>

<template>
  <PageTitle
    eyebrow="MODULE 04 · SUPPLIER MANAGEMENT"
    description="可先保存待审核档案。补齐简称、信用代码及有效报价后，可转为合作中并在品类与商品中选用。"
  />
  <StatStrip class="cols-3" :cards="cards" />

  <section v-if="can('suppliers.create') || can('suppliers.export')" class="panel supply-operations">
    <div class="supply-actions">
      <MasterBatch state="待审核" module="suppliers" title="供应商" :filters="{ ...applied }" :disabled="busy" @imported="run(() => load(1))" />
      <button v-if="can('suppliers.create')" class="btn btn-primary" :disabled="busy" @click="openCreate">＋ 新供应商</button>
    </div>
  </section>

  <form class="panel filter-panel" @submit.prevent="run(() => load(1, true))">
    <div class="filter-row">
      <label class="field">
        <span>供应商名称 / 简称</span>
        <input v-model.trim="filters.keyword" placeholder="请输入名称、简称或编码" maxlength="80" />
      </label>
      <label class="field">
        <span>供应商类型</span>
        <select v-model="filters.supplierType">
          <option value="">全部类型</option>
          <option v-for="t in dicts.supplier_type" :key="t.code" :value="t.code">{{ t.label }}</option>
        </select>
      </label>
      <label class="field">
        <span>供应商状态</span>
        <select v-model="filters.cooperationStatus">
          <option value="">全部状态</option>
          <option v-for="o in choices(dicts, 'supplier_status')" :key="o.code" :value="o.code">{{ o.label }}</option>
        </select>
      </label>
      <label class="field">
        <span>供应商等级</span>
        <select v-model="filters.supplierLevel">
          <option value="">全部等级</option>
          <option v-for="lv in dicts.supplier_level" :key="lv.code" :value="lv.code">{{ lv.label }}</option>
        </select>
      </label>
      <label class="field">
        <span>主营供货品类</span>
        <select v-model="filters.mainCategoryCode">
          <option value="">全部品类</option>
          <option v-for="c in categories" :key="c.id" :value="c.code">{{ c.name }}（{{ c.code }}）</option>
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
      <h2>供应商档案清单</h2>
      <div class="right">
        <span class="count-badge">共 {{ data.total }} 条</span>
      </div>
    </div>

    <div class="table-wrap">
      <table class="data-table master-list supplier-list">
        <thead>
          <tr>
            <th>序号</th>
            <th>供应商名称</th>
            <th>供应商状态</th>
            <th>启用状态</th>
            <th>供应商编码</th>
            <th>供应商类型</th>
            <th>供应商等级</th>
            <th>主营供货品类</th>
            <th>可供应商品</th>
            <th>法人</th>
            <th>法人电话</th>
            <th>结算方式</th>
            <th>账期天数</th>
            <th>更新时间</th>
            <th class="op-cell">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!data.items.length">
            <td colspan="15" class="empty-state">
              <span class="empty-icon">◈</span>
              暂无符合条件的供应商档案
            </td>
          </tr>
          <tr v-for="(item, idx) in data.items" :key="item.id">
            <td class="idx">{{ (data.page - 1) * data.size + idx + 1 }}</td>
            <td>
              <strong class="strong">{{ item.shortName || item.name }}</strong>
              <span v-if="item.shortName && item.shortName !== item.name" class="cell-sub">{{ item.name }}</span>
            </td>
            <td>
              <span class="chip" :class="statusChipClass(item.cooperationStatus)">
                {{ label('supplier_status', item.cooperationStatus) }}
              </span>
            </td>
            <td>
              <span class="chip" :class="item.enabled ? 'chip-success' : 'chip-muted'">
                {{ item.enabled ? '启用' : '停用' }}
              </span>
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
            <td class="muted">{{ item.legalPhone || '—' }}</td>
            <td>{{ label('settlement_mode', item.settlementMode) }}</td>
            <td>{{ item.settlementMode || item.settlementDays ? item.settlementDays + ' 天' : '—' }}</td>
            <td class="muted">{{ when(item.updatedAt) }}</td>
            <td class="op-cell">
              <div class="op-group">
                <button class="op-btn" :disabled="busy" @click="openView(item)">查看</button>
                <button v-if="can('suppliers.edit')" class="op-btn" :disabled="busy" @click="openEdit(item)">编辑</button>
                <button v-if="can('suppliers.status')" class="op-btn" :disabled="busy" @click="toggleEnabled(item)">
                  {{ item.enabled ? '停用' : '启用' }}
                </button>
                <button v-if="can('suppliers.delete')" class="op-btn danger" :disabled="busy" @click="openDelete(item)">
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
    eyebrow="MODULE 04 · SUPPLIER FORM"
    :title="current ? '编辑供应商档案' : '新增供应商档案'"
    description="待审核可先建档。转为合作中时，需填写简称、18 位信用代码并至少保留一条有效报价。"
    @close="closeDialog"
  >
    <form id="supplier-edit-form" @submit.prevent="submitEdit">
      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">1</span>
          <h4>基础信息</h4>
          <small>企业主体、分类评级与主营品类</small>
        </div>
        <div class="form-grid">
          <div class="form-item">
            <label>供应商全称<span class="req">*</span></label>
            <input v-model.trim="draft.name" required maxlength="128" placeholder="企业营业执照全称" />
          </div>
          <div class="form-item">
            <label>供应商简称<span v-if="draft.enabled" class="req">*</span></label>
            <input v-model.trim="draft.shortName" :required="draft.enabled" maxlength="64" placeholder="便于后台列表与选品展示" />
          </div>
          <div class="form-item">
            <label>统一社会信用代码<span v-if="draft.enabled" class="req">*</span></label>
            <input v-model.trim="draft.creditCode" maxlength="18" pattern="[A-Za-z0-9]{18}" :required="draft.enabled" placeholder="18 位字母或数字" />
          </div>
          <div class="form-item">
            <label>供应商类型</label>
            <select v-model="draft.supplierType">
              <option value="">请选择</option>
              <option v-for="t in choices(dicts, 'supplier_type', draft.supplierType)" :disabled="!t.enabled" :key="t.code" :value="t.code">{{ t.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>注册地址</label>
            <input v-model.trim="draft.registeredAddress" maxlength="255" placeholder="工商注册地址" />
          </div>
          <div class="form-item">
            <label>实际经营地址</label>
            <input v-model.trim="draft.detailAddress" maxlength="255" placeholder="办公或工厂实际地址" />
          </div>
          <div class="form-item">
            <label>所属行业</label>
            <select v-model="draft.industry">
              <option value="">请选择</option>
              <option v-for="ind in choices(dicts, 'supplier_industry', draft.industry)" :disabled="!ind.enabled" :key="ind.code" :value="ind.code">{{ ind.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>主营供货品类</label>
            <select v-model="draft.mainCategoryCode" @change="draft.mainCategoryName = ''">
              <option value="">{{ draft.mainCategoryName && !draft.mainCategoryCode ? draft.mainCategoryName + '（待匹配）' : '请选择主营品类' }}</option>
              <option v-for="c in categories" :key="c.id" :value="c.code">{{ c.name }}（{{ c.code }}）</option>
            </select>
          </div>
          <div class="form-item">
            <label>供应商来源</label>
            <select v-model="draft.sourceChannel">
              <option value="">请选择</option>
              <option v-for="src in choices(dicts, 'supplier_source', draft.sourceChannel)" :disabled="!src.enabled" :key="src.code" :value="src.code">{{ src.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>供应商等级</label>
            <select v-model="draft.supplierLevel">
              <option value="">请选择</option>
              <option v-for="lv in choices(dicts, 'supplier_level', draft.supplierLevel)" :disabled="!lv.enabled" :key="lv.code" :value="lv.code">{{ lv.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>供应商状态</label>
            <select v-model="draft.cooperationStatus" :disabled="!can('suppliers.status')"
              @change="draft.enabled = draft.cooperationStatus === 'COOPERATING'">
              <option v-for="o in choices(dicts, 'supplier_status')" :key="o.code" :value="o.code">{{ o.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>启用状态</label>
            <select v-model="draft.enabled" disabled>
              <option :value="true">启用</option>
              <option :value="false">停用</option>
            </select>
          </div>
          <div class="form-item">
            <label>供应商编码</label>
            <input
              v-model.trim="draft.supplierCode"
              readonly
              maxlength="64"
              placeholder="系统自动生成"
            />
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
            <label>法人姓名</label>
            <input v-model.trim="draft.legalPerson" maxlength="80" placeholder="法定代表人姓名" />
          </div>
          <div class="form-item">
            <label>法人联系电话</label>
            <input v-model.trim="draft.legalPhone" maxlength="24" placeholder="联系电话" />
          </div>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">3</span>
          <h4>可供应商品信息（{{ draft.offers.length }}）<span v-if="draft.enabled" class="req">*</span></h4>
          <small>新增或修改报价须填写晚于今天的到期日。原长期报价可保持不变。</small>
          <button type="button" class="btn btn-soft btn-sm" style="margin-left: auto" @click="addOffer">
            ＋ 添加可供应商品
          </button>
        </div>
        <div class="sub-table-wrap">
          <table class="sub-table">
            <thead>
              <tr>
                <th style="min-width: 180px">商品名称<span v-if="draft.offers.length" class="req">*</span></th>
                <th style="min-width: 110px">商品编码</th>
                <th style="width: 105px">供货单价(元)<span v-if="draft.offers.length" class="req">*</span></th>
                <th style="width: 86px">报价单位</th>
                <th style="width: 86px">供货周期(天)<span v-if="draft.offers.length" class="req">*</span></th>
                <th style="width: 132px">到期时间<span v-if="draft.offers.some(row => !unchangedOffer(row, currentDetail))" class="req">*</span></th>
                <th style="min-width: 110px">备注</th>
                <th style="width: 88px">供货状态</th>
                <th style="width: 60px">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!draft.offers.length">
                <td colspan="9" class="sub-empty">暂无可供应商品记录，点击右上角「＋ 添加可供应商品」录入</td>
              </tr>
              <tr v-for="(offer, i) in draft.offers" :key="i">
                <td>
                  <select v-model="offer.spuId" required :disabled="!!offer.skuId" style="max-width: 210px" @change="onSelectOfferProduct(i)">
                    <option value="">请选择商品</option>
                    <option v-for="p in productChoices" :key="p.id" :value="p.id">
                      {{ p.name }}（{{ p.code }}）
                    </option>
                  </select>
                </td>
                <td><input :value="offer.productCode || '—'" readonly /><small v-if="offer.skuId">{{ offer.skuCode || offer.skuId }}</small></td>
                <td><input v-model.number="offer.supplyPrice" required type="number" step="0.01" min="0.01" /></td>
                <td>
                  <input :value="dictLabel(dicts, 'product_unit', offer.quoteUnit)" readonly />
                </td>
                <td><input v-model.number="offer.supplyCycleDays" required type="number" min="1" max="365" /></td>
                <td><input v-model="offer.validTo" type="date" :required="!unchangedOffer(offer, currentDetail)" /></td>
                <td><input v-model.trim="offer.remark" placeholder="如：总部仓发货" maxlength="255" /></td>
                <td>
                  <select v-model="offer.enabled">
                    <option :value="true">{{ offerStatus({ ...offer, enabled: true }) }}</option>
                    <option :value="false">暂停</option>
                  </select>
                </td>
                <td>
                  <button type="button" class="op-btn danger" @click="draft.offers.splice(i, 1)">移除</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">4</span>
          <h4>联系人（{{ draft.contacts.length }}）</h4>
          <button type="button" class="btn btn-soft btn-sm" style="margin-left: auto" @click="addContact">
            ＋ 添加联系人
          </button>
        </div>
        <div class="sub-table-wrap">
          <table class="sub-table">
            <thead>
              <tr>
                <th>联系人姓名<span v-if="draft.contacts.length" class="req">*</span></th>
                <th>联系人类型</th><th>职位</th>
                <th>手机号<span v-if="draft.contacts.length" class="req">*</span></th>
                <th>邮箱</th>
                <th style="width: 112px">默认联系人</th>
                <th style="width: 60px">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!draft.contacts.length">
                <td colspan="7" class="sub-empty">暂无联系人</td>
              </tr>
              <tr v-for="(c, i) in draft.contacts" :key="i">
                <td><input v-model.trim="c.contactName" required placeholder="姓名" maxlength="80" /></td>
                <td>
                  <select v-model="c.contactType">
                    <option value="">请选择</option>
                    <option v-for="ct in choices(dicts, 'supplier_contact_type', c.contactType)" :disabled="!ct.enabled" :key="ct.code" :value="ct.code">{{ ct.label }}</option>
                  </select>
                </td>
                <td><input v-model.trim="c.position" maxlength="64" placeholder="职位（可选）" /></td>
                <td><input v-model.trim="c.phone" required placeholder="手机号" maxlength="11" pattern="1[3-9][0-9]{9}" /></td>
                <td><input v-model.trim="c.email" type="email" placeholder="邮箱（可选）" maxlength="128" /></td>
                <td>
                  <select v-model="c.isDefault" @change="selectDefault(draft.contacts, i)">
                    <option :value="true">是</option>
                    <option :value="false">否</option>
                  </select>
                </td>
                <td><button type="button" class="op-btn danger" @click="draft.contacts.splice(i, 1)">移除</button></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">5</span>
          <h4>银行账户（{{ draft.bankAccounts.length }}）</h4>
          <button type="button" class="btn btn-soft btn-sm" style="margin-left: auto" @click="addBank">
            ＋ 添加银行账户
          </button>
        </div>
        <div class="sub-table-wrap">
          <table class="sub-table">
            <thead>
              <tr>
                <th>账户名称<span v-if="draft.bankAccounts.length" class="req">*</span></th>
                <th>开户行<span v-if="draft.bankAccounts.length" class="req">*</span></th>
                <th>开户支行</th>
                <th>银行账号<span v-if="draft.bankAccounts.length" class="req">*</span></th>
                <th>联行号</th>
                <th style="width: 120px">默认结算账户</th>
                <th style="width: 60px">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!draft.bankAccounts.length">
                <td colspan="7" class="sub-empty">暂无银行账户</td>
              </tr>
              <tr v-for="(b, i) in draft.bankAccounts" :key="i">
                <td><input v-model.trim="b.accountName" required placeholder="对公账户名称" maxlength="128" /></td>
                <td><input v-model.trim="b.bankName" required placeholder="开户银行" maxlength="128" /></td>
                <td><input v-model.trim="b.branchName" maxlength="128" placeholder="开户支行（可选）" /></td>
                <td><input v-model.trim="b.accountNo" required placeholder="银行账号" maxlength="64" /></td>
                <td><input v-model.trim="b.cnapsCode" placeholder="联行号（可选）" maxlength="12" pattern="[0-9]{12}" /></td>
                <td>
                  <select v-model="b.isDefault" @change="selectDefault(draft.bankAccounts, i)">
                    <option :value="true">是</option>
                    <option :value="false">否</option>
                  </select>
                </td>
                <td><button type="button" class="op-btn danger" @click="draft.bankAccounts.splice(i, 1)">移除</button></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">6</span>
          <h4>合作结算信息</h4>
        </div>
        <div class="form-grid cols-3">
          <div class="form-item">
            <label>结算方式</label>
            <select v-model="draft.settlementMode" @change="changeSettlement">
              <option value="">请选择</option>
              <option v-for="m in choices(dicts, 'settlement_mode', draft.settlementMode)" :disabled="!m.enabled" :key="m.code" :value="m.code">{{ m.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>账期天数</label>
            <input :value="draft.settlementMode || draft.settlementDays ? draft.settlementDays : ''" readonly placeholder="随结算方式带出" />
          </div>
          <div class="form-item">
            <label>开票类型</label>
            <select v-model="draft.invoiceType">
              <option value="">请选择</option>
              <option v-for="t in choices(dicts, 'invoice_type', draft.invoiceType)" :disabled="!t.enabled" :key="t.code" :value="t.code">{{ t.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>税率</label>
            <select v-model="draft.taxRate">
              <option value="">请选择</option>
              <option v-for="r in choices(dicts, 'tax_rate', draft.taxRate)" :disabled="!r.enabled" :key="r.code" :value="r.code">{{ r.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>交付方式</label>
            <select v-model="draft.deliveryMode">
              <option value="">请选择</option>
              <option v-for="d in choices(dicts, 'delivery_mode', draft.deliveryMode)" :disabled="!d.enabled" :key="d.code" :value="d.code">{{ d.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>预估交期（天）</label>
            <input v-model.number="draft.leadTimeDays" type="number" min="0" max="365" />
          </div>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">7</span>
          <h4>资质证照（{{ draft.certificates.length }}）</h4>
          <button type="button" class="btn btn-soft btn-sm" style="margin-left: auto" :disabled="certUploading || busy" @click="addCert">
            ＋ 添加资质证照
          </button>
        </div>
        <div class="sub-table-wrap">
          <table class="sub-table">
            <thead>
              <tr>
                <th>证照类型<span v-if="draft.certificates.length" class="req">*</span></th><th>资质名称<span v-if="draft.certificates.length" class="req">*</span></th>
                <th>证件编号</th>
                <th style="width: 145px">有效期</th>
                <th style="width: 180px">附件上传</th>
                <th style="width: 60px">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!draft.certificates.length">
                <td colspan="6" class="sub-empty">暂无资质证照</td>
              </tr>
              <tr v-for="(cert, i) in draft.certificates" :key="cert.id">
                <td><select v-model="cert.certType" required>
                  <option value="">请选择</option>
                  <option v-for="o in choices(dicts, 'supplier_cert_type', cert.certType)" :key="o.code" :value="o.code" :disabled="!o.enabled">{{ o.label }}</option>
                </select></td>
                <td><input v-model.trim="cert.certName" required placeholder="如：营业执照" maxlength="80" /></td>
                <td><input v-model.trim="cert.certNo" placeholder="证件编号" maxlength="64" /></td>
                <td><input v-model="cert.expiresOn" type="date" /></td>
                <td>
                  <FileUpload v-model="cert.fileKey" purpose="supplier-cert" :disabled="busy || certUploading"
                    @uploading="certUploading = $event" @preview="openCertAttachment" />
                </td>
                <td><button type="button" class="op-btn danger" :disabled="certUploading" @click="draft.certificates.splice(i, 1)">移除</button></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">8</span>
          <h4>协议与备注</h4>
        </div>
        <div class="form-grid">
          <div class="form-item">
            <label>是否签署保密协议</label>
            <select v-model="draft.ndaSigned">
              <option :value="true">已签署</option>
              <option :value="false">未签署</option>
            </select>
          </div>
          <div class="form-item">
            <label>是否签署质量协议</label>
            <select v-model="draft.qaSigned">
              <option :value="true">已签署</option>
              <option :value="false">未签署</option>
            </select>
          </div>
          <div class="form-item span-2">
            <label>备注</label>
            <textarea v-model.trim="draft.remark" rows="2" maxlength="500" placeholder="可填写合作说明、返点政策等" />
          </div>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">9</span>
          <h4>系统自动生成字段（页面不录入）</h4>
        </div>
        <MasterAudit :item="current" />
      </section>

    </form>

    <template #footer>
      <span v-if="error" class="error" role="alert">{{ error }}</span>
      <span v-else class="dialog-footer-hint">{{ current ? `版本号 v${current.version}` : '可先保存为待审核，正式合作需填写简称、信用代码及有效报价' }}</span>
      <button type="button" class="btn" :disabled="busy || certUploading" @click="closeDialog">取消</button>
      <button type="submit" form="supplier-edit-form" class="btn btn-primary" :disabled="busy || certUploading">
        {{ busy ? '保存中…' : '保存' }}
      </button>
    </template>
  </EditorDialog>

  <EditorDialog
    v-if="dialogMode === 'offers' && Boolean(currentDetail)"
    size="lg"
    eyebrow="MODULE 04 · SUPPLIER OFFERS"
    :title="currentDetail ? `${currentDetail.supplier.shortName || currentDetail.supplier.name} · 可供应商品` : '可供应商品'"
    @close="closeDialog"
  >
    <div v-if="currentDetail" class="sub-table-wrap">
      <table class="sub-table">
        <thead>
          <tr>
            <th>商品名称</th>
            <th>商品编码</th>
            <th>供货单价</th>
            <th>报价单位</th>
            <th>供货周期</th>
            <th>到期时间</th>
            <th>状态</th>
            <th>备注</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!currentDetail.offers?.length">
            <td colspan="8" class="sub-empty">该供应商暂未录入可供应商品，可点击「编辑」进行补充</td>
          </tr>
          <tr v-for="o in currentDetail.offers" :key="o.id">
            <td><strong>{{ o.productName || `#${o.spuId}` }}</strong></td>
            <td class="muted">{{ o.productCode || '—' }}{{ o.skuId ? ' / ' + (o.skuCode || o.skuId) : '' }}</td>
            <td class="money">{{ formatPrice(o.supplyPrice) }}</td>
            <td>{{ label('product_unit', o.quoteUnit) }}</td>
            <td>{{ o.supplyCycleDays }} 天</td>
            <td class="muted">{{ o.validTo || '长期有效' }}</td>
            <td><span class="chip" :class="offerStatus(o) === '可供' ? 'chip-success' : 'chip-muted'">{{ offerStatus(o) }}</span></td>
            <td>{{ o.remark || '—' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <template #footer>
      <button type="button" class="btn btn-primary" @click="closeDialog">关闭</button>
    </template>
  </EditorDialog>

  <EditorDialog
    v-if="dialogMode === 'view' && Boolean(currentDetail)"
    size="xl"
    eyebrow="MODULE 04 · SUPPLIER DETAIL"
    :title="currentDetail ? `${currentDetail.supplier.name} · 供应商档案详情` : '供应商档案详情'"
    @close="closeDialog"
  >
    <template v-if="currentDetail">
      <nav class="tabs master-tabs" aria-label="详情分组">
        <button v-for="label in detailTabs" :key="label" type="button" class="tab"
          :class="{ 'is-active': detailTab === label }" :aria-pressed="detailTab === label"
          @click="detailTab = label">{{ label }}</button>
      </nav>
      <section v-if="detailTab === '基础信息'" class="form-section">
        <dl class="detail-kv cols-3">
          <div><dt>供应商全称</dt><dd>{{ currentDetail.supplier.name }}</dd></div>
          <div><dt>供应商简称</dt><dd>{{ currentDetail.supplier.shortName || '—' }}</dd></div>
          <div><dt>供应商编码</dt><dd>{{ currentDetail.supplier.supplierCode }}</dd></div>
          <div><dt>信用代码</dt><dd>{{ currentDetail.supplier.creditCode || '—' }}</dd></div>
          <div><dt>类型 / 等级</dt><dd>{{ [dictLabel(dicts, 'supplier_type', currentDetail.supplier.supplierType), dictLabel(dicts, 'supplier_level', currentDetail.supplier.supplierLevel)].filter(Boolean).join(' · ') || '—' }}</dd></div>
          <div><dt>所属行业 / 来源</dt><dd>{{ [dictLabel(dicts, 'supplier_industry', currentDetail.supplier.industry), dictLabel(dicts, 'supplier_source', currentDetail.supplier.sourceChannel)].filter(Boolean).join(' · ') || '—' }}</dd></div>
          <div><dt>主营供货品类</dt><dd>{{ currentDetail.supplier.mainCategoryName || '—' }}</dd></div>
          <div><dt>状态</dt><dd><span class="chip" :class="statusChipClass(currentDetail.supplier.cooperationStatus)">{{ label('supplier_status', currentDetail.supplier.cooperationStatus) }}</span></dd></div>
          <div class="full"><dt>注册 / 经营地址</dt><dd>{{ [currentDetail.supplier.registeredAddress, currentDetail.supplier.detailAddress].filter(Boolean).join(' ｜ ') || '—' }}</dd></div>
        </dl>
      </section>
      <section v-if="detailTab === '法人信息'" class="form-section">
        <dl class="detail-kv cols-3">
          <div><dt>法人信息</dt><dd>{{ [currentDetail.supplier.legalPerson, currentDetail.supplier.legalPhone].filter(Boolean).join(' / ') || '—' }}</dd></div>
        </dl>
      </section>
      <template v-if="detailTab === '可供应商品信息'">
        <section v-if="currentDetail.offers?.length" class="form-section">
          <div class="form-section-head">
            <h4>可供应商品明细（{{ currentDetail.offers.length }}）</h4>
          </div>
          <div class="sub-table-wrap">
            <table class="sub-table">
              <thead>
                <tr><th>商品名称</th><th>商品编码</th><th>供货单价</th><th>供货周期</th><th>到期时间</th><th>状态</th></tr>
              </thead>
              <tbody>
                <tr v-for="o in currentDetail.offers" :key="o.id">
                  <td><strong>{{ o.productName || `#${o.spuId}` }}</strong></td>
                  <td class="muted">{{ o.productCode || '—' }}{{ o.skuId ? ' / ' + (o.skuCode || o.skuId) : '' }}</td>
                  <td class="money">{{ formatPrice(o.supplyPrice) }}</td>
                  <td>{{ o.supplyCycleDays }} 天</td>
                  <td class="muted">{{ o.validTo || '长期' }}</td>
                  <td><span class="chip" :class="offerStatus(o) === '可供' ? 'chip-success' : 'chip-muted'">{{ offerStatus(o) }}</span></td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
        <p v-else class="empty-state">暂无可供应商品信息</p>
      </template>
      <template v-if="detailTab === '联系人'">
        <section v-if="currentDetail.contacts.length" class="form-section">
          <div class="form-section-head"><span class="sec-no">3</span><h4>联系人（{{ currentDetail.contacts.length }}）</h4></div>
          <div class="sub-table-wrap">
            <table class="sub-table">
              <thead><tr><th>姓名</th><th>类型</th><th>职位</th><th>手机号</th><th>邮箱</th><th>默认</th></tr></thead>
              <tbody>
                <tr v-for="c in currentDetail.contacts" :key="c.id">
                  <td><strong>{{ c.contactName }}</strong></td>
                  <td>{{ label('supplier_contact_type', c.contactType) }}</td>
                  <td>{{ c.position || '—' }}</td>
                  <td>{{ c.phone }}</td>
                  <td>{{ c.email || '—' }}</td>
                  <td>{{ c.isDefault ? '是' : '否' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
        <p v-else class="empty-state">暂无联系人</p>
      </template>
      <template v-if="detailTab === '银行账户'">
        <section v-if="currentDetail.bankAccounts.length" class="form-section">
          <div class="form-section-head"><span class="sec-no">4</span><h4>对公银行账户（{{ currentDetail.bankAccounts.length }}）</h4></div>
          <div class="sub-table-wrap">
            <table class="sub-table">
              <thead><tr><th>账户名称</th><th>开户行</th><th>开户支行</th><th>银行账号</th><th>联行号</th><th>默认</th></tr></thead>
              <tbody>
                <tr v-for="b in currentDetail.bankAccounts" :key="b.id">
                  <td><strong>{{ b.accountName }}</strong></td>
                  <td>{{ b.bankName }}</td>
                  <td>{{ b.branchName || '—' }}</td>
                  <td>{{ b.accountNo }}</td>
                  <td>{{ b.cnapsCode || '—' }}</td>
                  <td>{{ b.isDefault ? '是' : '否' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
        <p v-else class="empty-state">暂无银行账户</p>
      </template>
      <section v-if="detailTab === '合作结算信息'" class="form-section">
        <dl class="detail-kv cols-3">
          <div><dt>结算与账期</dt><dd>{{ label('settlement_mode', currentDetail.supplier.settlementMode) }}{{ currentDetail.supplier.settlementMode ? ' · ' + currentDetail.supplier.settlementDays + ' 天' : '' }}</dd></div>
          <div><dt>开票与税率</dt><dd>{{ [dictLabel(dicts, 'invoice_type', currentDetail.supplier.invoiceType), dictLabel(dicts, 'tax_rate', currentDetail.supplier.taxRate)].filter(Boolean).join(' · ') || '—' }}</dd></div>
          <div><dt>交付与交期</dt><dd>{{ dictLabel(dicts, 'delivery_mode', currentDetail.supplier.deliveryMode) || '—' }}{{ currentDetail.supplier.leadTimeDays !== null ? ` · ${currentDetail.supplier.leadTimeDays} 天` : '' }}</dd></div>
        </dl>
      </section>
      <template v-if="detailTab === '资质证照'">
        <section v-if="currentDetail.certificates.length" class="form-section">
          <div class="form-section-head"><span class="sec-no">5</span><h4>资质证照（{{ currentDetail.certificates.length }}）</h4></div>
          <div class="sub-table-wrap">
            <table class="sub-table">
              <thead><tr><th>证照类型</th><th>资质名称</th><th>证件编号</th><th>有效期</th><th>附件</th></tr></thead>
              <tbody>
                <tr v-for="cert in currentDetail.certificates" :key="cert.id">
                  <td>{{ label('supplier_cert_type', cert.certType) }}</td><td><strong>{{ cert.certName || '—' }}</strong></td>
                  <td>{{ cert.certNo || '—' }}</td>
                  <td>{{ cert.expiresOn || '长期' }}</td>
                  <td>
                    <button
                      v-if="cert.fileKey && cert.fileKey.startsWith('file:')"
                      type="button"
                      class="link-btn"
                      @click="openCertAttachment(cert.fileKey)"
                    >
                      查看附件 →
                    </button>
                    <span v-else class="muted">未上传</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
        <p v-else class="empty-state">暂无资质证照</p>
      </template>
      <section v-if="detailTab === '协议与备注'" class="form-section">
        <dl class="detail-kv cols-3">
          <div><dt>协议签署</dt><dd>保密协议：{{ currentDetail.supplier.ndaSigned ? '已签署' : '未签署' }} · 质量协议：{{ currentDetail.supplier.qaSigned ? '已签署' : '未签署' }}</dd></div>
          <div class="full"><dt>备注</dt><dd>{{ currentDetail.supplier.remark || '—' }}</dd></div>
        </dl>
      </section>
      <section v-if="detailTab === '系统自动生成字段'" class="form-section">
        <MasterAudit :item="current" />
      </section>
      <RelatedProducts v-if="current && detailTab === '平台关联商品'" :supplier-id="current.id" />
    </template>
    <template #footer>
      <span v-if="error" class="error" role="alert">{{ error }}</span>
      <button type="button" class="btn" @click="closeDialog">关闭</button>
      <button v-if="current && can('suppliers.edit')" type="button" class="btn btn-primary"
        :disabled="busy" @click="openEdit(current)">编辑此记录</button>
    </template>
  </EditorDialog>

  <EditorDialog
    v-if="dialogMode === 'delete' && Boolean(current)"
    size="sm"
    title="确认删除供应商"
    @close="closeDialog"
  >
    <p v-if="current">
      确认逻辑删除供应商「<strong>{{ current.name }}</strong>」（<code>{{ current.supplierCode }}</code>）吗？若已关联采购发货单将被系统拦截。
    </p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <template #footer>
      <button type="button" class="btn" :disabled="busy || certUploading" @click="closeDialog">取消</button>
      <button type="button" class="btn btn-danger" :disabled="busy" @click="confirmDelete">确认删除</button>
    </template>
  </EditorDialog>
</template>
