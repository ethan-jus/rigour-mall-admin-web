<script setup lang="ts">
import BusinessDate from '../components/BusinessDate.vue'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { canOperateInvoice, canReopen, invoiceWriter, reversalFile, reversalHistory,
  type Invoice, type ReversalRecord } from '../api/invoices'
import { formatFinanceAmount as money, fromCents, positiveCents } from '../api/financeMoney'
import { ApiError } from '../api/http'
import EditorDialog from '../components/EditorDialog.vue'
import InvoiceFilePicker from './InvoiceFilePicker.vue'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'
import { toast } from '../toast'

const props = defineProps<{ row?: Invoice }>()
const emit = defineEmits<{ close: []; changed: [] }>()
const task = useTask()
const busy = task.busy
const writer = invoiceWriter()
const file = shallowRef<File>()
const invoiceNo = ref('')
const issuedAt = ref('')
const amount = ref('')
const reason = ref('')
const keyword = ref(props.row?.requestNo ?? '')
const page = ref(1)
const history = shallowRef<ReversalRecord[]>()
const selected = shallowRef<ReversalRecord>()
const restoring = computed(() => selected.value?.reopenedStatus === 'CANCELLED')
const confirmTitle = computed(() => restoring.value ? '确认恢复原申请' : '确认重开')
const posted = ref(false)
const registering = computed(() => !!props.row && !posted.value)
const remaining = computed(() => {
  if (!props.row || !history.value) return
  const prior = history.value.find(r => r.requestNo === props.row?.requestNo)
  return positiveCents(props.row.totalAmount) - (prior ? positiveCents(prior.credited) : 0n)
})

let active = true
let appliedKeyword = keyword.value
async function refresh(target = 1, search = appliedKeyword) {
  selected.value = undefined
  history.value = undefined
  const rows = await reversalHistory(search, target)
  if (!active) return
  history.value = rows
  appliedKeyword = search
  page.value = target
}
const load = (target?: number) => task.run(() => refresh(target, target == null ? keyword.value : appliedKeyword))
onMounted(() => load())
onBeforeUnmount(() => { active = false })
watch(() => can('invoiceDone.reopen'), allowed => {
  if (!allowed) selected.value = undefined
})

function close() {
  if (busy.value) return
  if (selected.value) selected.value = undefined
  else emit('close')
}

function register() {
  return task.run(async () => {
    const row = props.row
    if (!row || !canOperateInvoice(row, 'invoiceDone.reverse', can)) throw new Error('无权登记该发票的红冲')
    if (!file.value || !invoiceNo.value.trim() || !issuedAt.value || !reason.value.trim()) throw new Error('请填写完整的红冲资料并上传红字发票')
    if (remaining.value == null || positiveCents(amount.value) > remaining.value) throw new Error('红冲金额超过原票剩余可冲金额')
    await writer.reverse(row, file.value, invoiceNo.value, issuedAt.value, amount.value, reason.value)
    if (!active) return
    posted.value = true
    emit('changed')
    toast('已登记红字发票')
    await refresh()
  })
}

function reopen() {
  return task.run(async () => {
    const entry = selected.value
    if (!entry || !history.value?.includes(entry) || !canReopen(entry, can)) throw new Error('请刷新红冲记录后重试')
    let result
    try {
      result = await writer.reopen(entry)
    } catch (error) {
      if (!active || selected.value !== entry) return
      if (error instanceof ApiError && error.status === 409) await refresh(page.value)
      throw error
    }
    if (!active || selected.value !== entry || !canReopen(entry, can)) return
    emit('changed')
    if (!result?.requestNo || (entry.reopenedRequestNo != null && result.requestNo !== entry.reopenedRequestNo)) {
      await refresh(page.value)
      throw new Error('重开回执与申请编号不符，请核对红冲记录')
    }
    toast((entry.reopenedRequestNo ? '已恢复原申请 ' : '关联申请单 ') + result.requestNo)
    await refresh(page.value)
  })
}
</script>

