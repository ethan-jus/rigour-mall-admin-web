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
dl div { display: flex; gap: 10px; }
dt { flex-shrink: 0; }
dd { margin: 0; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; }
tr, dl div, .totals { break-inside: avoid; }
th, td { border: 1px solid #aaa; padding: 6px; text-align: left; font-size: 12px; }
th:first-child, th:nth-child(2) { width: 22%; }
.totals { font-weight: 700; }
.order-print-root { display: none; }
@page order-sheet { size: A4; margin: 14mm; }
@media print {
  /* 打印节点直接挂在 body 下，避开弹窗高度与滚动容器的裁剪。 */
  :global(body:has(> .order-print-root)) { background: white; color-scheme: light; }
  :global(body:has(> .order-print-root) > :not(.order-print-root)) { display: none !important; }
  .order-print-root { display: block; min-width: 0; page: order-sheet; color: black; }
}
</style>
