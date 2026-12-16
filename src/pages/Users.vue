<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { clubOptions, type ClubOption } from '../api/clubs'
import { loadDicts, type DictMap } from '../api/dicts'
import { when, type Page } from '../api/system'
import {
  exportUsers,
  getUserDetail,
  listUsers,
  updateUser,
  updateUserStatus,
  userDictCodes,
  userSummary,
  type UserDetail,
  type UserDraft,
  type UserFilters,
  type UserItem,
  type UserStatus,
  type UserSummary,
} from '../api/users'
import { can } from '../router'
import { useTask } from '../task'
import PageTitle from '../components/PageTitle.vue'
import StatStrip from '../components/StatStrip.vue'
import Pager from '../components/Pager.vue'
import MemberRecords from '../components/MemberRecords.vue'
import EditorDialog from '../components/EditorDialog.vue'

const { run, error, notice, busy } = useTask()

const emptyFilters: UserFilters = {
  keyword: '',
  clubId: '',
  status: '',
  regStart: '',
  regEnd: '',
}
const filters = reactive<UserFilters>({ ...emptyFilters })
const applied = ref<UserFilters>({ ...emptyFilters })
const data = ref<Page<UserItem>>({ items: [], page: 1, size: 20, total: 0 })
const summary = ref<UserSummary>()
const clubs = ref<ClubOption[]>([])
const dicts = ref<DictMap>({})

type DetailTab = 'basic' | 'browse' | 'paid' | 'account' | 'after' | 'invoice'
const dialogMode = ref<'closed' | 'view' | 'edit'>('closed')
const detailTab = ref<DetailTab>('basic')
const current = ref<UserItem>()
const currentDetail = ref<UserDetail>()

const statusOptions = computed(() => dicts.value.user_status ?? [])
const statusLabelMap = computed(() => {
  const map = new Map<string, string>()
  for (const item of statusOptions.value) map.set(item.code, item.label)
  return map
})

function statusLabel(code: UserStatus): string {
  return statusLabelMap.value.get(code) || code
}

const draft = reactive<UserDraft>({
  displayName: '',
  primaryClubId: '',
  status: 'ACTIVE',
  remark: '',
})

