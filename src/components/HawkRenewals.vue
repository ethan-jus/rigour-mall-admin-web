<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { hawkTime, listHawkRenewals, type HawkClub, type RenewalRecord } from '../api/hawk'
import { useTask } from '../task'
import EditorDialog from './EditorDialog.vue'
import Pager from './Pager.vue'

const props = defineProps<{ club: HawkClub }>()
defineEmits<{ close: [] }>()
const { busy, error, run } = useTask()
const controller = new AbortController()
const source = { MALL_MINI: '瑞盖商城', BILLIARDS_MINI: '台球助手' }
const payment = { UNPAID: '待支付', PAID: '已支付', CLOSED: '已关闭' }
const fulfillment = { PENDING: '待生效', SUCCESS: '已生效', ERROR: '待人工处理' }
const money = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })
const blank = () => ({ sn: '', orderNo: '', orderSource: '', payStatus: '', fulfillStatus: '', fromDate: '', toDate: '' })
const fields = ref(blank())
let applied = blank()
const rows = ref<RenewalRecord[]>([])
const detail = ref<RenewalRecord>()
const page = ref(1)
const total = ref(0)

function load(target: number) {
  return run(async () => {
    rows.value = []
    total.value = 0
    const data = await listHawkRenewals({ ...applied, clubId: props.club.clubId }, target, controller.signal)
    rows.value = data.items
    total.value = data.total
    page.value = target
  })
}

function search(reset = false) {
  if (busy.value) return
  if (reset) fields.value = blank()
  applied = { ...fields.value }
  void load(1)
}

function inspect(orderNo: string) {
  return run(async () => {
    const data = await listHawkRenewals({ clubId: props.club.clubId, orderNo }, 1, controller.signal)
    const order = data.items.find(row => row.orderNo === orderNo)
    if (!order) throw new Error('订单已不可见，请刷新列表')
    detail.value = order
  })
}

onMounted(() => load(1))
onBeforeUnmount(() => controller.abort())
</script>

<template>
  <EditorDialog size="xl" eyebrow="设备续约记录" :title="club.clubName || '台球俱乐部'" @close="$emit('close')">
    <form class="panel filter-panel" @submit.prevent="search()">
      <div class="filter-row">
        <label class="field"><span>订单号</span><input v-model.trim="fields.orderNo" maxlength="32" pattern="DR[a-f0-9]{30}" /></label>
        <label class="field"><span>设备 SN</span><input v-model.trim="fields.sn" maxlength="64" /></label>
        <label class="field"><span>来源</span><select v-model="fields.orderSource">
          <option value="">全部来源</option>
          <option v-for="(label, key) in source" :key="key" :value="key">{{ label }}</option>
        </select></label>
        <label class="field"><span>支付状态</span><select v-model="fields.payStatus">
          <option value="">全部支付状态</option>
          <option v-for="(label, key) in payment" :key="key" :value="key">{{ label }}</option>
        </select></label>
        <label class="field"><span>生效状态</span><select v-model="fields.fulfillStatus">
          <option value="">全部生效状态</option>
          <option v-for="(label, key) in fulfillment" :key="key" :value="key">{{ label }}</option>
        </select></label>
        <label class="field"><span>下单起日</span><input v-model="fields.fromDate" type="date" :max="fields.toDate" /></label>
        <label class="field"><span>下单止日</span><input v-model="fields.toDate" type="date" :min="fields.fromDate" /></label>
        <div class="filter-actions">
          <button class="btn btn-primary" :disabled="busy">查询</button>
          <button type="button" class="btn" :disabled="busy" @click="search(true)">重置</button>
        </div>
      </div>
    </form>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <section class="panel" :aria-busy="busy">
      <div v-if="!rows.length" class="empty-state">{{ busy ? '正在查询…' : error ? '读取失败' : '暂无续约记录' }}</div>
      <template v-else>
        <div class="table-wrap">
          <table class="data-table" aria-label="续约记录">
            <thead><tr><th>订单号 / 下单时间</th><th>来源</th><th>台数</th><th>金额</th><th>支付</th><th>生效</th><th>操作</th></tr></thead>
            <tbody>
              <tr v-for="row in rows" :key="row.orderNo">
                <td>{{ row.orderNo }}<span class="cell-sub">{{ hawkTime(row.createdAt) }}</span></td>
                <td>{{ source[row.orderSource] }}</td>
                <td>{{ row.deviceCount }}</td>
                <td class="money">{{ money.format(row.totalAmount) }}</td>
                <td>{{ payment[row.payStatus] }}</td>
                <td>{{ row.payStatus === 'PAID' ? fulfillment[row.fulfillStatus] : '—' }}</td>
                <td><button class="link-btn" :disabled="busy" @click="inspect(row.orderNo)">查看明细</button></td>
              </tr>
            </tbody>
          </table>
        </div>
        <Pager :page="page" :size="20" :total="total" @change="load" />
      </template>
    </section>
    <EditorDialog v-if="detail" size="lg" eyebrow="逐台续约明细" :title="detail.orderNo" @close="detail = undefined">
      <p>支付时间 {{ hawkTime(detail.paidAt) }} · 生效时间 {{ hawkTime(detail.fulfilledAt) }}</p>
      <p v-if="detail.errorCode" class="error">异常代码 {{ detail.errorCode }}</p>
      <div class="table-wrap">
        <table class="data-table renewal-lines" aria-label="续约设备明细">
          <thead><tr><th>设备 / SN</th><th>原到期日</th><th>{{ detail.fulfilledAt ? '新到期日' : '计划到期日' }}</th><th>月数</th><th>金额</th></tr></thead>
          <tbody>
            <tr v-for="line in detail.lines" :key="line.deviceId">
              <td>{{ line.name }}<span class="cell-sub">{{ line.sn }}</span></td>
              <td>{{ line.originalEnd }}</td><td>{{ line.newEnd }}</td>
              <td>{{ line.months }}</td><td>{{ money.format(line.amount) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </EditorDialog>
  </EditorDialog>
</template>

<style scoped>
.renewal-lines { min-width: 0; }
.renewal-lines td:first-child { min-width: 120px; white-space: normal; overflow-wrap: anywhere; }
</style>
