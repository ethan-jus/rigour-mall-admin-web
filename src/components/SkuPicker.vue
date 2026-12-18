<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { searchSkus, type Sku } from '../api/supply'
import type { Page } from '../api/system'
import { useTask } from '../task'
import EditorDialog from './EditorDialog.vue'
import ProductPhoto from './ProductPhoto.vue'
import Pager from './Pager.vue'

const { title, selected, limit = 100, searchTerm = '' } = defineProps<{
  title: string; selected: string[]; limit?: number; searchTerm?: string
}>()
const emit = defineEmits<{ close: []; add: [sku: Sku] }>()
const { busy, run } = useTask()
const keyword = ref(searchTerm)
const products = ref<Page<Sku>>()
let applied = searchTerm
function search(page = 1, term = keyword.value, size = products.value?.size ?? 10) {
  void run(async () => {
    products.value = await searchSkus(term, page, size)
    applied = term
  })
}
onMounted(() => search())
</script>

<template>
  <EditorDialog class="supply-dialog sku-dialog" :title="title" @close="!busy && emit('close')">
    <form class="filter-row" @submit.prevent="search()">
      <label class="field"><input v-model.trim="keyword" maxlength="128" aria-label="搜索商品" placeholder="商品名称或编码" /></label>
      <button class="btn btn-primary" :disabled="busy">查询</button>
      <button type="button" class="btn" :disabled="busy" @click="keyword = ''; search()">重置</button>
    </form>
    <p v-if="products && !busy && keyword !== applied" class="muted">列表仍沿用上次成功查询的条件。</p>
    <div v-if="products" class="table-wrap">
      <table class="data-table">
        <thead>
          <tr><th>序号</th><th>商品图</th><th>商品 / 品类</th><th>商品编码 / 规格</th><th>件 / 箱</th><th class="op-cell">操作</th></tr>
        </thead>
        <tbody>
          <tr v-for="(sku, i) in products.items" :key="sku.id">
            <td class="idx">{{ (products.page - 1) * products.size + i + 1 }}</td>
            <td><ProductPhoto :src="sku.imageKey" :name="sku.productName" /></td>
            <td class="wrap-cell"><b>{{ sku.productName }}</b><span class="cell-sub">{{ sku.categoryName || '未分类' }}</span></td>
            <td class="wrap-cell">{{ sku.productCode }}<span class="cell-sub">{{ sku.skuCode }} {{ sku.specSummary }}</span></td>
            <td>{{ sku.packQty }}</td>
            <td class="op-cell">
              <span v-if="selected.includes(sku.id)" class="chip chip-success">已添加</span>
              <button v-else class="op-btn" :disabled="busy || selected.length >= limit" @click="emit('add', sku)">添加</button>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-if="!products.items.length && !busy" class="empty-state">暂无符合条件的可用商品</p>
    </div>
    <Pager supply v-if="products" v-bind="products" selectable :busy="busy"
      @change="search($event, applied)" @resize="search(1, applied, $event)" />
    <div class="form-actions"><button class="btn btn-primary" :disabled="busy" @click="emit('close')">完成选择（{{ selected.length }} / {{ limit }}）</button></div>
  </EditorDialog>
</template>

<style scoped>
.sku-dialog { width: min(760px, calc(100% - 24px)); }
.sku-dialog .table-wrap { max-height: 50vh; }
.sku-dialog .wrap-cell { overflow-wrap: anywhere; }
.sku-dialog table { min-width: 560px; margin-top: 16px; }
</style>
