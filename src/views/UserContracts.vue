<script setup lang="ts">
import { onMounted, onUnmounted, ref, shallowRef } from 'vue'
import { getClubDetail, type ClubDetail } from '../api/clubs'
import { getUserDetail, type UserDetail, type UserOrderItem } from '../api/users'
import { getOrderContract, type OrderContract } from '../api/orderSettings'
import { chipTone, formatOrderAmount, loadOrderLabels, statusText, type OrderLabels } from '../api/orderDisplay'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'
import EditorDialog from '../components/EditorDialog.vue'
import Pager from '../components/Pager.vue'
import OrderContractDialog from './OrderContractDialog.vue'

const props = defineProps<{ detail: UserDetail | ClubDetail }>()
defineEmits<{ close: [] }>()
const user = 'club' in props.detail ? props.detail.club : props.detail.user
const ownerType = 'club' in props.detail ? '俱乐部' : '用户'
const ownerName = 'club' in props.detail ? props.detail.club.name : props.detail.user.displayName
const loadDetail = 'club' in props.detail ? getClubDetail : getUserDetail
const { busy, run, error } = useTask()
const labels = shallowRef<OrderLabels>()
const order = ref('')
const size = 10
const page = ref(1)
const rows = shallowRef<{ item: UserOrderItem; contract?: OrderContract }[]>([])
const agreements = props.detail.accountOrders.filter(item => item.hasContract)
let batch = 1
let closed = false
onUnmounted(() => { closed = true })

// 同一用户或俱乐部的任意一笔账期订单均打开同一份清单。只读取本页合同。
function load(next: number) {
  void run(async () => {
    labels.value ??= await loadOrderLabels()
    const end = Math.min(next * size, user.contractCount)
    while (!closed && can('orders') && agreements.length < end && batch * 50 < user.accountOrderCount) {
      const data = await loadDetail(user.id, batch + 1)
      batch++
      agreements.push(...data.accountOrders.filter(item => item.hasContract))
    }
    const list = agreements.slice((next - 1) * size, end)
    const result = []
    for (let i = 0; i < list.length; i += 3) {
      if (closed || !can('orders')) return
      result.push(...await Promise.all(list.slice(i, i + 3).map(async item => {
        const contract = await getOrderContract(item.orderNo).catch(() => undefined)
        return { item, contract: contract?.orderNo === item.orderNo ? contract : undefined }
      })))
    }
    if (closed) return
    rows.value = result
    page.value = next
    if (result.some(row => !row.contract) || agreements.length < end) error.value = '部分合同读取失败，请重新打开清单。'
  })
}
onMounted(() => load(1))
</script>

<template>
  <EditorDialog size="xl" eyebrow="ACCOUNT CONTRACTS · PER ORDER"
    :title="'账期电子合同 · ' + ownerType + ' ' + (ownerName || '—') + '（共 ' + user.contractCount + ' 份）'" @close="$emit('close')">
    <div class="summary"><span>账期合同数量 <b>{{ user.contractCount }}</b> 份</span><span>与账期订单 1:1</span></div>
    <div class="panel-heading">
      <h2>账期合同清单</h2>
      <span v-if="user.contractCount" class="count-badge">共 {{ user.contractCount }} 条</span>
      <span v-else>暂无记录</span>
    </div>
    <div v-if="user.contractCount" class="table-wrap" :aria-busy="busy">
      <table class="data-table">
        <thead><tr><th>合同编号</th><th>关联订单</th><th>商品</th><th>合同金额</th><th>账期</th><th>状态</th><th>签署人</th><th class="op-cell">操作</th></tr></thead>
        <tbody>
          <tr v-for="{ item, contract } in rows" :key="item.orderNo">
            <td>{{ contract?.contractNo || '—' }}</td><td>{{ item.orderNo }}</td><td>{{ item.goodsSummary }}</td>
            <td class="money">{{ formatOrderAmount(contract?.amount) }}</td>
            <td>{{ contract?.creditDays == null ? '—' : contract.creditDays + ' 天' }}</td>
            <td><span class="chip" :class="chipTone(contract?.status)">{{ statusText(labels?.contractStatus, contract?.status) }}</span></td>
            <!-- 订单归属人不等于合同签署人，当前合同接口没有签署人字段。 -->
            <td>—</td>
            <td class="op-cell"><button class="link-btn" :disabled="busy" @click="order = item.orderNo">查看条款</button></td>
          </tr>
        </tbody>
      </table>
    </div>
    <Pager v-if="user.contractCount > size" numbered :page="page" :size="size" :total="user.contractCount" :busy="busy" @change="load" />
    <template #footer>
      <span class="dialog-footer-hint">数据取自{{ ownerType }}维度的真实订单 / 售后 / 发票 / 合同记录</span>
      <button class="btn" @click="$emit('close')">关闭</button>
    </template>
  </EditorDialog>
  <OrderContractDialog v-if="order && labels && can('orders')" :order-no="order" :labels="labels" @close="order = ''" />
</template>

<style scoped>
.summary { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 14px; }
.summary span { padding: 7px 12px; border-radius: 9px; background: var(--surface-2); border: 1px solid var(--line); font-size: 11px; color: var(--text-2); }
.summary b { margin-left: 4px; font-size: 14px; color: var(--brand-ink); }
</style>
