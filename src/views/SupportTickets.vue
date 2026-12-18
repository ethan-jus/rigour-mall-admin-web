<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, shallowRef, watch } from 'vue'
import {
  ApiError, categories, conversation, statuses, supportWriter, tickets,
  type Conversation, type StaffAction, type Status, type Ticket, type TicketPage,
} from '../api/support'
import { formatCatalogTime as time } from '../api/catalogTime'
import { loadOrderLabels, type OrderLabels } from '../api/orderDisplay'
import { can, hasGlobalPermission } from '../router'
import { useTask } from '../task'
import OrderDetailDialog from './OrderDetailDialog.vue'

const props = defineProps<{ active: boolean }>()
const { busy, run, error } = useTask()
const writer = supportWriter()
const page = shallowRef<TicketPage>({ total: 0, page: 1, counts: [], agents: [], rows: [] })
const empty = { keyword: '', category: '', agent: '' }
const filters = reactive({ ...empty })
const applied = ref({ ...empty, status: '' as Status | '', page: 1 })
const detail = shallowRef<Conversation>()
const row = computed(() => detail.value?.ticket)
const pages = computed(() => Math.max(1, Math.ceil(page.value.total / 10)))
const labels = shallowRef<OrderLabels>()
const orderNo = ref('')
const assignInput = ref<HTMLSelectElement>()
const resultInput = ref<HTMLTextAreaElement>()
const thread = ref<HTMLElement>()
const drafts = reactive(new Map<Ticket['id'], { reply: string; internal: boolean; result: string; agent?: string }>())
function draftFor(ticket: Ticket) {
  if (!drafts.has(ticket.id)) drafts.set(ticket.id, {
    reply: '', internal: !can('customerService.reply') && can('customerService.note'), result: '',
  })
  return drafts.get(ticket.id)!
}
const draft = computed(() => row.value && draftFor(row.value))
const assignee = computed({
  get: () => {
    const id = draft.value?.agent ?? String(row.value?.agentId ?? '')
    return page.value.agents.some(a => String(a.id) === id) ? id : ''
  },
  set: (v: string) => { if (draft.value) draft.value.agent = v },
})
const replyNote = computed(() => {
  if (draft.value?.internal) return '内部备注不会出现在客户消息和客户订阅内容中。'
  if (row.value?.status === 'OPEN') return '请先接单或分配，再向客户回复。'
  if (row.value?.status === 'RESOLVED') return '此工单已解决。客户若仍未解决，可从客户界面重新反馈。'
  return '公开回复会显示在客户会话中。'
})
const resultNote = computed(() => {
  if (row.value?.status === 'PENDING_CONFIRM') return '等待客户选择已解决或仍未解决，未解决会回到处理中。'
  if (row.value?.status === 'RESOLVED') return '客户已确认解决。'
  return '提交结果后进入待客户确认，不代替客户确认。'
})
const permission = (action: StaffAction) => can('customerService.' + action)
  && (action !== 'accept' || can('customerService.reply'))
const count = (status: Status) => page.value.counts.find(c => c.status === status)?.amount ?? 0
const agentName = (t: Ticket) => t.agentName || (t.agentId ? '已停用' : '未分配')

