<script setup lang="ts">
import { coverageText, locationText, type Warehouse, type Region } from '../api/warehouses'
defineProps<{ row: Warehouse; regions: Map<string, Region> }>()
</script>
<template>
  <dl class="warehouse-facts">
    <div><dt>仓库编号</dt><dd>{{ row.warehouseCode }}</dd></div>
    <div><dt>仓库名称</dt><dd>{{ row.name }}</dd></div>
    <div><dt>仓库类型</dt><dd>{{ row.warehouseType === 'HQ' ? '总部仓' : '本地仓' }}</dd></div>
    <div><dt>负责人</dt><dd>{{ row.ownerName || '—' }}</dd></div>
    <div><dt>电话</dt><dd>{{ row.contactPhone || '—' }}</dd></div>
    <div><dt>所在区域</dt><dd>{{ locationText(row, regions) || '—' }}</dd></div>
    <div><dt>详细地址</dt><dd>{{ row.address || '—' }}</dd></div>
    <div><dt>仓库面积</dt><dd>{{ row.areaM2 == null ? '—' : row.areaM2 + ' m²' }}</dd></div>
    <div><dt>租期起始</dt><dd>{{ row.leaseStart || '—' }}</dd></div>
    <div><dt>租期结束</dt><dd>{{ row.leaseEnd || '—' }}</dd></div>
    <div><dt>仓库状态</dt><dd><span :class="['chip', row.status === 'ENABLED' ? 'chip-success' : 'chip-muted']">
      {{ row.status === 'ENABLED' ? '使用中' : '停止使用' }}</span></dd></div>
    <div><dt>是否满仓</dt><dd><span :class="['chip', row.full ? 'chip-warn' : 'chip-muted']">{{ row.full ? '是' : '否' }}</span></dd></div>
    <div><dt>覆盖用户范围</dt><dd>{{ coverageText(row, regions) }}</dd></div>
    <div><dt>库存（件）</dt><dd>可用 {{ row.availableQty }} · 占用 {{ row.reservedQty }} · 在途 {{ row.inTransitQty }}</dd></div>
    <div><dt>备注</dt><dd>{{ row.remark || '—' }}</dd></div>
  </dl>
</template>
<style scoped>
.warehouse-facts { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:1px; background:var(--line);
  border:1px solid var(--line); border-radius:12px; overflow:hidden; margin:0 0 20px; }
.warehouse-facts div { padding:11px 14px; background:var(--surface); }
dt { font-size:11px; color:var(--text-3); }
dd { margin:5px 0 0; font-weight:700; overflow-wrap:anywhere; }
@media(max-width:600px) { .warehouse-facts { grid-template-columns:1fr 1fr; } }
</style>
