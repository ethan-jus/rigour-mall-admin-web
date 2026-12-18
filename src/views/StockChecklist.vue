<script setup lang="ts">
import SupplyPages from '../components/SupplyPages.vue'
import { computed, ref } from 'vue'
import { exportChecklist, exportPending, pending, pendingLines, printableChecklist, type Transfer } from '../api/inventory'
import type { Sku } from '../api/supply'
import type { Warehouse } from '../api/warehouses'
import { useTask } from '../task'
import StockSku from './StockSku.vue'
import type { PagePositions } from './supplyMemory'

const props = defineProps<{
  warehouse: Warehouse
  transfers: Transfer[]
  skus: Map<string, Sku>
  transfer?: Transfer
}>()
const { busy, run } = useTask()
const all = ref(!props.transfer)
const positions: PagePositions = new Map()
const listKey = computed(() => all.value ? 'pending' : 'transfer')
const scope = computed(() => all.value ? undefined : props.transfer)
const rows = computed(() => {
  const current = scope.value
  return current
    ? current.items.map((item) => ({ transfer: current, item }))
    : pendingLines(props.transfers, props.warehouse.id)
})
const canSwitch = props.transfer?.toWarehouseId === props.warehouse.id
function download(print: boolean) {
  void run(async () => {
    const id = props.warehouse.id
    const transfer = scope.value
    if (!print) return transfer ? exportChecklist(id, transfer) : exportPending(id)
    const html = await printableChecklist(id, transfer)
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = '调拨核货清单-' + (transfer?.transferNo || '本仓全部待入库') + '.html'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }, '已下载清单，库存未变更')
}
</script>
<template>
  <div class="form-stack">
    <div class="button-row">
      <b>{{ scope?.toName || warehouse.name }} · {{ scope ? '当前单据' : '本仓全部待入库' }}（{{ rows.length }} 项）</b>
      <template v-if="canSwitch">
        <button :class="['btn btn-sm', { 'btn-soft': !all }]" :disabled="busy" :aria-pressed="!all" @click="all = false">当前单据</button>
        <button :class="['btn btn-sm', { 'btn-soft': all }]" :disabled="busy" :aria-pressed="all" @click="all = true">本仓全部待入库</button>
      </template>
    </div>
    <SupplyPages :key="listKey" :list-key="listKey" :positions="positions"
      :busy="busy" :rows="rows" v-slot="{ part, offset }">
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>序号</th><th>调拨单号 / 运单</th><th>商品 / 编码</th><th>调出仓库</th><th>包装参考</th><th>发出</th><th>待核件数</th><th>核对提示</th></tr></thead>
          <tbody>
            <tr v-for="({ transfer: t, item }, i) in part" :key="t.id + '-' + item.id">
              <td class="idx">{{ offset + i + 1 }}</td>
              <td>{{ t.transferNo }}<span class="cell-sub">{{ t.carrierName }} · {{ t.trackingNo }}</span></td>
              <td class="wrap-cell">
                <StockSku :id="item.skuId" :sku="skus.get(item.skuId)" />
                <span class="cell-sub">来源批次 {{ item.lotId || '—' }}</span>
              </td>
              <td>{{ t.fromName }}</td><td>{{ item.packQty ? item.packQty + ' 件 / 箱' : '—' }}</td>
              <td>{{ item.shippedQty }} 件</td><td><b>{{ pending(item) }}</b> 件</td>
              <td>{{ pending(item) ? '核对商品、数量及包装' : '已核清' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </SupplyPages>
    <p class="inline-note">
      {{ all ? '汇总本仓全部待收调拨行，不受列表筛选和分页影响。' : '包含本单全部商品，已核清的行无需再次签收。' }}
      点击下载时读取最新数据。打开可打印版后，可打印或保存为 PDF。
    </p>
    <div class="button-row">
      <button class="btn btn-soft" :disabled="busy || !rows.length" @click="download(true)">下载核对清单（可打印）</button>
      <button class="btn" :disabled="busy || !rows.length" @click="download(false)">下载 Excel 清单（CSV）</button>
    </div>
  </div>
</template>
<style scoped>
.form-stack { grid-template-columns: minmax(0, 1fr); gap: 10px; }
.table-wrap { max-height: 280px; }
.data-table { min-width: 680px; }
.button-row b { margin-right: auto; }
</style>
