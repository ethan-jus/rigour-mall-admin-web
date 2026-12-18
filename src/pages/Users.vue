<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { ApiError } from '../api/http'
import { clubOptions, type ClubOption } from '../api/clubs'
import { when, type Page } from '../api/system'
import {
  deleteUser,
  exportUsers,
  getUserDetail,
  listUsers,
  updateUser,
  userSummary,
  type UserDetail,
  type UserDraft,
  type UserFilters,
  type UserItem,
  type UserSummary,
} from '../api/users'
import { can, linkFor, router } from '../router'
import { useTask } from '../task'
import { toast } from '../toast'
import PageTitle from '../components/PageTitle.vue'
import { formatOrderAmount as formatMoney } from '../api/orderDisplay'
import Pager from '../components/Pager.vue'
import UserRecords from '../views/UserRecords.vue'
import type { RecordTab } from '../views/userRecords'
import EditorDialog from '../components/EditorDialog.vue'

const { run, busy } = useTask()

const emptyFilters: UserFilters = {
  keyword: '',
  clubId: '',
  regStart: '',
  regEnd: '',
}
const filters = reactive<UserFilters>({ ...emptyFilters })
const applied = ref<UserFilters>({ ...emptyFilters })
const data = ref<Page<UserItem>>({ items: [], page: 1, size: 10, total: 0 })
const summary = ref<UserSummary>()
const clubs = ref<ClubOption[]>([])

const tabs = {
  basic: '基础信息', browse: '浏览商品记录', paid: '已购订单记录',
  account: '账期订单记录', after: '售后商品记录', invoice: '开票记录',
} as const
const dialogMode = ref<'closed' | 'view' | 'edit' | 'delete' | 'records'>('closed')
const detailTab = ref<keyof typeof tabs>('basic')
const canDelete = computed(() => can('users') && can('users.delete'))
const current = ref<UserItem>()
const currentDetail = ref<UserDetail>()

const editClubs = computed(() => clubs.value.filter(c => current.value?.primaryClubId || current.value?.clubId !== c.id))

const draft = reactive<UserDraft>({
  displayName: '',
  primaryClubId: '',
  remark: '',
})

const previousTotal = ref<number>()
const growth = computed(() => {
  if (!previousTotal.value || !summary.value) return '较上月 —'
  const delta = (summary.value.totalUsers / previousTotal.value - 1) * 100
  return `较上月 ${delta > 0 ? '+' : ''}${delta.toFixed(1)}%`
})

async function loadPreviousTotal() {
  // 注册日期按上海自然日过滤。只取上月末累计人数，不使用原型的固定增幅。
  const [year, month] = when(new Date().toISOString().slice(0, -1)).slice(0, 7).split('-').map(Number)
  const regEnd = new Date(Date.UTC(year, month - 1, 0)).toISOString().slice(0, 10)
  previousTotal.value = (await listUsers({ regEnd }, 1, 1)).total
}

const cards = computed(() => [
  { label: '用户总数', value: summary.value?.totalUsers, unit: '人', tone: 'violet', icon: '◉', foot: growth.value, jump: 'users' },
  { label: '本月活跃', value: summary.value?.activeLast30Days, unit: '人', tone: 'cyan', icon: '↗', foot: '近 30 天有浏览或下单', jump: 'users' },
  { label: '账期未付金额', value: formatMoney(summary.value?.accountUnpaidAmount), unit: '', tone: 'orange', icon: '¥', foot: '含部分收款订单', jump: 'receivables' },
  { label: '待处理售后', value: summary.value?.pendingAfterSales, unit: '单', tone: 'red', icon: '◇', foot: '需优先响应', jump: 'afterSales' },
])

function jump(code: string) {
  if (code === 'users') return reset()
  const path = linkFor(code)
  if (path && can(code)) void router.push(path)
}

async function refreshClubs() {
  clubs.value = await clubOptions()
}

async function load(page = 1, updateFilters = false) {
  const params = { ...(updateFilters ? filters : applied.value) }
  const [rows, totals] = await Promise.all([
    listUsers(params, page, data.value.size),
    userSummary(),
  ])
  // 删除或归属变更可能使筛选结果的末页消失，只回查一次新的末页。
  const last = Math.max(1, Math.ceil(rows.total / rows.size))
  data.value = page > last ? await listUsers(params, last, rows.size) : rows
  summary.value = totals
  applied.value = params
}

function reset() {
  Object.assign(filters, emptyFilters)
  void run(() => load(1, true))
}

function openView(item: UserItem, tab?: RecordTab) {
  void run(async () => {
    currentDetail.value = await getUserDetail(item.id)
    current.value = currentDetail.value.user
    detailTab.value = tab ?? 'basic'
    dialogMode.value = tab ? 'records' : 'view'
  })
}

