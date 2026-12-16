<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { formatCatalogTime } from '../api/catalogTime'
import { choices, dictLabel } from '../api/dicts'
import { statusGroup, type LedgerStatus } from '../api/ledgers'
import { formatOrderAmount as money, loadOrderLabels, type OrderLabels } from '../api/orderDisplay'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'
import BatchCollectionDialog from '../views/BatchCollectionDialog.vue'
import LedgerDialog from '../views/LedgerDialog.vue'
import LedgerHeader from '../views/LedgerHeader.vue'
import LedgerList from '../views/LedgerList.vue'
import OrderDetailDialog from '../views/OrderDetailDialog.vue'
import { canCollect } from '../views/ledgerForm'
import { useLedger } from '../views/useLedger'

const { table, labels, query, notice, load, busy, error, downloadList, exporting, exportError } = useLedger('receivables')
const dialog = ref<{ no: string; mode: 'view' | 'confirm' }>()
const order = shallowRef<{ no: string; labels: OrderLabels }>()
const orderTask = useTask()
const chosen = ref<string[]>([])
const batch = ref(false)
const available = computed(() => table.value?.items.filter(canCollect) ?? [])
const selected = computed(() => available.value.filter(row => chosen.value.includes(row.receivableNo)))
watch(table, () => { chosen.value = [] })

const group = statusGroup.receivables
const tabs = computed(() => {
  const s = table.value?.summary
  if (!s) return []
  const counts: Record<LedgerStatus, number> = {
    OPEN: s.openCount, PARTIAL_PAID: s.partialCount, PAID: s.paidCount, CLOSED: s.closedCount,
  }
  const all = Object.values(counts).reduce((total, n) => total + n, 0)
  return [{ code: undefined, label: '全部', count: all },
    ...choices(labels.value, group).map(({ code, label }) => {
      const status = code as LedgerStatus
      return { code: status, label, count: counts[status] }
    })]
})

function showOrder(no: string) {
  if (can('orders')) void orderTask.run(async () => {
    order.value = { no, labels: await loadOrderLabels() }
  })
}

function saved(message: string) {
  dialog.value = undefined
  batch.value = false
  void load(undefined, undefined, message)
}
</script>

<template>
  <template v-if="can('receivables')">
    <LedgerHeader kind="receivables" :labels="labels" :summary="table?.summary" :applied="query" :busy="busy"
      :exporting="exporting" :error="exportError" :notice="notice" @search="load(1, $event)" @download="downloadList">
      <button v-if="can('receivables.batchConfirm') && available.length" class="btn btn-primary" type="button" :disabled="!selected.length" @click="batch = true">
        ✓ 批量确认收款{{ selected.length ? '（' + selected.length + '）' : '' }}
      </button>
    </LedgerHeader>
    <p v-if="orderTask.error.value" class="error" role="alert">{{ orderTask.error.value }}</p>
    <LedgerList kind="receivables" :table="table" :busy="busy" :error="error" :exporting="exporting"
      @retry="load()" @page="load($event)" @download="downloadList">
      <template #tabs>
        <nav v-if="tabs.length" class="tabs" aria-label="收款状态">
          <button v-for="tab in tabs" :key="tab.code || 'all'" type="button" class="tab" :class="{ 'is-active': query.status === tab.code }"
            :aria-pressed="query.status === tab.code" @click="load(1, { ...query, status: tab.code })">
            {{ tab.label }} <span class="tab-count">{{ tab.count }}</span>
          </button>
        </nav>
      </template>
      <template v-if="table">
        <thead><tr>
          <th v-if="can('receivables.batchConfirm') && available.length" scope="col">
            <input type="checkbox" aria-label="全选本页可确认的账期订单" :checked="available.length > 0 && selected.length === available.length"
              :indeterminate="selected.length > 0 && selected.length < available.length"
              @change="chosen = chosen.length === available.length ? [] : available.map(row => row.receivableNo)" />
          </th>
          <th scope="col">序号</th><th scope="col">账款编号</th><th scope="col">订单编号</th><th scope="col">俱乐部</th>
          <th scope="col">下单用户</th><th scope="col">支付方式</th><th scope="col">应收金额</th><th scope="col">已收金额</th>
          <th scope="col">未收金额</th><th scope="col">账期到期日</th><th scope="col">逾期天数</th><th scope="col">收款状态</th>
          <th scope="col" title="最近一次收款确认时间">付款时间</th><th scope="col" class="op-cell">操作</th>
        </tr></thead>
        <tbody>
          <tr v-for="(row, index) in table.items" :key="row.receivableNo">
            <td v-if="can('receivables.batchConfirm') && available.length">
              <input v-if="canCollect(row)" v-model="chosen" type="checkbox" :aria-label="'选择 ' + row.receivableNo" :value="row.receivableNo" />
            </td>
            <td class="idx">{{ (table.page - 1) * table.size + index + 1 }}</td>
            <td><strong>{{ row.receivableNo }}</strong></td>
            <td>
              <button v-if="can('orders')" class="link-btn" type="button" :disabled="orderTask.busy.value" @click="showOrder(row.orderNo)">{{ row.orderNo }}</button>
              <span v-else>{{ row.orderNo }}</span>
              <small v-if="row.transactionNo">流水号 {{ row.transactionNo }}</small>
            </td>
            <td class="wrap-cell">{{ row.clubName || '—' }}</td><td>{{ row.buyerName || '—' }}</td>
            <td><span v-if="row.payMode" class="chip" :class="row.payMode === 'CASH' ? 'chip-info' : 'chip-warn'">{{ dictLabel(labels, 'trade_order_pay_mode', row.payMode) }}</span><span v-else>—</span></td>
            <td class="money">{{ money(row.amount) }}</td><td class="money">{{ money(row.paidAmount) }}</td><td class="money">{{ money(row.unpaidAmount) }}</td>
            <td>{{ row.dueDate || '—' }}</td><td><b v-if="row.overdueDays > 0" class="overdue">{{ row.overdueDays }} 天</b><span v-else>—</span></td>
            <td><span class="chip" :class="row.status === 'PAID' ? 'chip-success' : row.status === 'CLOSED' ? 'chip-muted' : 'chip-warn'">{{ dictLabel(labels, group, row.status) }}</span></td>
            <td class="confirmed-at">{{ formatCatalogTime(row.confirmedAt) }}</td>
            <td class="op-cell">
              <button type="button" class="link-btn" @click="dialog = { no: row.receivableNo, mode: 'view' }">查看</button>
              <button v-if="can('receivables.confirm') && canCollect(row)" type="button" class="link-btn" @click="dialog = { no: row.receivableNo, mode: 'confirm' }">确认收款</button>
            </td>
          </tr>
        </tbody>
      </template>
    </LedgerList>
    <LedgerDialog v-if="dialog" :receivable-no="dialog.no" :mode="dialog.mode" :labels="labels" @saved="saved" @close="dialog = undefined" />
    <BatchCollectionDialog v-if="batch && can('receivables.batchConfirm')" :items="selected" :labels="labels" @close="batch = false" @saved="saved" />
    <OrderDetailDialog v-if="order && can('orders')" :order-no="order.no" :labels="order.labels" @close="order = undefined" @saved="order = undefined; load()" />
  </template>
</template>

<style scoped>
.overdue { color: var(--danger); }
@media (min-width: 801px) {
  .data-table th, .data-table td { padding-inline: 7px; }
  .data-table .confirmed-at { min-width: 84px; max-width: 98px; line-height: 1.5; white-space: normal; }
}
input[type=checkbox] { accent-color: var(--brand); cursor: pointer; }
</style>
