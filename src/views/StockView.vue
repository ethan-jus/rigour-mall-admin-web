<script setup lang="ts">
import { defineAsyncComponent, ref } from 'vue'
import type { PlanView } from '../api/stockPlans'
import { linkFor, router } from '../router'
import { toast } from '../toast'
import { useSupplyMemory } from './supplyMemory'
import StockWorkspace from './StockWorkspace.vue'

const { view } = defineProps<{ view: PlanView }>()
const modern = ref(false)
const loadFailed = ref(false)
const desk = import.meta.env.DEV || import.meta.env.VITE_STOCK_PREVIEW === 'true'
  ? defineAsyncComponent(async () => {
    try {
      return (await import('./StockDesk.vue')).default
    } catch {
      loadFailed.value = true
      modern.value = false
      toast('新版加载失败，已恢复原版。请刷新页面后再试。', 'error')
      return StockWorkspace
    }
  }) : null
type Target = { view: PlanView; id: string; keyword: string; warehouseId: string }
let target: Target | undefined
// 两个菜单共享本次登录内的选择。跨页只传一次检索条件，不把单号放进 URL。
const last = useSupplyMemory('stock-view', () => ({ modern: modern.value, target }))
modern.value = !!desk && !!last?.modern
const initial = ref(last?.target?.view === view ? last.target : undefined)
function consume() {
  initial.value = undefined
}

async function jump(id: string, keyword: string, warehouseId: string) {
  const arrivals = view === 'stock-plans'
  const path = linkFor(arrivals ? 'arrivals' : 'stockPlans')
  if (!path) return
  target = { view: arrivals ? 'arrivals' : 'stock-plans', id, keyword, warehouseId }
  try {
    await router.push(path)
  } finally {
    target = undefined
  }
}
</script>

<template>
  <component :is="modern ? desk : StockWorkspace" :view="view" v-bind="modern ? { initial, onJump: jump, onConsume: consume } : {}">
    <div v-if="desk" class="theme-switch stock-switch" role="group" aria-label="页面样式">
      <button class="theme-button" :class="{ 'is-selected': !modern }" :aria-pressed="!modern" @click="modern = false">原版</button>
      <button class="theme-button" :class="{ 'is-selected': modern }" :aria-pressed="modern"
        :disabled="loadFailed" @click="modern = true">{{ loadFailed ? '刷新后体验新版' : '新版体验' }}</button>
    </div>
  </component>
</template>

<style scoped>
.stock-switch { margin-left: auto; display: inline-flex; flex-shrink: 0; }
.stock-switch button { font-size: 13px; padding: 7px 15px; }
</style>