function openEdit(item: UserItem) {
  void run(async () => {
    const [detail] = await Promise.all([getUserDetail(item.id), refreshClubs()])
    const u = detail.user
    current.value = u
    currentDetail.value = detail
    Object.assign(draft, {
      displayName: u.displayName || '',
      primaryClubId: u.primaryClubId || '',
      remark: u.remark || '',
    })
    dialogMode.value = 'edit'
  })
}

function closeDialog() {
  if (!busy.value) clearDialog()
}

function clearDialog() {
  dialogMode.value = 'closed'
  current.value = undefined
  currentDetail.value = undefined
}

function submitEdit() {
  const editing = current.value
  if (!editing) return
  void run(async () => {
    await updateUser(draft, editing)
    clearDialog()
    await load(data.value.page)
  }, '用户信息已更新')
}

function openDelete(item: UserItem) {
  if (!canDelete.value || busy.value) return
  current.value = item
  dialogMode.value = 'delete'
}

function submitDelete() {
  const target = current.value
  if (!target || dialogMode.value !== 'delete' || !canDelete.value) return
  void run(async () => {
    try {
      await deleteUser(target)
    } catch (error) {
      clearDialog()
      // 已被删除或版本过期时刷新，必须由操作人重新选择并确认。
      if (error instanceof ApiError && [404, 409].includes(error.status)) await load(data.value.page)
      throw error
    }
    clearDialog()
    // 接口已确认删除，即使列表回查失败也不能继续操作该行。
    data.value.items = data.value.items.filter(row => row.id !== target.id)
    data.value.total = Math.max(0, data.value.total - 1)
    summary.value = undefined
    previousTotal.value = undefined
    const last = Math.max(1, Math.ceil(data.value.total / data.value.size))
    try {
      await Promise.all([
        load(Math.min(data.value.page, last)),
        loadPreviousTotal().catch(() => { previousTotal.value = undefined }),
      ])
    } catch {
      throw new Error('记录已删除，列表刷新失败，请重新查询')
    }
  }, '记录已删除')
}

function handleExport() {
  void run(() => exportUsers(applied.value, 'xlsx'), '用户列表已开始下载')
}

function handleSync() {
  void run(async () => {
    // 暂无小程序用户补同步接口，只读取已入库的用户。
    await Promise.all([refreshClubs(), load(1, true)])
    toast('小程序同步暂未接入，仅刷新了商城已有用户', 'info')
  })
}

onMounted(() => {
  void loadPreviousTotal().catch(() => { previousTotal.value = undefined })
  void run(async () => { await Promise.all([refreshClubs(), load()]) })
})
</script>

