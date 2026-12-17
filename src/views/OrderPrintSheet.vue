<script setup lang="ts">
import type { printFields } from './orderPrint'

defineProps<{ fields: ReturnType<typeof printFields> }>()
</script>

<template>
  <article class="order-sheet">
    <h1>{{ fields.title }}</h1>
    <dl>
      <div v-for="[label, value] in fields.facts" :key="label ?? ''">
        <dt>{{ label }}</dt><dd>{{ value || '—' }}</dd>
      </div>
    </dl>
    <table>
      <thead><tr><th v-for="label in fields.headers" :key="label" scope="col">{{ label }}</th></tr></thead>
      <tbody>
        <tr v-for="(row, index) in fields.rows" :key="index">
          <td v-for="(cell, column) in row" :key="column">{{ cell || '—' }}</td>
        </tr>
      </tbody>
    </table>
    <dl class="totals">
      <div v-for="[label, value] in fields.totals" :key="label">
        <dt>{{ label }}</dt><dd>{{ value }}</dd>
      </div>
    </dl>
  </article>
</template>

<style scoped>
.order-sheet { min-width: 620px; font-size: 13px; line-height: 1.65; overflow-wrap: anywhere; }
h1 { margin: 0 0 12px; font-size: 19px; }
dl { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 16px; }
dl div { display: flex; gap: 10px; min-width: 0; }
dl div:last-child:nth-child(odd) { grid-column: 1 / -1; }
dt { flex-shrink: 0; }
dd { min-width: 0; margin: 0; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; }
thead { display: table-header-group; }
tr, dl div, .totals { break-inside: avoid; }
th, td { border: 1px solid #aaa; padding: 6px 4px; text-align: left; font-size: 12px; white-space: pre-line; }
th:first-child, th:nth-child(2) { width: 16%; }
th:nth-child(4), th:nth-child(7) { width: 14%; }
th:nth-child(6) { width: 9%; }
.totals { font-weight: 700; }
.order-print-root { display: none; }
@page order-sheet { size: A4; margin: 14mm; }
@media print {
  /* 打印节点直接挂在 body 下，避开弹窗高度与滚动容器的裁剪。 */
  :global(body:has(> .order-print-root)) { min-height: 0; background: white; color-scheme: light; transition: none; }
  :global(body:has(> .order-print-root) > :not(.order-print-root)) { display: none !important; }
  th, td { font-size: 11px; }
  .order-print-root { display: block; min-width: 0; page: order-sheet; color: black; }
}
</style>