let generation = 0
async function display(data: Conversation | undefined) {
  const box = thread.value
  const bottom = row.value?.id !== data?.ticket.id || !box || box.scrollHeight - box.scrollTop - box.clientHeight < 30
  detail.value = data
  await nextTick()
  if (thread.value && bottom) thread.value.scrollTop = thread.value.scrollHeight
}
// 查询、翻页显式切换到结果集。接单等操作后即使离开原状态筛选，也保留正在处理的会话。
async function load(params = applied.value, selected = row.value?.id, reset = false, poll = false) {
  const token = ++generation
  const result = await tickets(params)
  if (token !== generation) return
  const match = result.rows.find(t => t.id === selected)
  const id = reset || selected == null ? result.rows[0]?.id : selected
  const current = poll && match && match.id === row.value?.id && match.version === row.value.version
  let next: Conversation | undefined
  try {
    if (id != null && !current) next = await conversation(id)
  } catch (cause) {
    if (token !== generation) return
    if (!(cause instanceof ApiError) || cause.status !== 404) throw cause
  }
  if (token !== generation) return
  applied.value = { ...params, page: result.page }
  page.value = result
  if (!current) await display(next)
}
const refresh = () => run(() => load())
defineExpose({ refresh })
function query() {
  void run(() => load({ ...filters, keyword: filters.keyword.trim(), page: 1, status: applied.value.status }, undefined, true))
}
function reset() {
  if (busy.value) return
  Object.assign(filters, empty)
  void run(() => load({ ...empty, status: '', page: 1 }, undefined, true))
}
function change(status: Status | '', page = 1) {
  void run(() => load({ ...applied.value, status, page }, undefined, true))
}
function choose(t: Ticket, focus?: 'assign' | 'result') {
  void run(async () => {
    const token = ++generation
    const data = await conversation(t.id)
    if (token !== generation) return
    await display(data)
  }).then(async () => {
    await nextTick()
    if (row.value?.id !== t.id || error.value) return
    if (focus === 'assign') assignInput.value?.focus()
    if (focus === 'result') resultInput.value?.focus()
  })
}
function act(t: Ticket, action: StaffAction) {
  const form = draftFor(t)
  const text = (action === 'resolve' ? form.result : form.reply).trim()
  const agentId = assignee.value
  void run(async () => {
    ++generation
    if (action === 'assign' && !page.value.agents.some(a => String(a.id) === agentId))
      throw new Error('请选择启用且有客服权限的账号，停用账号不可分配。')
    if (action === 'resolve' && !text) throw new Error('请填写实际处理结果。')
    if ((action === 'reply' || action === 'note') && !text) throw new Error('请填写回复或内部备注。')
    try {
      await writer.act(t, action, action === 'assign' ? { agentId } : action === 'accept' ? {} : { text })
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) await load(applied.value, t.id)
      throw e
    }
    if (action === 'resolve') form.result = ''
    if (action === 'note' || action === 'reply') form.reply = ''
    if (action === 'assign' || action === 'accept') form.agent = undefined
    await load(applied.value, t.id)
  })
}
function openOrder(no: string) {
  void run(async () => {
    labels.value ??= await loadOrderLabels()
    if (props.active && row.value?.orderNo === no) orderNo.value = no
  })
}
let timer: number
let polling = false
async function poll() {
  if (!props.active || busy.value || polling || document.hidden || orderNo.value) return
  polling = true
  try {
    await load(applied.value, row.value?.id, false, true)
  } catch (e) {
    if (props.active) error.value = e instanceof Error ? e.message : '工单刷新失败'
  } finally { polling = false }
}
onMounted(() => {
  void refresh()
  timer = window.setInterval(poll, 15000)
})
watch(() => props.active, value => { if (value) void refresh() })
onUnmounted(() => { ++generation; window.clearInterval(timer) })
</script>

