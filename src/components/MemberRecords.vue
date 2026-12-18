<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { getClubDetail, type ClubDetail } from '../api/clubs'
import { getUserDetail, type UserDetail } from '../api/users'
import { dictLabels, loadDicts } from '../api/dicts'
import { formatOrderAmount, invoiceStatusCode, loadOrderLabels, statusText, type OrderLabels } from '../api/orderDisplay'
import { when } from '../api/system'
import { hasGlobalPermission } from '../router'
import { useTask } from '../task'
import OrderContractDialog from '../views/OrderContractDialog.vue'
import OrderDetailDialog from '../views/OrderDetailDialog.vue'
import Pager from './Pager.vue'

const props = defineProps<{ detail: UserDetail | ClubDetail; tab: 'browse' | 'paid' | 'account' | 'after' | 'invoice' }>()
const { run, busy } = useTask()
const page = ref(1)
const records = shallowRef(props.detail)
const selectedOrder = ref<{ orderNo: string; focusAfterSaleNo?: string }>()
const contractOrder = ref('')
const labels = shallowRef<OrderLabels>()
const allowOrder = computed(() => hasGlobalPermission('orders'))
const orders = computed(() => props.tab === 'paid' ? records.value.paidOrders : records.value.accountOrders)
const account = computed(() => 'user' in records.value ? records.value.user : records.value.club)
const total = computed(() => {
  const data = records.value
  const owner = account.value
  return {
    browse: 'user' in data ? data.user.browseCount : 0,
    paid: owner.paidOrderCount, account: owner.accountOrderCount,
    after: owner.afterSaleCount, invoice: owner.invoiceCount,
  }[props.tab]
})

// 用户和俱乐部以页签为组件 key，仅读取当前记录所需的字典。
const relatedOrders = ['member_order_status', 'member_payment_status', 'member_sign_status']
const tabCodes = {
  browse: [], paid: relatedOrders, account: relatedOrders,
  after: ['member_after_sale_status', 'member_after_sale_type'],
  invoice: ['finance_invoice_status', 'finance_invoice_type'],
}
const dictionary = useTask()
const tabLabels = shallowRef<Record<string, Record<string, string>>>({})

function loadTabLabels() {
  const codes = tabCodes[props.tab]
  if (!codes.length) return
  void dictionary.run(async () => {
    const dicts = await loadDicts(codes)
    tabLabels.value = Object.fromEntries(codes.map(code => [code, dictLabels(dicts, code)]))
    if (codes.some(code => !Object.keys(tabLabels.value[code]).length)) throw new Error('当前页签的字典配置不完整。')
  })
}
onMounted(loadTabLabels)

function display(group: string, code: string | null) {
  return statusText(tabLabels.value[group] ?? {}, code)
}

type MemberOrder = UserDetail['paidOrders'][number] | ClubDetail['paidOrders'][number]

function paymentStatus(order: MemberOrder) {
  if (order.status === 'CANCELLED' || order.status === 'CLOSED') return 'CANCELED'
  return order.paid ? 'PAID' : 'UNPAID'
}

// 账期签约放行后可先履约再付款，现金订单未付款时不展示履约状态。
function workflow(order: MemberOrder) {
  if (!order.paid && order.payMode === 'CASH') return '—'
  if (!['TO_SHIP', 'PARTIAL_SHIPPED', 'SHIPPED', 'COMPLETED'].includes(order.status)) return '—'
  return display('member_order_status', order.status)
}

function signStatus(order: MemberOrder) {
  if (!order.lastAcceptedAt) return display('member_sign_status', 'WAITING')
  if (!order.fullyAccepted) return display('member_sign_status', 'PART_SIGNED')
  const label = display('member_sign_status', 'SIGNED')
  return label === '—' ? label : label + ' · ' + when(order.lastAcceptedAt)
}

function changePage(next: number) {
  void run(async () => {
    records.value = 'user' in props.detail
      ? await getUserDetail(props.detail.user.id, next)
      : await getClubDetail(props.detail.club.id, next)
    page.value = next
  })
}
function view(no: string, target: 'order' | 'contract' = 'order', focusAfterSaleNo?: string) {
  if (!allowOrder.value) return
  void run(async () => {
    labels.value ??= await loadOrderLabels()
    if (!allowOrder.value) return
    if (target === 'contract') contractOrder.value = no
    else selectedOrder.value = { orderNo: no, focusAfterSaleNo }
  })
}
</script>

