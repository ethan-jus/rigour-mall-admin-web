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

<style scoped src="./orderPrintSheet.css"></style>
<style scoped>
.order-print-root { display: none; }
@page order-sheet { size: A4; margin: 14mm; }
@media print {
  /* 浏览器菜单直接打印主页面时只展示本单，隐藏后台内容。 */
  :global(body:has(> .order-print-root)) { min-height: 0; background: white; color-scheme: light; transition: none; }
  :global(body:has(> .order-print-root) > :not(.order-print-root)) { display: none !important; }
  .order-print-root { display: block; min-width: 0; page: order-sheet; color: black; }
}
</style>