<template>
  <EditorDialog :title="registering ? '登记红冲' : selected ? confirmTitle : '红冲记录'" eyebrow="FINANCE · 商户订单"
    :size="registering || selected ? 'lg' : 'xl'" @close="close">
    <form v-if="registering && row" id="red-form" class="red-form" @submit.prevent="register">
      <div class="summary">原发票号码 {{ row.invoiceNo }}　原票金额 {{ money(row.totalAmount) }}　
        剩余可冲金额 {{ remaining == null ? '—' : money(fromCents(remaining)) }}</div>
      <label class="field">红字发票号码<input v-model.trim="invoiceNo" required maxlength="64" :disabled="busy"></label>
      <label class="field">红字发票开票日期<BusinessDate v-model="issuedAt" required :disabled="busy" /></label>
      <label class="field">红冲金额（元）<input v-model.trim="amount" required inputmode="decimal" maxlength="19" placeholder="请输入正数金额" :disabled="busy"></label>
      <label class="field">红冲原因<input v-model.trim="reason" required maxlength="300" :disabled="busy"></label>
      <div class="span"><InvoiceFilePicker v-model="file" :images-only="false" :disabled="busy" /></div>
    </form>
    <div v-else-if="selected" class="summary">
      订单 {{ selected.orderNo }} 的原发票 {{ selected.printedNo }} 已全额红冲。当前可开票金额 {{ money(selected.reopenAmount) }}。
      <template v-if="restoring">确认按此金额恢复已撤销的重开申请 {{ selected.reopenedRequestNo }}？恢复后沿用原申请号，状态变为待开票。</template>
      <template v-else>确认生成待开票申请？</template>
    </div>
    <template v-else>
      <form class="search" @submit.prevent="load()">
        <input v-model.trim="keyword" type="search" aria-label="查询红冲记录" placeholder="完整订单号、申请单号或发票号码" maxlength="100" :disabled="busy">
        <button type="submit" class="btn btn-primary" :disabled="busy">查询</button>
      </form>
      <p v-if="history?.length === 0">暂无红冲记录</p>
      <article v-for="item in history" :key="item.redNo" class="record">
        <header><b>红字发票 {{ item.receiptNo }}</b><span>{{ item.issuedOn }}</span><strong>本次红冲 {{ money(item.amount) }}</strong></header>
        <p>订单号 {{ item.orderNo }}　原申请单 {{ item.requestNo }}　原发票 {{ item.printedNo }}</p>
        <p><template v-if="item.creditedThroughReceipt != null">截至本笔累计红冲 {{ money(item.creditedThroughReceipt) }}</template>
          <template v-else>原票当前累计红冲 {{ money(item.credited) }}</template> / {{ money(item.totalAmount) }}　红冲原因 {{ item.reason || '—' }}</p>
        <footer>
          <span v-if="item.reopenedRequestNo">
            {{ item.reopenedStatus === 'ISSUED' ? '已开票' : item.reopenedStatus === 'PENDING' ? '待开票' :
              item.reopenedStatus === 'CANCELLED' ? '已撤销' : '关联申请' }} · {{ item.reopenedRequestNo }}
          </span>
          <span v-if="item.noReissueNeeded">可开票金额为 ¥0.00，无需重开</span>
          <span v-else-if="!item.reopenedRequestNo && item.latest && item.reopenAmount != null">待财务确认是否重开</span>
          <template v-if="can('invoiceDone.preview')">
            <button class="op-btn" :disabled="busy" @click="task.run(() => reversalFile(item.redNo, true))">下载原蓝票</button>
            <button v-if="item.hasFile" class="op-btn" :disabled="busy" @click="task.run(() => reversalFile(item.redNo, false))">下载红字发票</button>
          </template>
          <button v-if="canReopen(item, can)" type="button" class="btn btn-primary" :disabled="busy" @click="selected = item">
            {{ item.reopenedStatus === 'CANCELLED' ? '恢复原申请' : '重开' }}
          </button>
        </footer>
      </article>
    </template>
    <template #footer>
      <template v-if="!selected && !registering && (page > 1 || history?.length === 20)">
        <button class="btn" :disabled="busy || page <= 1" @click="load(page - 1)">上一页</button>
        <span>第 {{ page }} 页</span>
        <button class="btn" :disabled="busy || history?.length !== 20" @click="load(page + 1)">下一页</button>
      </template>
      <button type="button" class="btn" :disabled="busy" @click="close">{{ selected || registering ? '取消' : '关闭' }}</button>
      <button v-if="registering" form="red-form" type="submit" class="btn btn-primary" :disabled="busy || !remaining">确认登记</button>
      <button v-if="selected" class="btn btn-primary" :disabled="busy || !canReopen(selected, can)" @click="reopen">{{ confirmTitle }}</button>
    </template>
  </EditorDialog>
</template>

<style scoped>
.red-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(250px, 100%), 1fr)); gap: 18px; }
.summary, .span { grid-column: 1/-1; }
.summary, .record { background: var(--soft, #f8f6ff); border: 1px solid var(--line, #eae4ff); padding: 16px; border-radius: 12px; overflow-wrap: anywhere; line-height: 1.75; }
.record { margin-top: 14px; }
.record p { margin: 4px 0; }
.search, .record header, .record footer { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; }
.search input { flex: 1; min-width: 0; }
.record strong { margin-left: auto; }
.record footer { justify-content: end; }
.record footer span { margin-right: auto; }
</style>
