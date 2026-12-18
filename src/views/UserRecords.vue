<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { dictLabels, loadDicts, type DictMap } from '../api/dicts'
import { chipTone, formatOrderAmount as money, invoiceStatusCode, loadOrderLabels, statusText, type OrderLabels } from '../api/orderDisplay'
import { getOrder } from '../api/orders'
import { when } from '../api/system'
import { getClubDetail, type ClubDetail } from '../api/clubs'
import { getUserDetail, type UserDetail, type UserOrderItem } from '../api/users'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'
import EditorDialog from '../components/EditorDialog.vue'
import Pager from '../components/Pager.vue'
import { canOpenOrder } from './orderSales'
import OrderDetailDialog from './OrderDetailDialog.vue'
import UserContracts from './UserContracts.vue'
import UserInvoice from './UserInvoice.vue'
import { afterProgress, duration, recordLayout, type RecordTab } from './userRecords'

const props = defineProps<{ tab: RecordTab; detail: UserDetail | ClubDetail; embedded?: boolean }>()
const emit = defineEmits<{ close: [] }>()
const { busy, run } = useTask()
const records = shallowRef(props.detail)
const currentBatch = ref(1)
const user = computed(() => 'club' in records.value ? records.value.club : records.value.user)
const ownerType = computed(() => 'club' in props.detail ? '俱乐部' : '用户')
const loadDetail = 'club' in props.detail ? getClubDetail : getUserDetail
const layout = computed(() => recordLayout(props.tab, user.value, !!props.embedded))
const dialogProps = computed(() => props.embedded ? {} : {
  size: props.tab === 'browse' ? 'lg' : 'xl', title: layout.value.title, eyebrow: layout.value.eyebrow,
})
const page = ref(1)
// 用户详情接口每次返回每种记录各 50 条。只为当前展示的订单读取有权限的收货地址。
const batchSize = 50
const size = 10
function visible<T>(rows: T[]) {
  const start = (page.value - 1) * size - (currentBatch.value - 1) * batchSize
  return rows.slice(start, start + size)
}
const orders = computed(() => visible(props.tab === 'paid' ? records.value.paidOrders : records.value.accountOrders))
const afterSales = computed(() => visible(records.value.afterSales).map(row => ({ ...row, ...afterProgress(row) })))
const invoices = computed(() => visible(records.value.invoices).map(row => ({
  ...row, orders: row.orderNos?.split(',').map(n => n.trim()).filter(Boolean) ?? [],
})))
const labels = shallowRef<OrderLabels>()
const orderNo = ref('')
const contracts = ref(false)
const allowOrder = computed(() => can('orders'))
const allowInvoice = computed(() => can('invoiceDone') && can('invoiceDone.preview'))
const dicts = shallowRef<DictMap>({})
const dictionary = useTask()
const codes = {
  browse: [], paid: ['member_payment_status', 'member_sign_status'], account: ['member_sign_status'],
  after: ['member_after_sale_status', 'member_after_sale_type'], invoice: ['finance_invoice_status', 'finance_invoice_type'],
}
onMounted(() => {
  const keys = codes[props.tab]
  if (keys.length) void dictionary.run(async () => {
    dicts.value = await loadDicts(keys)
    if (keys.some(key => !dicts.value[key]?.length)) throw new Error('当前记录的字典配置不完整。')
  })
})
function display(group: string, code: string) {
  return statusText(dictLabels(dicts.value, group), code)
}
function sign(order: UserOrderItem) {
  if (!order.lastAcceptedAt) return display('member_sign_status', 'WAITING')
  const status = display('member_sign_status', order.fullyAccepted ? 'SIGNED' : 'PART_SIGNED')
  return status === '—' ? status : status + ' · ' + when(order.lastAcceptedAt).slice(0, 16)
}