<template>
  <button v-if="dictionary.error.value" type="button" class="link-btn" @click="loadTabLabels">重新加载字典</button>
  <p v-if="tab === 'account'">
    账期订单 {{ account.accountOrderCount }} 单 · 电子合同 {{ account.contractCount }} 份 · 账期未付 {{ formatOrderAmount(account.accountUnpaidAmount) }}
  </p>
  <div class="sub-table-wrap">
    <table v-if="tab === 'browse' && 'user' in records" class="sub-table">
      <thead><tr><th>小程序界面</th><th>浏览商品</th><th>停留时长</th><th>访问时间</th></tr></thead>
      <tbody>
        <tr v-if="!records.browseLogs.length"><td colspan="4" class="sub-empty">暂无浏览行为记录</td></tr>
        <tr v-for="b in records.browseLogs" :key="b.id">
          <td>{{ b.sourcePage || '—' }}</td><td>{{ b.productName }}</td>
          <td>{{ b.durationSeconds == null ? '未采集' : b.durationSeconds + ' 秒' }}</td>
          <td>{{ when(b.browsedAt) }}</td>
        </tr>
      </tbody>
    </table>
    <table v-else-if="tab === 'paid' || tab === 'account'" class="sub-table">
      <thead><tr><th>订单编号</th><th>商品明细</th><th>订单金额</th><th>支付状态</th><th>订单状态</th><th>下单时间</th><th>签收状态</th><th v-if="allowOrder">订单明细</th><th v-if="allowOrder && tab === 'account'">电子合同</th></tr></thead>
      <tbody>
        <tr v-if="!orders.length"><td :colspan="allowOrder ? (tab === 'account' ? 9 : 8) : 7" class="sub-empty">暂无相关订单记录</td></tr>
        <tr v-for="o in orders" :key="o.orderNo">
          <td>{{ o.orderNo }}</td><td>{{ o.goodsSummary }}</td><td class="money">{{ formatOrderAmount(o.payableAmount) }}</td>
          <td>{{ display('member_payment_status', paymentStatus(o)) }}</td><td>{{ workflow(o) }}</td>
          <td>{{ when(o.createdAt) }}</td><td>{{ signStatus(o) }}</td>
          <td v-if="allowOrder"><button class="link-btn" :disabled="busy" @click="view(o.orderNo)">查看明细</button></td>
          <td v-if="allowOrder && tab === 'account'">
            <button v-if="o.hasContract" class="link-btn" :disabled="busy" @click="view(o.orderNo, 'contract')">查看条款</button>
            <span v-else>暂无有效合同</span>
          </td>
        </tr>
      </tbody>
    </table>
    <table v-else-if="tab === 'after'" class="sub-table">
      <thead><tr><th>售后单号</th><th>售后商品</th><th>关联订单</th><th>类型</th><th>原因说明</th><th>退货物流单号</th><th>退款金额</th><th>状态</th><th>申请时间</th></tr></thead>
      <tbody>
        <tr v-if="!records.afterSales.length"><td colspan="9" class="sub-empty">暂无售后申请记录</td></tr>
        <tr v-for="a in records.afterSales" :key="a.aftersaleNo">
          <td>{{ a.aftersaleNo }}</td><td>{{ a.goodsSummary || '—' }}</td>
          <td><button v-if="allowOrder" class="link-btn" :disabled="busy" @click="view(a.orderNo, 'order', a.aftersaleNo)">{{ a.orderNo }}</button><span v-else>{{ a.orderNo }}</span></td>
          <td>{{ display('member_after_sale_type', a.aftersaleType) }}</td><td>{{ a.reasonDetail || '—' }}</td><td>{{ a.returnTrackingNo || '—' }}</td>
          <td class="money">{{ formatOrderAmount(a.refundAmount) }}</td><td>{{ display('member_after_sale_status', a.status) }}</td><td>{{ when(a.createdAt) }}</td>
        </tr>
      </tbody>
    </table>
    <table v-else class="sub-table">
      <thead><tr><th>申请单号</th><th>发票抬头</th><th>开票金额</th><th>发票类型</th><th>状态</th><th>申请时间</th><th>关联订单</th></tr></thead>
      <tbody>
        <tr v-if="!records.invoices.length"><td colspan="7" class="sub-empty">暂无开票申请记录</td></tr>
        <tr v-for="iv in records.invoices" :key="iv.requestNo">
          <td>{{ iv.requestNo }}</td><td>{{ iv.title }}</td><td class="money">{{ formatOrderAmount(iv.totalAmount) }}</td>
          <td>{{ display('finance_invoice_type', iv.invoiceType) }}</td><td>{{ display('finance_invoice_status', invoiceStatusCode(iv.status)) }}</td><td>{{ when(iv.createdAt) }}</td>
          <td>
            <template v-if="iv.orderNos && allowOrder">
              <button v-for="no in iv.orderNos.split(',')" :key="no" class="link-btn" :disabled="busy" @click="view(no)">{{ no }}</button>
            </template>
            <span v-else>{{ iv.orderNos || '—' }}</span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
  <Pager v-if="total > 50 || page > 1" :page="page" :total="total" :size="50" @change="changePage" />
  <OrderContractDialog v-if="contractOrder && allowOrder && labels" :labels="labels" :order-no="contractOrder" @close="contractOrder = ''" />
  <OrderDetailDialog v-if="selectedOrder?.orderNo && allowOrder && labels" :order-no="selectedOrder.orderNo"
    :focus-after-sale-no="selectedOrder.focusAfterSaleNo" :labels="labels" mode="view" @close="selectedOrder = undefined" />
</template>
