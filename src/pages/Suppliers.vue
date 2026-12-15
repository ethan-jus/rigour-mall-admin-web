<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import {
  cooperationStatusLabels,
  deleteSupplier,
  deliveryModes,
  getSupplierDetail,
  invoiceTypes,
  listSuppliers,
  saveSupplier,
  settlementModes,
  supplierLevels,
  supplierSummary,
  supplierTypes,
  taxRates,
  updateSupplierStatus,
  type CooperationStatus,
  type SupplierDetail,
  type SupplierDraft,
  type SupplierFilters,
  type SupplierItem,
  type SupplierSummary,
} from '../api/suppliers'
import { when, type Page } from '../api/system'
import { can } from '../router'
import { useTask } from '../task'
import PageTitle from '../components/PageTitle.vue'
import StatStrip from '../components/StatStrip.vue'
import Pager from '../components/Pager.vue'
import EditorDialog from '../components/EditorDialog.vue'

const { run, error, notice, busy } = useTask()

const emptyFilters: SupplierFilters = {
  keyword: '',
  supplierType: '',
  cooperationStatus: '',
  supplierLevel: '',
  enabled: '',
}
const filters = reactive<SupplierFilters>({ ...emptyFilters })
const applied = ref<SupplierFilters>({ ...emptyFilters })
const data = ref<Page<SupplierItem>>({ items: [], page: 1, size: 20, total: 0 })
const summary = ref<SupplierSummary>()

const dialogMode = ref<'closed' | 'view' | 'edit' | 'delete'>('closed')
const current = ref<SupplierItem>()
const currentDetail = ref<SupplierDetail>()

function emptyDraft(): SupplierDraft {
  return {
    supplierCode: '',
    name: '',
    shortName: '',
    supplierType: '生产制造商',
    supplierLevel: '普通供应商',
    industry: '体育用品制造',
    mainCategoryName: '',
    sourceChannel: '平台招商',
    cooperationStatus: 'COOPERATING',
    enabled: true,
    creditCode: '',
    registeredAddress: '',
    detailAddress: '',
    legalPerson: '',
    legalPhone: '',
    settlementMode: '月结 30 天',
    settlementDays: 30,
    invoiceType: '增值税专用发票',
    taxRate: '13%',
    deliveryMode: '供应商送货',
    leadTimeDays: 7,
    ndaSigned: false,
    qaSigned: false,
    remark: '',
    contacts: [{ contactName: '', contactType: '业务联系人', phone: '', email: '', position: '', isDefault: true }],
    bankAccounts: [],
    certificates: [],
  }
}

const draft = reactive<SupplierDraft>(emptyDraft())

const cards = computed(() => [
  { label: '供应商数量', value: summary.value?.total, unit: '家', tone: 'violet', icon: '◈', foot: '全部建档供应商' },
  { label: '合作中供应商数', value: summary.value?.cooperating, unit: '家', tone: 'green', icon: '↗', foot: '启用且正常合作' },
  { label: '停用 / 停止合作', value: summary.value?.stopped, unit: '家', tone: 'orange', icon: '○', foot: '不可新增商品关联' },
])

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
  current.value = undefined
  currentDetail.value = undefined
  Object.assign(draft, emptyDraft())
  error.value = ''
  dialogMode.value = 'edit'
}

function openEdit(item: SupplierItem) {
  void run(async () => {
    const detail = await getSupplierDetail(item.id)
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
        contactName: c.contactName,
        contactType: c.contactType || '业务联系人',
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
        certType: cert.certType || 'LICENSE',
        certName: cert.certName || '',
        certNo: cert.certNo || '',
        fileKey: cert.fileKey || '',
        expiresOn: cert.expiresOn || '',
      })),
    })
    error.value = ''
    dialogMode.value = 'edit'
  })
}

function openView(item: SupplierItem) {
  void run(async () => {
    currentDetail.value = await getSupplierDetail(item.id)
    current.value = currentDetail.value.supplier
    dialogMode.value = 'view'
  })
}