const addresses = ref<Record<string, string>>({})
const shipping = useTask()
watch([orders, allowOrder], ([rows, allowed], _, cleanup) => {
  addresses.value = {}
  if (!props.embedded || !allowed || !['paid', 'account'].includes(props.tab)) return
  const controller = new AbortController()
  cleanup(() => controller.abort())
  const queue = rows.map(row => row.orderNo)
  async function worker() {
    while (queue.length && !controller.signal.aborted) {
      const no = queue.shift()!
      try {
        const order = await getOrder(no, controller.signal)
        if (!controller.signal.aborted && order.order.orderNo === no && canOpenOrder('view', order.order.allowedActions, can)) {
          addresses.value[no] = order.buyerAndShipping.shippingAddress || '—'
        }
      } catch {
        if (!controller.signal.aborted) shipping.error.value = '部分收货地址读取失败'
      }
    }
  }
  for (let i = 0; i < 3; i++) void worker()
}, { immediate: true })

function changePage(next: number) {
  void run(async () => {
    const batch = Math.ceil(next * size / batchSize)
    if (currentBatch.value !== batch) {
      records.value = batch === 1 ? props.detail : await loadDetail(user.value.id, batch)
      currentBatch.value = batch
    }
    page.value = next
  })
}

function view(no: string) {
  if (!allowOrder.value || !no) return
  void run(async () => {
    labels.value ??= await loadOrderLabels()
    if (allowOrder.value) orderNo.value = no
  })
}
</script>