<template>
  <PageTitle class="users-heading"
    eyebrow="MODULE 02 · USER MANAGEMENT"
    description="用户从「瑞盖体育商城」小程序登录后自动同步，浏览行为、下单、账期、售后与开票数据统一归集。"
  />
  <div class="stat-grid">
    <button v-for="card in cards" :key="card.label" type="button"
      :class="['stat-card', 'tone-' + card.tone, { 'is-clickable': card.jump === 'users' || linkFor(card.jump) }]"
      :disabled="busy || (card.jump !== 'users' && (!can(card.jump) || !linkFor(card.jump)))" @click="jump(card.jump)">
      <span class="stat-head"><span class="stat-label">{{ card.label }}</span><span class="stat-icon" :class="'tone-' + card.tone" aria-hidden="true">{{ card.icon }}</span></span>
      <div class="stat-value">{{ card.value ?? '—' }}<span v-if="card.unit" class="unit">{{ card.unit }}</span></div>
      <div class="stat-foot">{{ card.foot }}</div>
    </button>
  </div>

  <section class="panel users-panel">
    <div class="toolbar" style="border-bottom: 0; border-radius: 15px">
      <span class="toolbar-title operations-title" aria-hidden="true">OPERATIONS · 操作区</span>
      <span class="spacer" aria-hidden="true"></span>
      <button v-if="can('users.export')" type="button" class="btn" :disabled="busy" @click="handleExport">
        <span>⇩</span>导出用户数据
      </button>
      <button type="button" class="btn btn-soft" title="小程序同步暂未接入，仅刷新商城已有用户" :disabled="busy" @click="handleSync">
        <span>⟳</span>同步小程序用户
      </button>
    </div>
  </section>

  <form class="panel filter-panel" @submit.prevent="run(() => load(1, true))">
    <div class="filter-row">
      <label class="field">
        <span>用户姓名 / 手机号</span>
        <input v-model.trim="filters.keyword" placeholder="请输入姓名或手机号" maxlength="80" />
      </label>
      <label class="field">
        <span>所属俱乐部</span>
        <select v-model="filters.clubId">
          <option value="">全部俱乐部</option>
          <option v-for="c in clubs" :key="c.id" :value="c.id">{{ c.name }}</option>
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

  <section class="panel users-panel" :aria-busy="busy">
    <div class="panel-heading">
      <div><span class="eyebrow">DATA LIST</span><h2>用户列表清单</h2></div>
      <div class="right">
        <span class="count-badge">共 {{ data.total }} 条</span>
      </div>
    </div>

    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th style="width: 56px">序号</th>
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
            <th class="op-cell" style="width: 130px">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!data.items.length">
            <td colspan="13"><div class="empty-state"><span class="empty-icon">▤</span>暂无符合条件的数据，请调整筛选条件</div></td>
          </tr>
          <tr v-for="(item, idx) in data.items" :key="item.id">
            <td><span class="idx">{{ (data.page - 1) * data.size + idx + 1 }}</span></td>
            <td><b>{{ item.displayName || '—' }}</b></td>
            <td>{{ item.verifiedPhone || '—' }}</td>
            <td>
              {{ item.browseCount }} 次
              <button type="button" class="link-btn" :disabled="busy" @click="openView(item, 'browse')">查看</button>
            </td>
            <td><strong>{{ item.orderGoodsCount }}</strong> 件</td>
            <td>
              {{ item.clubName || '—' }}
              <span v-if="item.clubName" class="cell-sub">{{ item.primaryClubId && item.primaryClubId === item.clubId ? '手动指定' : '按最后下单自动填写' }}</span>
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
            <td class="op-cell">
              <div class="op-group">
                <button class="op-btn" :disabled="busy" @click="openView(item)">查看</button>
                <button v-if="can('users.edit')" class="op-btn" :disabled="busy" @click="openEdit(item)">编辑</button>
                <button v-if="canDelete" type="button" class="op-btn danger" :disabled="busy" @click="openDelete(item)">删除</button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <Pager numbered :busy="busy" :page="data.page" :size="data.size" :total="data.total" @change="(p) => run(() => load(p))" />
  </section>

  <EditorDialog v-if="dialogMode === 'delete' && current && canDelete"
    size="sm" title="删除确认" eyebrow="DELETE CONFIRMATION" @close="closeDialog">
    <div class="confirm-box">
      <div class="confirm-icon" aria-hidden="true">!</div>
      <h4>删除确认</h4>
      <p>确定删除「{{ current.displayName || current.userNo }}」吗？删除后该记录将从列表移除，操作不可恢复。</p>
    </div>
    <template #footer>
      <button type="button" class="btn" :disabled="busy" @click="closeDialog">取消</button>
      <button type="button" class="btn btn-danger" :disabled="busy" @click="submitDelete">确认删除</button>
    </template>
  </EditorDialog>

  <EditorDialog
    v-if="dialogMode === 'edit' && Boolean(current)"
    size="lg"
    eyebrow="EDIT RECORD"
    title="编辑 · 用户列表"
    description="修改后点击「保存修改」，列表即时更新。"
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
            <label for="user-name">用户名字<span class="req">*</span></label>
            <input v-model.trim="draft.displayName" id="user-name" maxlength="128" />
          </div>
          <div class="form-item">
            <label for="user-phone">手机号<span class="req">*</span></label>
            <input id="user-phone" title="已核验手机号只读，换号需本人核验" :value="current.verifiedPhone || '未绑定'" readonly />
          </div>
          <div class="form-item">
            <label for="user-club">所属俱乐部<span class="req">*</span></label>
            <select id="user-club" v-model="draft.primaryClubId">
              <option value="">{{ !current.primaryClubId && current.clubName ? current.clubName : '自动匹配' }}</option>
              <option v-if="current.primaryClubId && !clubs.some(c => c.id === current?.primaryClubId)" :value="current.primaryClubId" disabled>{{ current.clubName || '原俱乐部' }}（已停用）</option>
              <option v-for="c in editClubs" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
          </div>
          <div class="form-item">
            <label for="user-source">来源渠道<span class="auto-tag">自动生成</span></label>
            <input id="user-source" :value="current.sourceChannel || '—'" readonly />
            <span class="hint">瑞盖体育商城小程序</span>
          </div>
          <div class="form-item">
            <label for="user-registered">注册时间<span class="auto-tag">自动生成</span></label>
            <input id="user-registered" :value="when(current.createdAt).slice(0, 10)" readonly />
          </div>
          <div class="form-item">
            <label for="user-last">最后登录<span class="auto-tag">自动生成</span></label>
            <input id="user-last" :value="when(current.lastLoginAt).slice(0, 16)" readonly />
          </div>
        </div>
      </section>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">2</span>
          <h4>备注</h4>
        </div>
        <div class="form-item">
          <label for="user-remark">用户备注<span class="req">*</span></label>
          <textarea id="user-remark" v-model.trim="draft.remark" rows="3" maxlength="500" placeholder="可填写客服跟进说明" />
          <span class="hint">可填写客服跟进说明</span>
        </div>
      </section>
    </form>

    <template #footer>
      <span class="dialog-footer-hint">记录 ID：{{ current?.userNo }}</span>
      <button type="button" class="btn" :disabled="busy" @click="closeDialog">取消</button>
      <button type="submit" form="user-edit-form" class="btn btn-primary" :disabled="busy">
        {{ busy ? '保存中…' : '保存修改' }}
      </button>
    </template>
  </EditorDialog>

  <EditorDialog v-if="dialogMode === 'view' && currentDetail && current" size="lg"
    eyebrow="RECORD DETAIL · 用户列表" :title="'查看 · ' + (current.displayName || '—')" @close="closeDialog">
    <div class="tabs">
      <button v-for="(label, key) in tabs" :key="key" type="button" class="tab"
        :class="{ 'is-active': detailTab === key }" @click="detailTab = key">{{ label }}</button>
    </div>
    <dl v-if="detailTab === 'basic'" class="detail-grid">
      <div><dt>用户 ID</dt><dd>{{ current.userNo }}</dd></div>
      <div><dt>用户名字</dt><dd>{{ current.displayName || '—' }}</dd></div>
      <div><dt>手机号</dt><dd>{{ current.verifiedPhone || '—' }}</dd></div>
      <div><dt>所属俱乐部</dt><dd>{{ current.clubName || '—' }}</dd></div>
      <div><dt>来源渠道</dt><dd>{{ current.sourceChannel || '—' }}</dd></div>
      <div><dt>最后登录</dt><dd>{{ when(current.lastLoginAt).slice(0, 16) }}</dd></div>
      <div><dt>下单商品总数</dt><dd>{{ current.orderGoodsCount }} 件</dd></div>
      <div><dt>已购金额</dt><dd>{{ formatMoney(current.paidAmount) }}</dd></div>
      <div><dt>已购订单数</dt><dd>{{ current.paidOrderCount }} 单</dd></div>
      <div><dt>账期订单数</dt><dd>{{ current.accountOrderCount }} 单</dd></div>
      <div><dt>账期未付金额</dt><dd>{{ formatMoney(current.accountUnpaidAmount) }}</dd></div>
      <div><dt>售后数量</dt><dd>{{ current.afterSaleCount }} 单</dd></div>
      <div><dt>申请开票数量</dt><dd>{{ current.invoiceCount }} 单</dd></div>
      <div><dt>浏览商品次数</dt><dd>{{ current.browseCount }} 次</dd></div>
    </dl>
    <UserRecords v-else :key="detailTab" :tab="detailTab" :detail="currentDetail" embedded />
    <template #footer>
      <span class="dialog-footer-hint">记录 ID：{{ current.userNo }}</span>
      <button type="button" class="btn" :disabled="busy" @click="closeDialog">关闭</button>
      <button v-if="can('users.edit')" type="button" class="btn btn-primary" :disabled="busy" @click="openEdit(current)">编辑该记录</button>
    </template>
  </EditorDialog>

  <UserRecords v-if="dialogMode === 'records' && currentDetail && detailTab !== 'basic'"
    :tab="detailTab" :detail="currentDetail" @close="closeDialog" />
</template>

<style scoped>
.confirm-box { text-align: center; padding: 12px 8px 4px; }
.confirm-icon {
  width: 52px; height: 52px; margin: 0 auto 14px; border-radius: 50%;
  background: var(--danger-soft); color: var(--danger); display: grid; place-items: center; font-size: 24px;
}
.confirm-box h4 { margin: 0 0 8px; font-size: 15px; }
.confirm-box p { margin: 0; font-size: 12px; color: var(--text-2); line-height: 1.7; overflow-wrap: anywhere; }
/* 在原型的桌面断点下将用户页边距从公共布局的 28px 收到 20px。 */
@media (min-width: 1051px) and (max-width: 1500px) {
  .users-heading { margin-top: -4px; }
  .users-heading, .stat-grid, .users-panel, .filter-panel { margin-inline: -8px; }
}
.stat-card:disabled { opacity: 1; cursor: default; color: ButtonText; }
.table-wrap { scroll-padding-inline-end: 130px; }
#user-phone { color: var(--text-1); background: var(--surface-2); }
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
</style>