function formatMoney(val: number | null | undefined): string {
  const n = Number(val ?? 0)
  return '¥' + (Number.isFinite(n) ? n : 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

const cards = computed(() => [
  { label: '用户总数', value: summary.value?.totalUsers, unit: '人', tone: 'violet', icon: '◉', foot: '商城已注册用户' },
  { label: '近 30 天活跃', value: summary.value?.activeLast30Days, unit: '人', tone: 'cyan', icon: '↗', foot: '有浏览或有效下单记录' },
  { label: '账期未付金额', value: summary.value ? Number(summary.value.accountUnpaidAmount) : undefined, unit: '元', tone: 'orange', icon: '¥', foot: '含部分收款账期订单' },
  { label: '待处理售后', value: summary.value?.pendingAfterSales, unit: '单', tone: 'red', icon: '◇', foot: '需优先响应处理' },
])

async function refreshReferences() {
  const [dictMap, clubList] = await Promise.all([
    loadDicts(userDictCodes),
    clubOptions(),
  ])
  dicts.value = dictMap
  clubs.value = clubList
}

async function load(page = 1, updateFilters = false) {
  const params = { ...(updateFilters ? filters : applied.value) }
  const [rows, totals] = await Promise.all([
    listUsers(params, page, data.value.size),
    userSummary(),
  ])
  // 状态或归属变更可能使筛选结果的末页消失，只回查一次新的末页。
  const last = Math.max(1, Math.ceil(rows.total / rows.size))
  data.value = page > last ? await listUsers(params, last, rows.size) : rows
  summary.value = totals
  applied.value = params
}

function reset() {
  Object.assign(filters, emptyFilters)
  void run(() => load(1, true))
}

function openView(item: UserItem, tab: DetailTab = 'basic') {
  void run(async () => {
    currentDetail.value = await getUserDetail(item.id)
    current.value = currentDetail.value.user
    detailTab.value = tab
    dialogMode.value = 'view'
  })
}

function openEdit(item: UserItem) {
  void run(async () => {
    await refreshReferences()
    const detail = await getUserDetail(item.id)
    const u = detail.user
    current.value = u
    currentDetail.value = detail
    Object.assign(draft, {
      displayName: u.displayName || '',
      primaryClubId: u.primaryClubId || '',
      status: u.status,
      remark: u.remark || '',
    })
    error.value = ''
    dialogMode.value = 'edit'
  })
}

function closeDialog() {
  if (busy.value) return
  dialogMode.value = 'closed'
  current.value = undefined
  currentDetail.value = undefined
  error.value = ''
}

function confirmFreeze(item: UserItem) {
  return window.confirm('确认冻结「' + (item.displayName || item.userNo) + '」？冻结后该用户将无法提交新订单。')
}

function submitEdit() {
  const editing = current.value
  if (!editing || (editing.status === 'ACTIVE' && draft.status === 'FROZEN' && !confirmFreeze(editing))) return
  void run(async () => {
    await updateUser(draft, editing)
    dialogMode.value = 'closed'
    current.value = undefined
    await load(data.value.page)
  }, '用户信息已更新')
}

function toggleFreeze(item: UserItem) {
  if (item.status === 'ACTIVE' && !confirmFreeze(item)) return
  const next: UserStatus = item.status === 'ACTIVE' ? 'FROZEN' : 'ACTIVE'
  void run(async () => {
    await updateUserStatus(item, next)
    await load(data.value.page)
  }, next === 'FROZEN' ? '用户已冻结' : '用户已恢复正常')
}

const exportFormat = ref<'xlsx' | 'csv'>('xlsx')
function handleExport() {
  void run(() => exportUsers(applied.value, exportFormat.value), '用户列表已开始下载')
}

onMounted(() =>
  run(async () => {
    await Promise.all([refreshReferences(), load()])
  }),
)
</script>

<template>
  <PageTitle
    eyebrow="MODULE 02 · USER MANAGEMENT"
    description="查看商城用户档案、浏览记录、已购订单、账期账款、售后和开票记录。"
  />
  <StatStrip :cards="cards" />

  <section class="panel supply-operations">
    <div class="supply-actions">
      <template v-if="can('users.export')">
        <select v-model="exportFormat" class="btn" aria-label="用户导出格式" :disabled="busy">
          <option value="xlsx">Excel</option>
          <option value="csv">CSV</option>
        </select>
        <button class="btn" :disabled="busy" @click="handleExport">⇩ 导出用户数据</button>
      </template>
      <button class="btn btn-soft" title="重新查询商城已有用户，不会从小程序拉取新账号" :disabled="busy" @click="run(async () => { await refreshReferences(); await load(1, true) }, '已刷新商城用户数据')">
        ⟳ 刷新用户数据
      </button>
    </div>
  </section>

  <form class="panel filter-panel" @submit.prevent="run(() => load(1, true))">
    <div class="filter-row">
      <label class="field">
        <span>用户姓名 / 手机号</span>
        <input v-model.trim="filters.keyword" placeholder="请输入姓名、手机号或编号" maxlength="80" />
      </label>
      <label class="field">
        <span>所属俱乐部</span>
        <select v-model="filters.clubId">
          <option value="">全部俱乐部</option>
          <option v-for="c in clubs" :key="c.id" :value="c.id">{{ c.name }}（{{ c.clubCode }}）</option>
        </select>
      </label>
      <label class="field">
        <span>用户状态</span>
        <select v-model="filters.status">
          <option value="">全部状态</option>
          <option v-for="s in statusOptions" :key="s.code" :value="s.code">{{ s.label }}</option>
        </select>
      </label>
      <label class="field">
        <span>注册开始时间</span>
        <input v-model="filters.regStart" type="date" :max="filters.regEnd || undefined" />
      </label>
      <label class="field">
        <span>注册结束时间</span>
        <input v-model="filters.regEnd" type="date" :min="filters.regStart || undefined" />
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
      <h2>用户档案清单</h2>
      <div class="right">
        <span class="count-badge">共 {{ data.total }} 人</span>
      </div>
    </div>

    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>序号</th>
            <th>用户名字</th>
            <th>手机号</th>
            <th>浏览商品</th>
            <th>下单商品总数</th>
            <th>所属俱乐部</th>
            <th>已购金额</th>
            <th>已购订单数</th>
            <th>账期订单数</th>
            <th>账期未付金额</th>
            <th>售后数量</th>
            <th>申请开票数量</th>
            <th>状态</th>
            <th class="op-cell">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!data.items.length">
            <td colspan="14" class="empty-state">
              <span class="empty-icon">◉</span>
              暂无符合条件的用户记录
            </td>
          </tr>
          <tr v-for="(item, idx) in data.items" :key="item.id">
            <td class="idx">{{ (data.page - 1) * data.size + idx + 1 }}</td>
            <td>
              <strong class="strong">{{ item.displayName || '未命名用户' }}</strong>
              <span class="cell-sub">{{ item.userNo }}</span>
            </td>
            <td class="muted">{{ item.verifiedPhone || '未绑定' }}</td>
            <td>
              {{ item.browseCount }} 次
              <button type="button" class="link-btn" :disabled="busy" @click="openView(item, 'browse')">查看</button>
            </td>
            <td><strong>{{ item.orderGoodsCount }}</strong> 件</td>
            <td>
              <div>{{ item.clubName || '个人用户' }}</div>
              <span class="cell-sub">{{ item.primaryClubId ? '手动指定' : item.clubName ? '自动匹配' : '暂未绑定俱乐部' }}</span>
            </td>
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
            <td>
              <span class="chip" :class="item.status === 'ACTIVE' ? 'chip-success' : 'chip-danger'">
                {{ statusLabel(item.status) }}
              </span>
            </td>
            <td class="op-cell">
              <div class="op-group">
                <button class="op-btn" :disabled="busy" @click="openView(item, 'basic')">查看</button>
                <button v-if="can('users.edit')" class="op-btn" :disabled="busy" @click="openEdit(item)">编辑</button>
                <button
                  v-if="can('users.status')"
                  class="op-btn"
                  :class="{ danger: item.status === 'ACTIVE' }"
                  :disabled="busy"
                  @click="toggleFreeze(item)"
                >
                  {{ item.status === 'ACTIVE' ? '冻结' : '解冻' }}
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
    v-if="dialogMode === 'edit' && Boolean(current)"
    size="lg"
    eyebrow="MODULE 02 · USER FORM"
    title="编辑用户信息"
    description="手动指定的俱乐部优先展示。自动匹配优先取最近有效订单，其次取当前采购身份。更改档案归属不会授予采购权限。"
    @close="closeDialog"
  >
    <form v-if="current" id="user-edit-form" @submit.prevent="submitEdit">
      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">1</span>
          <h4>基础信息</h4>
        </div>
        <div class="form-grid">
          <div class="form-item">
            <label>用户名字</label>
            <input v-model.trim="draft.displayName" maxlength="128" placeholder="请输入用户姓名或昵称" />
          </div>
          <div class="form-item">
            <label>手机号（只读，换号需本人核验）</label>
            <input :value="current.verifiedPhone || '未绑定'" readonly />
          </div>
          <div class="form-item">
            <label>所属俱乐部</label>
            <select v-model="draft.primaryClubId">
              <option value="">自动匹配{{ !current.primaryClubId && current.clubName ? '（' + current.clubName + '）' : '' }}</option>
              <option v-if="current.primaryClubId && !clubs.some(c => c.id === current?.primaryClubId)" :value="current.primaryClubId" disabled>{{ current.clubName || '原俱乐部' }}（已停用）</option>
              <option v-for="c in clubs" :key="c.id" :value="c.id">{{ c.name }}（{{ c.clubCode }}）</option>
            </select>
          </div>
          <div class="form-item">
            <label>用户状态</label>
            <select v-model="draft.status" :disabled="!can('users.status')">
              <option v-for="s in statusOptions" :key="s.code" :value="s.code">{{ s.label }}</option>
            </select>
          </div>
          <div class="form-item">
            <label>来源渠道</label>
            <input :value="current.sourceChannel || '—'" readonly />
          </div>
          <div class="form-item">
            <label>注册时间</label>
            <input :value="when(current.createdAt)" readonly />
          </div>
          <div class="form-item span-2">
            <label>最后登录时间</label>
            <input :value="current.lastLoginAt ? when(current.lastLoginAt) : '暂无登录记录'" readonly />
          </div>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">2</span>
          <h4>备注</h4>
        </div>
        <div class="form-item">
          <label>用户备注（选填）</label>
          <textarea v-model.trim="draft.remark" rows="3" maxlength="500" placeholder="可填写客服跟进说明或身份备注" />
        </div>
      </section>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
    </form>

    <template #footer>
      <span class="dialog-footer-hint">用户编号：{{ current?.userNo }} · v{{ current?.version }}</span>
      <button type="button" class="btn" :disabled="busy" @click="closeDialog">取消</button>
      <button type="submit" form="user-edit-form" class="btn btn-primary" :disabled="busy">
        {{ busy ? '保存中…' : '保存' }}
      </button>
    </template>
  </EditorDialog>

  <EditorDialog
    v-if="dialogMode === 'view' && Boolean(currentDetail)"
    size="xl"
    eyebrow="MODULE 02 · USER DETAIL"
    :title="currentDetail ? `${currentDetail.user.displayName || currentDetail.user.userNo} · 用户全景档案` : '用户详情'"
    @close="closeDialog"
  >
    <template v-if="currentDetail">
      <div class="tabs" style="padding: 0; margin-bottom: 16px">
        <button type="button" class="tab" :class="{ 'is-active': detailTab === 'basic' }" @click="detailTab = 'basic'">基础信息</button>
        <button type="button" class="tab" :class="{ 'is-active': detailTab === 'browse' }" @click="detailTab = 'browse'">
          浏览商品记录 <span class="tab-count">{{ currentDetail.user.browseCount }}</span>
        </button>
        <button type="button" class="tab" :class="{ 'is-active': detailTab === 'paid' }" @click="detailTab = 'paid'">
          已购订单记录 <span class="tab-count">{{ currentDetail.user.paidOrderCount }}</span>
        </button>
        <button type="button" class="tab" :class="{ 'is-active': detailTab === 'account' }" @click="detailTab = 'account'">
          账期订单记录 <span class="tab-count">{{ currentDetail.user.accountOrderCount }}</span>
        </button>
        <button type="button" class="tab" :class="{ 'is-active': detailTab === 'after' }" @click="detailTab = 'after'">
          售后商品记录 <span class="tab-count">{{ currentDetail.user.afterSaleCount }}</span>
        </button>
        <button type="button" class="tab" :class="{ 'is-active': detailTab === 'invoice' }" @click="detailTab = 'invoice'">
          开票记录 <span class="tab-count">{{ currentDetail.user.invoiceCount }}</span>
        </button>
      </div>

      <dl v-if="detailTab === 'basic'" class="detail-kv cols-3">
        <div><dt>用户 ID</dt><dd>{{ currentDetail.user.id }}</dd></div>
        <div><dt>用户编号</dt><dd>{{ currentDetail.user.userNo }}</dd></div>
        <div><dt>用户名字</dt><dd>{{ currentDetail.user.displayName || '—' }}</dd></div>
        <div><dt>手机号</dt><dd>{{ currentDetail.user.verifiedPhone || '—' }}</dd></div>
        <div><dt>所属俱乐部</dt><dd>{{ currentDetail.user.clubName || '个人用户' }}</dd></div>
        <div><dt>来源渠道</dt><dd>{{ currentDetail.user.sourceChannel || '—' }}</dd></div>
        <div><dt>用户状态</dt><dd><span class="chip" :class="currentDetail.user.status === 'ACTIVE' ? 'chip-success' : 'chip-danger'">{{ statusLabel(currentDetail.user.status) }}</span></dd></div>
        <div><dt>注册时间</dt><dd>{{ when(currentDetail.user.createdAt) }}</dd></div>
        <div><dt>最后登录</dt><dd>{{ currentDetail.user.lastLoginAt ? when(currentDetail.user.lastLoginAt) : '—' }}</dd></div>
        <div><dt>下单商品总数</dt><dd>{{ currentDetail.user.orderGoodsCount }} 件</dd></div>
        <div><dt>已购金额</dt><dd class="money">{{ formatMoney(currentDetail.user.paidAmount) }}</dd></div>
        <div><dt>已购订单数</dt><dd>{{ currentDetail.user.paidOrderCount }} 单</dd></div>
        <div><dt>账期订单数</dt><dd>{{ currentDetail.user.accountOrderCount }} 单</dd></div>
        <div><dt>账期未付金额</dt><dd class="money">{{ formatMoney(currentDetail.user.accountUnpaidAmount) }}</dd></div>
        <div><dt>浏览 / 售后 / 开票</dt><dd>{{ currentDetail.user.browseCount }} 次 / {{ currentDetail.user.afterSaleCount }} 单 / {{ currentDetail.user.invoiceCount }} 单</dd></div>
        <div class="full"><dt>备注</dt><dd>{{ currentDetail.user.remark || '—' }}</dd></div>
      </dl>

      <MemberRecords v-else :key="detailTab" :tab="detailTab" :detail="currentDetail" />
    </template>
    <template #footer>
      <button type="button" class="btn btn-primary" @click="closeDialog">关闭</button>
    </template>
  </EditorDialog>
</template>
