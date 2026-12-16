<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useToastError } from '../toast'
import { listProducts, masterStatusLabels, productStock, type ProductItem } from '../api/products'
import type { Page } from '../api/system'
import { can } from '../router'
import Pager from './Pager.vue'

const props = defineProps<{ supplierId?: string; categoryId?: string }>()
const rows = ref<Page<ProductItem>>()
const stock = ref<Awaited<ReturnType<typeof productStock>>>(null)
const error = useToastError()
const busy = ref(false)
async function load(page: number) {
  if (!can('products') || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const [data, inventory] = await Promise.all([
      listProducts({ categoryId: props.categoryId, supplierId: props.supplierId }, page, 20),
      productStock(),
    ])
    stock.value = inventory
    rows.value = data
  } catch (e) {
    error.value = e instanceof Error ? e.message : '加载失败'
  } finally {
    busy.value = false
  }
}
onMounted(() => load(1))
</script>
<template>
  <p v-if="!can('products')" class="muted">无商品查看权限，无法显示关联明细</p>
  <p v-else-if="error" class="error" role="alert"><button class="btn" @click="load(1)">重试</button></p>
  <p v-else-if="busy" class="muted">正在加载关联商品…</p>
  <template v-else-if="rows">
    <div class="sub-table-wrap">
      <table class="sub-table">
        <thead><tr><th>商品名称</th><th>商品编码</th><th>所属品类</th><th>供应商</th><th>销售价</th><th>库存</th><th>状态</th></tr></thead>
        <tbody>
          <tr v-if="!Number(rows.total)"><td colspan="7" class="sub-empty">暂无关联商品</td></tr>
          <tr v-for="p in rows.items" :key="p.id">
            <td>{{ p.name }}</td><td>{{ p.code }}</td><td>{{ p.categoryName }}</td>
            <td>{{ p.supplierId ? p.supplierName || '历史绑定' : '—' }}</td>
            <td>{{ p.minBasePrice == null ? '—' : '¥' + Number(p.minBasePrice).toFixed(2) }}</td>
            <td>{{ stock?.products.get(p.code) ?? '—' }}</td><td>{{ masterStatusLabels[p.masterStatus] }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <Pager :total="rows.total" :size="rows.size" :page="rows.page" @change="load" />
  </template>
</template>