<template>
  <component :is="embedded ? 'div' : EditorDialog" v-bind="dialogProps" @close="emit('close')">
    <div v-if="embedded && tab === 'browse'" class="inline-note">
      <span class="note-ico">i</span>记录用户在小程序每个界面的进入时间与停留时长，用于选品偏好分析。
    </div>
    <div v-if="!embedded && tab === 'account'" class="us-summary">
      <span>账期订单 <b>{{ user.accountOrderCount }}</b> 单</span>
      <span>账期电子合同 <b>{{ user.contractCount }}</b> 份</span>
      <span>账期未付 <b>{{ money(user.accountUnpaidAmount) }}</b></span>
    </div>
    <div class="panel-heading">
      <h2>{{ layout.heading }}</h2>
      <span v-if="layout.total" class="count-badge">共 {{ layout.total }} 条</span>
      <span v-else class="muted">暂无记录</span>
    </div>
    <div v-if="layout.total" class="table-wrap">
      <table class="data-table">
        <thead><tr><th v-for="(header, i) in layout.headers" :key="header"
          :class="{ 'op-cell': i === layout.headers.length - 1 }">{{ header }}</th></tr></thead>
        <tbody v-if="tab === 'browse'">
          <tr v-for="b in visible('browseLogs' in records ? records.browseLogs : [])" :key="b.id">
            <td>{{ b.sourcePage || b.productName || '—' }}</td>
            <td><b>{{ duration(b.durationSeconds) }}</b></td>
            <td class="op-cell">{{ when(b.browsedAt).slice(0, 16) }}</td>
          </tr>
        </tbody>
        <tbody v-else-if="tab === 'paid' || tab === 'account'">
          <tr v-for="o in orders" :key="o.orderNo">
            <td>{{ o.orderNo }}</td><td class="goods">{{ o.goodsSummary.replaceAll('；', '\n') }}</td>
            <td class="money">{{ money(o.payableAmount) }}</td>
            <template v-if="embedded">
              <td>{{ o.lastAcceptedAt ? when(o.lastAcceptedAt).slice(0, 16) : display('member_sign_status', 'WAITING') }}</td>
              <td class="wrap-cell">{{ allowOrder ? addresses[o.orderNo] || '—' : '—' }}</td>
            </template>
            <template v-else>
              <td v-if="tab === 'paid'"><span class="chip" :class="chipTone(o.paid ? 'PAID' : 'UNPAID')">{{ display('member_payment_status', o.paid ? 'PAID' : 'UNPAID') }}</span></td>
              <td>{{ sign(o) }}</td>
            </template>
            <td :class="{ 'op-cell': embedded || tab === 'paid' }">
              <button v-if="allowOrder" class="link-btn" :disabled="busy" @click="view(o.orderNo)">查看明细</button><template v-else>—</template>
            </td>
            <td v-if="!embedded && tab === 'account'" class="op-cell">
              <button v-if="allowOrder" class="link-btn" @click="contracts = true">电子合同</button><template v-else>—</template>
            </td>
          </tr>
        </tbody>
        <tbody v-else-if="tab === 'after'">
          <tr v-for="a in afterSales" :key="a.aftersaleNo">
            <td>{{ a.aftersaleNo }}</td><td>{{ a.goodsSummary || '—' }}</td>
            <template v-if="embedded">
              <td>{{ display('member_after_sale_type', a.aftersaleType) }}</td>
              <td>{{ a.reasonDetail || '—' }}</td>
              <td><span class="chip" :class="chipTone(a.status)">{{ display('member_after_sale_status', a.status) }}</span></td>
            </template>
            <template v-else>
              <td>{{ display('member_after_sale_type', a.aftersaleType) }} · <span class="chip" :class="chipTone(a.status)">{{ display('member_after_sale_status', a.status) }}</span></td>
              <td><span class="chip" :class="'chip-' + a.tone">{{ a.phase }}</span></td>
              <td>{{ a.result }}</td>
              <td>{{ a.returnTrackingNo || (a.phase === '待售后' ? '待销售确认后生成' : '未登记配送信息') }}</td>
              <td>{{ when(a.createdAt).slice(0, 16) }}</td>
            </template>
            <td class="op-cell">
              <button v-if="allowOrder && a.orderNo" class="link-btn" :disabled="busy" @click="view(a.orderNo)">{{ embedded ? '查看明细' : '订单明细' }}</button>
              <span v-else>{{ a.orderNo ? '—' : '未关联订单' }}</span>
            </td>
          </tr>
        </tbody>
        <tbody v-else>
          <tr v-for="iv in invoices" :key="iv.requestNo">
            <td>{{ iv.requestNo }}</td><td>{{ iv.title }}</td><td class="money">{{ money(iv.totalAmount) }}</td>
            <td>{{ display('finance_invoice_type', iv.invoiceType) }}</td>
            <td><span class="chip" :class="chipTone(iv.status)">{{ display('finance_invoice_status', invoiceStatusCode(iv.status)) }}</span></td>
            <td>
              <UserInvoice v-if="allowInvoice && iv.status === 'ISSUED'" :request-no="iv.requestNo" :orders="iv.orders" @order="view" />
              <template v-else>—</template>
            </td>
            <td class="op-cell">
              <template v-if="allowOrder && iv.orders.length">
                <button v-for="no in iv.orders" :key="no" class="link-btn" :disabled="busy" @click="view(no)">{{ iv.orders.length > 1 ? no : '订单明细' }}</button>
              </template>
              <template v-else>—</template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <Pager v-if="layout.total > size || page > 1" numbered :busy="busy" :page="page" :size="size" :total="layout.total" @change="changePage" />
    <div v-if="!embedded && layout.tip" class="us-tip">{{ layout.tip }}</div>
    <template v-if="!embedded" #footer>
      <span v-if="tab !== 'browse'" class="dialog-footer-hint">数据取自{{ ownerType }}维度的真实订单 / 售后 / 发票 / 合同记录</span>
      <button class="btn" @click="emit('close')">关闭</button>
    </template>
  </component>
  <UserContracts v-if="contracts && allowOrder" :detail="detail" @close="contracts = false" />
  <OrderDetailDialog v-if="orderNo && allowOrder && labels" :order-no="orderNo" :labels="labels" mode="view" @close="orderNo = ''" />
</template>

<style scoped>
.table-wrap { margin-bottom: 16px; }
.data-table { min-width: 600px; }
.data-table .goods { white-space: pre-line; }
.muted { color: var(--text-3); }
.inline-note { display: flex; gap: 9px; padding: 11px 13px; border-radius: 10px; background: var(--brand-soft); border: 1px solid var(--line-strong); color: var(--text-2); font-size: 11.5px; line-height: 1.7; margin-bottom: 16px; }
.note-ico { height: 18px; flex: 0 0 18px; border-radius: 6px; background: var(--brand-grad); color: white; text-align: center; font-size: 10px; font-weight: 800; }
.us-tip { margin-top: 12px; padding: 10px 12px; border-radius: 10px; background: var(--brand-soft); border: 1px dashed var(--line-strong); font-size: 10.5px; color: var(--text-2); line-height: 1.7; }
.us-summary { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 14px; }
.us-summary span { padding: 7px 12px; border-radius: 9px; background: var(--surface-2); border: 1px solid var(--line); font-size: 11px; color: var(--text-2); }
.us-summary b { margin-left: 4px; font-size: 14px; color: var(--brand-ink); }
</style>