function openDelete(item: SupplierItem) {
  current.value = item
  error.value = ''
  dialogMode.value = 'delete'
}

function closeDialog() {
  if (busy.value) return
  dialogMode.value = 'closed'
  current.value = undefined
  currentDetail.value = undefined
  error.value = ''
}

function addContact() {
  draft.contacts.push({
    contactName: '',
    contactType: '业务联系人',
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
    certType: 'LICENSE',
    certName: '营业执照',
    certNo: '',
    fileKey: '',
    expiresOn: '',
  })
}

function submitEdit() {
  const editing = current.value
  void run(async () => {
    await saveSupplier(draft, editing)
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

onMounted(() => run(() => load()))
</script>

<template>
  <PageTitle
    eyebrow="MODULE 04 · SUPPLIER MANAGEMENT"
    description="供应商全生命周期档案——基础信息、法人、联系人、银行账户、结算与资质证照；启用后可在品类与商品主档中关联。"
  />
  <StatStrip :cards="cards" />

  <section v-if="can('suppliers.create')" class="panel supply-operations">
    <div class="supply-actions">
      <button class="btn btn-primary" :disabled="busy" @click="openCreate">＋ 新增供应商</button>
    </div>
  </section>

  <form class="panel filter-panel" @submit.prevent="run(() => load(1, true))">
    <div class="filter-row">
      <label class="field">
        <span>供应商名称 / 编码</span>
        <input v-model.trim="filters.keyword" placeholder="全称、简称、编码或法人" maxlength="80" />
      </label>
      <label class="field">
        <span>供应商类型</span>
        <select v-model="filters.supplierType">
          <option value="">全部类型</option>
          <option v-for="t in supplierTypes" :key="t" :value="t">{{ t }}</option>
        </select>
      </label>
      <label class="field">
        <span>合作状态</span>
        <select v-model="filters.cooperationStatus">
          <option value="">全部状态</option>
          <option value="COOPERATING">合作中</option>
          <option value="PENDING_REVIEW">待审核</option>
          <option value="PAUSED">暂停合作</option>
          <option value="TERMINATED">停止合作</option>
        </select>
      </label>
      <label class="field">
        <span>供应商等级</span>
        <select v-model="filters.supplierLevel">
          <option value="">全部等级</option>
          <option v-for="lv in supplierLevels" :key="lv" :value="lv">{{ lv }}</option>
        </select>
      </label>
      <label class="field">
        <span>启用状态</span>
        <select v-model="filters.enabled">
          <option value="">全部</option>
          <option value="true">启用</option>
          <option value="false">停用</option>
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
      <table class="data-table">
        <thead>
          <tr>
            <th>序号</th>
            <th>供应商名称</th>
            <th>供应商编码</th>
            <th>类型 / 等级</th>
            <th>主营品类</th>
            <th>法人 / 电话</th>
            <th>结算 / 账期</th>
            <th>合作状态</th>
            <th>启用</th>
            <th>更新时间</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!data.items.length">
            <td colspan="11" class="empty">暂无符合条件的供应商档案</td>
          </tr>
          <tr v-for="(item, idx) in data.items" :key="item.id">
            <td>{{ (data.page - 1) * data.size + idx + 1 }}</td>
            <td>
              <strong>{{ item.shortName || item.name }}</strong>
              <small v-if="item.shortName && item.shortName !== item.name" class="muted">{{ item.name }}</small>
            </td>
            <td><code>{{ item.supplierCode }}</code></td>
            <td>
              <div>{{ item.supplierType || '—' }}</div>
              <small class="muted">{{ item.supplierLevel || '—' }}</small>
            </td>
            <td>{{ item.mainCategoryName || '—' }}</td>
            <td>
              <div>{{ item.legalPerson || '—' }}</div>
              <small class="muted">{{ item.legalPhone || '' }}</small>
            </td>
            <td>
              <div>{{ item.settlementMode || '—' }}</div>
              <small class="muted">{{ item.settlementDays }} 天</small>
            </td>
            <td>
              <span class="badge" :class="item.cooperationStatus === 'COOPERATING' ? 'ok' : 'warn'">
                {{ cooperationStatusLabels[item.cooperationStatus] }}
              </span>
            </td>
            <td>
              <span class="badge" :class="item.enabled ? 'ok' : 'muted'">
                {{ item.enabled ? '启用' : '停用' }}
              </span>
            </td>
            <td>{{ when(item.updatedAt) }}</td>
            <td class="actions">
              <button class="btn btn-sm" :disabled="busy" @click="openView(item)">查看</button>
              <button v-if="can('suppliers.edit')" class="btn btn-sm" :disabled="busy" @click="openEdit(item)">编辑</button>
              <button v-if="can('suppliers.status')" class="btn btn-sm" :disabled="busy" @click="toggleEnabled(item)">
                {{ item.enabled ? '停用' : '启用' }}
              </button>
              <button v-if="can('suppliers.delete')" class="btn btn-sm danger" :disabled="busy" @click="openDelete(item)">
                删除
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <Pager :page="data.page" :size="data.size" :total="data.total" @change="(p) => run(() => load(p))" />
  </section>

  <EditorDialog
    v-if="dialogMode === 'edit'"
    size="lg"
    :title="current ? '编辑供应商档案' : '新增供应商档案'"
    @close="closeDialog"
  >
    <form class="form-stack" @submit.prevent="submitEdit">
      <div class="form-grid">
        <label class="field">
          <span>供应商全称 *</span>
          <input v-model.trim="draft.name" required maxlength="128" placeholder="企业营业执照全称" />
        </label>
        <label class="field">
          <span>供应商简称</span>
          <input v-model.trim="draft.shortName" maxlength="64" placeholder="便于后台展示的简称" />
        </label>
      </div>
      <div class="form-grid">
        <label class="field">
          <span>供应商编码</span>
          <input
            v-model.trim="draft.supplierCode"
            :disabled="Boolean(current)"
            maxlength="64"
            placeholder="留空自动生成（如 SUP000001）"
          />
        </label>
        <label class="field">
          <span>统一社会信用代码</span>
          <input v-model.trim="draft.creditCode" maxlength="64" placeholder="18 位统一社会信用代码" />
        </label>
      </div>
      <div class="form-grid">
        <label class="field">
          <span>供应商类型</span>
          <select v-model="draft.supplierType">
            <option value="">请选择</option>
            <option v-for="t in supplierTypes" :key="t" :value="t">{{ t }}</option>
          </select>
        </label>
        <label class="field">
          <span>供应商等级</span>
          <select v-model="draft.supplierLevel">
            <option value="">请选择</option>
            <option v-for="lv in supplierLevels" :key="lv" :value="lv">{{ lv }}</option>
          </select>
        </label>
      </div>
      <div class="form-grid">
        <label class="field">
          <span>主营供货品类</span>
          <input v-model.trim="draft.mainCategoryName" maxlength="80" placeholder="如：赛事级台呢、鹰眼设备" />
        </label>
        <label class="field">
          <span>合作状态</span>
          <select v-model="draft.cooperationStatus">
            <option value="COOPERATING">合作中</option>
            <option value="PENDING_REVIEW">待审核</option>
            <option value="PAUSED">暂停合作</option>
            <option value="TERMINATED">停止合作</option>
          </select>
        </label>
      </div>
      <div class="form-grid">
        <label class="field">
          <span>法人姓名</span>
          <input v-model.trim="draft.legalPerson" maxlength="80" />
        </label>
        <label class="field">
          <span>法人联系电话</span>
          <input v-model.trim="draft.legalPhone" maxlength="24" />
        </label>
      </div>
      <div class="form-grid">
        <label class="field">
          <span>实际经营地址</span>
          <input v-model.trim="draft.detailAddress" maxlength="255" />
        </label>
        <label class="field">
          <span>注册地址</span>
          <input v-model.trim="draft.registeredAddress" maxlength="255" />
        </label>
      </div>
      <div class="form-grid">
        <label class="field">
          <span>结算方式</span>
          <select v-model="draft.settlementMode">
            <option value="">请选择</option>
            <option v-for="m in settlementModes" :key="m" :value="m">{{ m }}</option>
          </select>
        </label>
        <label class="field">
          <span>账期天数</span>
          <input v-model.number="draft.settlementDays" type="number" min="0" max="3650" />
        </label>
      </div>
      <div class="form-grid">
        <label class="field">
          <span>开票类型</span>
          <select v-model="draft.invoiceType">
            <option value="">请选择</option>
            <option v-for="t in invoiceTypes" :key="t" :value="t">{{ t }}</option>
          </select>
        </label>
        <label class="field">
          <span>默认税率</span>
          <select v-model="draft.taxRate">
            <option value="">请选择</option>
            <option v-for="r in taxRates" :key="r" :value="r">{{ r }}</option>
          </select>
        </label>
      </div>
      <div class="form-grid">
        <label class="field">
          <span>交付方式</span>
          <select v-model="draft.deliveryMode">
            <option value="">请选择</option>
            <option v-for="d in deliveryModes" :key="d" :value="d">{{ d }}</option>
          </select>
        </label>
        <label class="field">
          <span>预估交期（天）</span>
          <input v-model.number="draft.leadTimeDays" type="number" min="0" max="365" />
        </label>
      </div>
      <div class="form-grid">
        <label class="field"><span><input v-model="draft.ndaSigned" type="checkbox" /> 已签署保密协议</span></label>
        <label class="field"><span><input v-model="draft.qaSigned" type="checkbox" /> 已签署质量协议</span></label>
      </div>

      <section class="sub-block">
        <div class="panel-heading">
          <strong>联系人（{{ draft.contacts.length }}）</strong>
          <button type="button" class="btn btn-sm" @click="addContact">＋ 添加联系人</button>
        </div>
        <div v-for="(c, i) in draft.contacts" :key="i" class="form-grid">
          <input v-model.trim="c.contactName" placeholder="联系人姓名" maxlength="80" />
          <input v-model.trim="c.phone" placeholder="手机号" maxlength="24" />
          <input v-model.trim="c.email" placeholder="邮箱（可选）" maxlength="128" />
          <button type="button" class="btn btn-sm danger" @click="draft.contacts.splice(i, 1)">移除</button>
        </div>
      </section>

      <section class="sub-block">
        <div class="panel-heading">
          <strong>对公银行账户（{{ draft.bankAccounts.length }}）</strong>
          <button type="button" class="btn btn-sm" @click="addBank">＋ 添加银行账户</button>
        </div>
        <div v-for="(b, i) in draft.bankAccounts" :key="i" class="form-grid">
          <input v-model.trim="b.accountName" placeholder="开户名称" maxlength="128" />
          <input v-model.trim="b.bankName" placeholder="开户银行" maxlength="128" />
          <input v-model.trim="b.accountNo" placeholder="银行账号" maxlength="64" />
          <button type="button" class="btn btn-sm danger" @click="draft.bankAccounts.splice(i, 1)">移除</button>
        </div>
      </section>

      <section class="sub-block">
        <div class="panel-heading">
          <strong>资质证照（{{ draft.certificates.length }}）</strong>
          <button type="button" class="btn btn-sm" @click="addCert">＋ 添加证照</button>
        </div>
        <div v-for="(cert, i) in draft.certificates" :key="i" class="form-grid">
          <input v-model.trim="cert.certName" placeholder="证照名称（如营业执照）" maxlength="80" />
          <input v-model.trim="cert.certNo" placeholder="证件编号" maxlength="64" />
          <input v-model="cert.expiresOn" type="date" />
          <button type="button" class="btn btn-sm danger" @click="draft.certificates.splice(i, 1)">移除</button>
        </div>
      </section>

      <label class="field">
        <span>备注说明</span>
        <textarea v-model.trim="draft.remark" rows="2" maxlength="500" />
      </label>

      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <div class="form-actions">
        <button type="button" class="btn" :disabled="busy" @click="closeDialog">取消</button>
        <button type="submit" class="btn btn-primary" :disabled="busy">{{ busy ? '保存中…' : '保存' }}</button>
      </div>
    </form>
  </EditorDialog>

  <EditorDialog v-if="dialogMode === 'view' && Boolean(currentDetail)" size="lg" title="供应商档案详情" @close="closeDialog">
    <template v-if="currentDetail">
      <dl class="detail-grid">
        <div><dt>供应商全称</dt><dd>{{ currentDetail.supplier.name }}</dd></div>
        <div><dt>供应商简称</dt><dd>{{ currentDetail.supplier.shortName || '—' }}</dd></div>
        <div><dt>供应商编码</dt><dd><code>{{ currentDetail.supplier.supplierCode }}</code></dd></div>
        <div><dt>信用代码</dt><dd>{{ currentDetail.supplier.creditCode || '—' }}</dd></div>
        <div><dt>类型 / 等级</dt><dd>{{ [currentDetail.supplier.supplierType, currentDetail.supplier.supplierLevel].filter(Boolean).join(' · ') || '—' }}</dd></div>
        <div><dt>主营品类</dt><dd>{{ currentDetail.supplier.mainCategoryName || '—' }}</dd></div>
        <div><dt>法人信息</dt><dd>{{ [currentDetail.supplier.legalPerson, currentDetail.supplier.legalPhone].filter(Boolean).join(' / ') || '—' }}</dd></div>
        <div><dt>结算与账期</dt><dd>{{ currentDetail.supplier.settlementMode || '—' }}（{{ currentDetail.supplier.settlementDays }} 天）</dd></div>
        <div><dt>合作状态</dt><dd>{{ cooperationStatusLabels[currentDetail.supplier.cooperationStatus] }}</dd></div>
        <div><dt>协议签署</dt><dd>保密协议：{{ currentDetail.supplier.ndaSigned ? '已签' : '未签' }} · 质量协议：{{ currentDetail.supplier.qaSigned ? '已签' : '未签' }}</dd></div>
        <div class="full"><dt>经营地址</dt><dd>{{ currentDetail.supplier.detailAddress || '—' }}</dd></div>
      </dl>
      <p v-if="currentDetail.contacts.length">
        <strong>联系人：</strong>
        {{ currentDetail.contacts.map((c) => `${c.contactName}（${c.phone}）`).join('；') }}
      </p>
      <p v-if="currentDetail.bankAccounts.length">
        <strong>对公账户：</strong>
        {{ currentDetail.bankAccounts.map((b) => `${b.bankName} ${b.accountNo}`).join('；') }}
      </p>
      <p v-if="currentDetail.certificates.length">
        <strong>资质证照：</strong>
        {{ currentDetail.certificates.map((c) => `${c.certName || c.certType} ${c.certNo || ''}`).join('；') }}
      </p>
    </template>
    <div class="form-actions">
      <button type="button" class="btn btn-primary" @click="closeDialog">关闭</button>
    </div>
  </EditorDialog>

  <EditorDialog v-if="dialogMode === 'delete' && Boolean(current)" size="sm" title="确认删除供应商" @close="closeDialog">
    <p v-if="current">确认逻辑删除供应商「<strong>{{ current.name }}</strong>」（<code>{{ current.supplierCode }}</code>）吗？</p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div class="form-actions">
      <button type="button" class="btn" :disabled="busy" @click="closeDialog">取消</button>
      <button type="button" class="btn danger" :disabled="busy" @click="confirmDelete">确认删除</button>
    </div>
  </EditorDialog>
</template>
