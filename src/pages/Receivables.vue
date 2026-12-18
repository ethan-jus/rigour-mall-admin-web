<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { formatCatalogTime } from '../api/catalogTime'
import { choices, dictLabel } from '../api/dicts'
import { statusGroup, type LedgerStatus } from '../api/ledgers'
import { formatOrderAmount as money } from '../api/orderDisplay'
import { hasGlobalPermission as can } from '../router'
import BatchCollectionDialog from '../views/BatchCollectionDialog.vue'
import LedgerDialog from '../views/LedgerDialog.vue'
import LedgerHeader from '../views/LedgerHeader.vue'
import LedgerList from '../views/LedgerList.vue'
import { useFinanceOrder } from '../views/useFinanceOrder'
import OrderDetailDialog from '../views/OrderDetailDialog.vue'
import { canCollect, collectionNotice, collectionTotal, receivableOverdueDays } from '../views/ledgerForm'
import { useLedger } from '../views/useLedger'

const { table, labels, query, load, busy, error, downloadList, exporting } = useLedger('receivables')
const dialog = ref<{ no: string; mode: 'view' | 'confirm' }>()
const chosen = ref<string[]>([])
const batch = ref(false)
const canBatch = computed(() => can('receivables.batchConfirm'))
const available = computed(() => table.value?.items.filter(canCollect) ?? [])
const selected = computed(() => available.value.filter(row => chosen.value.includes(row.receivableNo)))
const total = computed(() => collectionTotal(selected.value))
watch([table, canBatch], () => { chosen.value = [] })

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

const { order, openingOrder, showOrder, closeOrder } = useFinanceOrder(() =>
  can('receivables') && can('orders') && !busy.value && !dialog.value && !batch.value,
)

function saved(message: string) {
  dialog.value = undefined
  batch.value = false
  void load(undefined, undefined, message)
}
</script>