<template>
  <div class="cs-tickets">
    <div class="cs-status-grid">
      <button v-for="(label, status) in statuses" :key="status" :aria-pressed="applied.status === status"
        :disabled="busy" @click="change(applied.status === status ? '' : status)">
        <span>{{ label }}</span><strong>{{ count(status) }}</strong>
      </button>
    </div>
    <form class="panel filters" @submit.prevent="query">
      <div class="fields">
        <label class="field">客户 / 电话 / 俱乐部 / 关联订单<input v-model="filters.keyword" placeholder="输入客户、电话、俱乐部或订单号"></label>
        <label class="field">问题分类<select v-model="filters.category">
          <option value="">全部分类</option><option v-for="c in categories" :key="c">{{ c }}</option>
        </select></label>
        <label class="field">处理客服<select v-model="filters.agent">
          <option value="">全部客服</option><option value="unassigned">未分配</option>
          <option v-for="a in page.agents" :key="a.id" :value="String(a.id)">{{ a.name }}</option>
        </select></label>
      </div>
      <div class="filter-actions">
        <button class="btn btn-sm" :disabled="busy">查询</button>
        <button type="button" class="btn btn-sm btn-soft" :disabled="busy" @click="reset">重置</button>
      </div>
    </form>
    <div class="ticket-grid">
      <section class="panel">
        <header class="title"><h3>工单列表</h3><span>{{ page.total }} 单 · 当前筛选</span></header>
        <div class="ticket-list">
          <article v-for="t in page.rows" :key="t.id" class="ticket" :class="{ selected: row?.id === t.id }">
            <div class="heading"><strong>{{ t.subject }}</strong><span class="badge" :class="t.status">{{ statuses[t.status] }}</span></div>
            <div class="meta">
              <span>{{ t.ticketNo }} · {{ t.category }}</span>
              <span>{{ t.customerName }} · {{ t.phone }}</span>
              <span>{{ t.clubName || '未记录俱乐部' }} · 客服：{{ agentName(t) }}</span>
              <span>关联订单：{{ t.orderNo || '无关联订单' }}</span>
              <span>更新：{{ time(t.updatedAt) }}</span>
            </div>
            <p class="preview">{{ t.preview }}</p>
            <div class="row-actions">
              <button class="btn btn-sm btn-soft" :disabled="busy" @click="choose(t)">查看会话</button>
              <button v-if="permission('accept') && t.status === 'OPEN'" class="btn btn-sm" :disabled="busy" @click="act(t, 'accept')">接单</button>
              <button v-if="permission('assign')" class="btn btn-sm" :disabled="busy || t.status === 'RESOLVED'" @click="choose(t, 'assign')">分配</button>
              <button v-if="permission('resolve') && t.status === 'IN_PROGRESS'" class="btn btn-sm" :disabled="busy" @click="choose(t, 'result')">处理结果</button>
            </div>
          </article>
          <div v-if="!page.rows.length" class="empty"><strong>{{ busy ? '正在加载工单' : '暂无符合条件的工单' }}</strong>客户提交后会进入待受理。</div>
        </div>
        <div class="pager">
          <span>共 {{ page.total }} 单 · 第 {{ page.page }}/{{ pages }} 页</span>
          <div>
            <button class="btn btn-sm" aria-label="上一页" :disabled="busy || page.page <= 1" @click="change(applied.status, page.page - 1)">‹</button>
            <button class="btn btn-sm" aria-label="下一页" :disabled="busy || page.page >= pages" @click="change(applied.status, page.page + 1)">›</button>
          </div>
        </div>
      </section>
      <section class="panel">
        <template v-if="row && draft && detail">
          <header class="title"><h3>工单会话</h3><span class="badge" :class="row.status">{{ statuses[row.status] }}</span></header>
          <dl>
            <div><dt>工单编号</dt><dd>{{ row.ticketNo }}</dd></div>
            <div><dt>问题分类</dt><dd>{{ row.category }}</dd></div>
            <div><dt>客户</dt><dd>{{ row.customerName }} · {{ row.phone }}</dd></div>
            <div><dt>俱乐部</dt><dd>{{ row.clubName || '未记录' }}</dd></div>
            <div><dt>客户ID</dt><dd>{{ row.customerId }}</dd></div>
            <div><dt>处理客服</dt><dd>{{ agentName(row) }}</dd></div>
            <div><dt>关联订单</dt><dd>{{ row.orderNo || '无关联订单' }}</dd></div>
            <div><dt>创建时间</dt><dd>{{ time(row.createdAt) }}</dd></div>
          </dl>
          <div class="controls">
            <button v-if="permission('accept') && row.status === 'OPEN'" class="btn btn-sm btn-primary" :disabled="busy" @click="act(row, 'accept')">接单并处理</button>
            <template v-if="permission('assign')">
              <div class="field"><select ref="assignInput" v-model="assignee" aria-label="选择分配客服" :disabled="busy || row.status === 'RESOLVED'">
                <option value="">请选择启用客服账号</option>
                <option v-for="a in page.agents" :key="a.id" :value="String(a.id)">{{ a.name }} · {{ a.role }}</option>
              </select></div>
              <button class="btn btn-sm btn-soft" :disabled="busy || row.status === 'RESOLVED'" @click="act(row, 'assign')">分配工单</button>
            </template>
            <button v-if="row.orderNo && hasGlobalPermission('orders')" class="btn btn-sm" :disabled="busy" @click="openOrder(row.orderNo)">关联订单详情</button>
          </div>
          <div ref="thread" class="thread" aria-live="polite">
            <article v-for="m in detail.messages" :key="m.id" class="message" :class="{ note: m.kind === 'NOTE', agent: m.senderType === 'STAFF' && m.kind !== 'NOTE' }">
              <header>{{ m.senderName }} · {{ time(m.createdAt) }}{{ m.kind === 'NOTE' ? ' · 内部备注，仅后台可见' : m.kind === 'RESULT' ? ' · 处理结果' : '' }}</header>
              <div>{{ m.text }}</div>
            </article>
            <div v-if="!detail.messages.length" class="empty">暂无消息</div>
          </div>
          <div v-if="permission('reply') || permission('note')" class="composer">
            <div class="form-item"><textarea v-model="draft.reply" rows="3" maxlength="4000" :disabled="busy" placeholder="输入客服回复；勾选内部备注后内容只在后台可见" /></div>
            <div class="send">
              <label v-if="permission('note')"><input v-model="draft.internal" type="checkbox" :disabled="busy || !permission('reply')">内部备注（不发送客户）</label>
              <button class="btn btn-primary" :disabled="busy || (draft.internal ? !permission('note') : !permission('reply') || row.status === 'OPEN' || row.status === 'RESOLVED')"
                @click="act(row, draft.internal ? 'note' : 'reply')">{{ draft.internal ? '保存内部备注' : '发送回复' }}</button>
            </div>
            <p>{{ replyNote }}</p>
          </div>
          <div class="resolution">
            <h4>处理结果</h4>
            <template v-if="permission('resolve')">
              <div class="form-item"><textarea ref="resultInput" v-model="draft.result" rows="3" maxlength="4000" :disabled="busy" placeholder="填写实际处理结果，提交后等待客户确认" /></div>
              <button class="btn btn-soft" :disabled="busy || row.status !== 'IN_PROGRESS'" @click="act(row, 'resolve')">提交处理结果</button>
            </template>
            <p><template v-if="row.result">最近结果：{{ row.result }} · {{ time(row.resultAt) }}。</template>{{ resultNote }}</p>
          </div>
        </template>
        <div v-else class="empty"><strong>请选择工单查看会话</strong></div>
      </section>
    </div>
    <OrderDetailDialog v-if="orderNo && labels && hasGlobalPermission('orders')" :order-no="orderNo" :labels="labels" mode="view" @close="orderNo = ''" />
  </div>
</template>

<style scoped src="./supportTickets.css"></style>
