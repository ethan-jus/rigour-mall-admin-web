<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { getClubDetail, type ClubDetail } from '../api/clubs'
import { getUserDetail, type UserDetail } from '../api/users'
import { afterSaleLabels, invoiceLabels, formatOrderAmount, loadOrderLabels, type OrderLabels } from '../api/orderDisplay'
import { when } from '../api/system'
import { hasGlobalPermission } from '../router'
import { useTask } from '../task'
import OrderContractDialog from '../views/OrderContractDialog.vue'
import OrderDetailDialog from '../views/OrderDetailDialog.vue'
import Pager from './Pager.vue'

const props = defineProps<{ detail: UserDetail | ClubDetail; tab: 'browse' | 'paid' | 'account' | 'after' | 'invoice' }>()
const { run, busy, error } = useTask()
const page = ref(1)
const records = shallowRef(props.detail)
const orderNo = ref('')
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
const workflow: Record<string, string> = {
  PENDING_PAY: '待付款', PENDING_SIGN: '待签约', TO_SHIP: '待出库',
  PARTIAL_SHIPPED: '部分出库', SHIPPED: '待签收', COMPLETED: '已完成',
}
const after: Record<string, string> = {
  ...afterSaleLabels, APPROVED: '已通过', RETURNING: '退回中', INSPECTING: '验收中', COMPLETED: '已完成', CANCELLED: '已取消',
}
const invoices: Record<string, string> = {
  ...invoiceLabels, NEED_SUPPLEMENT: '待补充', REJECTED: '已驳回', CANCELLED: '已取消',
}
const types: Record<string, string> = { VAT_NORMAL: '普票', VAT_SPECIAL: '专票', RETURN_REFUND: '退货退款', EXCHANGE: '换货' }

function changePage(next: number) {
  void run(async () => {
    records.value = 'user' in props.detail
      ? await getUserDetail(props.detail.user.id, next)
      : await getClubDetail(props.detail.club.id, next)
    page.value = next
  })
}
function view(no: string) {
  if (!allowOrder.value) return
  void run(async () => {
    labels.value ??= await loadOrderLabels()
    orderNo.value = no
  })
}
</script>

<template>
  <p v-if="error" role="alert" class="error">{{ error }}</p>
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
          <td>{{ o.paid ? '已结清' : '未结清' }}</td><td>{{ workflow[o.status] || o.status }}</td>
          <td>{{ when(o.createdAt) }}</td><td>{{ !o.lastAcceptedAt ? '未签收' : o.fullyAccepted ? '已签收 · ' + when(o.lastAcceptedAt) : '部分签收' }}</td>
          <td v-if="allowOrder"><button class="link-btn" :disabled="busy" @click="view(o.orderNo)">查看明细</button></td>
          <td v-if="allowOrder && tab === 'account'">
            <button v-if="o.hasContract" class="link-btn" :disabled="busy" @click="contractOrder = o.orderNo">查看条款</button>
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
          <td><button v-if="allowOrder" class="link-btn" :disabled="busy" @click="view(a.orderNo)">{{ a.orderNo }}</button><span v-else>{{ a.orderNo }}</span></td>
          <td>{{ types[a.aftersaleType] || a.aftersaleType }}</td><td>{{ a.reasonDetail || '—' }}</td><td>{{ a.returnTrackingNo || '—' }}</td>
          <td class="money">{{ formatOrderAmount(a.refundAmount) }}</td><td>{{ after[a.status] || a.status }}</td><td>{{ when(a.createdAt) }}</td>
        </tr>
      </tbody>
    </table>
    <table v-else class="sub-table">
      <thead><tr><th>申请单号</th><th>发票抬头</th><th>开票金额</th><th>发票类型</th><th>状态</th><th>申请时间</th><th>关联订单</th></tr></thead>
      <tbody>
        <tr v-if="!records.invoices.length"><td colspan="7" class="sub-empty">暂无开票申请记录</td></tr>
        <tr v-for="iv in records.invoices" :key="iv.requestNo">
          <td>{{ iv.requestNo }}</td><td>{{ iv.title }}</td><td class="money">{{ formatOrderAmount(iv.totalAmount) }}</td>
          <td>{{ types[iv.invoiceType] || iv.invoiceType }}</td><td>{{ invoices[iv.status] || iv.status }}</td><td>{{ when(iv.createdAt) }}</td>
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
  <OrderContractDialog v-if="contractOrder && allowOrder" :order-no="contractOrder" @close="contractOrder = ''" />
  <OrderDetailDialog v-if="orderNo && labels" :order-no="orderNo" :labels="labels" mode="view" @close="orderNo = ''" />
</template>