<template>
  <template v-if="can('receivables')">
    <LedgerHeader kind="receivables" :labels="labels" :summary="table?.summary" :applied="query" :busy="busy"
      :exporting="exporting" @search="load(1, $event)" @download="downloadList">
      <template v-if="canBatch">
        <span v-if="table" class="batch-hint">{{ available.length ? '仅选本页可收款的账期单' : '本页暂无可确认的账期单' }}</span>
        <span class="batch-total" role="status">本页已选 {{ selected.length }} 笔 · 合计 {{ money(total) }}</span>
        <button class="btn btn-primary" type="button" :disabled="busy || !selected.length" @click="batch = true">
          ✓ 批量确认收款
        </button>
      </template>
    </LedgerHeader>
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
        <colgroup>
          <col v-if="canBatch" style="width: 30px" /><col style="width: 34px" />
          <col span="2" /><col span="2" style="width: 6%" /><col style="width: 6.8%" />
          <col span="3" style="width: 6.8%" /><col style="width: 80px" /><col style="width: 54px" />
          <col style="width: 6.8%" /><col style="width: 82px" /><col style="width: var(--pin-right)" />
        </colgroup>
        <thead><tr>
          <th v-if="canBatch" class="selection" scope="col" :title="available.length ? '全选本页可确认的账期订单' : '本页暂无可确认的账期订单'">
            <input type="checkbox" aria-label="全选本页可确认的账期订单" :disabled="!available.length"
              :checked="available.length > 0 && selected.length === available.length"
              :indeterminate="selected.length > 0 && selected.length < available.length"
              @change="chosen = selected.length === available.length ? [] : available.map(row => row.receivableNo)" />
          </th>
          <th scope="col">序号</th><th scope="col">账款编号</th><th scope="col">订单编号</th><th scope="col">俱乐部</th>
          <th scope="col">下单用户</th><th scope="col">支付方式</th><th scope="col">应收金额</th><th scope="col">已收金额</th>
          <th scope="col">未收金额</th><th scope="col">账期到期日</th><th scope="col">逾期天数</th><th scope="col">收款状态</th>
          <th scope="col" title="最近一次收款确认时间">付款时间</th><th scope="col" class="op-cell">操作</th>
        </tr></thead>
        <tbody>
          <tr v-if="!table.items.length"><td :colspan="canBatch ? 15 : 14"><div class="empty-state" role="status">暂无符合条件的账款</div></td></tr>
          <tr v-for="(row, index) in table.items" :key="row.receivableNo">
            <td v-if="canBatch" class="selection" :title="collectionNotice(row)">
              <input v-model="chosen" type="checkbox" :disabled="!canCollect(row)" :value="row.receivableNo"
                :aria-label="canCollect(row) ? '选择 ' + row.receivableNo : [row.receivableNo, collectionNotice(row)].filter(Boolean).join(' · ')" />
            </td>
            <td class="idx">{{ (table.page - 1) * table.size + index + 1 }}</td>
            <td><strong>{{ row.receivableNo }}</strong></td>
            <td>
              <button v-if="can('orders')" class="link-btn" type="button" :disabled="openingOrder === row.orderNo"
                :aria-busy="openingOrder === row.orderNo" @click="showOrder(row.orderNo)">
                {{ row.orderNo }}<span v-if="openingOrder === row.orderNo" role="status"> · 正在打开…</span>
              </button>
              <span v-else>{{ row.orderNo }}</span>
            </td>
            <td class="wrap-cell">{{ row.clubName || '—' }}</td><td>{{ row.buyerName || '—' }}</td>
            <td><span v-if="row.payMode" class="chip" :class="row.payMode === 'CASH' ? 'chip-info' : 'chip-warn'">{{ dictLabel(labels, 'trade_order_pay_mode', row.payMode) }}</span><span v-else>—</span></td>
            <td class="money">{{ money(row.amount) }}</td><td class="money">{{ money(row.paidAmount) }}</td><td class="money">{{ money(row.unpaidAmount) }}</td>
            <td>{{ row.dueDate || '—' }}</td><td><b v-if="receivableOverdueDays(row)" class="overdue">{{ row.overdueDays }} 天</b><span v-else>—</span></td>
            <td><span class="chip" :class="row.status === 'PAID' ? 'chip-success' : row.status === 'CLOSED' ? 'chip-muted' : 'chip-warn'">{{ dictLabel(labels, group, row.status) }}</span></td>
            <td class="confirmed-at">{{ formatCatalogTime(row.confirmedAt) }}</td>
            <td class="op-cell">
              <button type="button" class="link-btn" @click="dialog = { no: row.receivableNo, mode: 'view' }">查看</button>
              <button v-if="can('receivables.confirm') && canCollect(row)" type="button" class="link-btn" @click="dialog = { no: row.receivableNo, mode: 'confirm' }">确认收款</button>
              <small v-else-if="collectionNotice(row)">{{ collectionNotice(row) }}</small>
              <small v-else-if="canCollect(row)">{{ canBatch ? '仅可批量确认' : '无收款确认权限' }}</small>
            </td>
          </tr>
        </tbody>
      </template>
    </LedgerList>
    <LedgerDialog v-if="dialog && (dialog.mode === 'view' || can('receivables.confirm'))" :receivable-no="dialog.no" :mode="dialog.mode" :labels="labels" @saved="saved" @close="dialog = undefined" />
    <BatchCollectionDialog v-if="batch && can('receivables.batchConfirm')" :items="selected" :labels="labels" @close="batch = false" @saved="saved" />
    <OrderDetailDialog v-if="order && can('orders')" :order-no="order.no" :labels="order.labels" @close="closeOrder" @saved="closeOrder(); load()" />
  </template>
</template>

<style scoped>
.data-table td .overdue { color: var(--danger); }
.batch-hint, .batch-total { font-size: 12px; color: var(--text-2); font-variant-numeric: tabular-nums; }
.data-table .selection { width: 30px; text-align: center; }
.selection input { width: 16px; height: 16px; margin: 0; vertical-align: middle; accent-color: var(--brand); cursor: pointer; }
.selection input:disabled { cursor: not-allowed; }
</style>
