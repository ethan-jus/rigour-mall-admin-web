<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { staff, linkFor } from '../router'
import { toast } from '../toast'
import { useTask } from '../task'
import { formatCatalogTime } from '../api/catalogTime'
import { ApiError } from '../api/http'
import {
  box, cards, checkPending, flow, loadOverview, lowStock, overviewAccess, pendingDetail, pendingTotal, warehousePath,
  type DashboardWarehouse, type GoodsDetail, type Overview, type Pending,
} from '../api/overview'
import { warehouseByUnit, type Warehouse } from '../api/warehouses'
import PageTitle from '../components/PageTitle.vue'
import ProductPhoto from '../components/ProductPhoto.vue'
import OverviewDetail from '../views/OverviewDetail.vue'
import FulfillmentTasks from '../views/FulfillmentTasks.vue'

const router = useRouter()
const { busy, run } = useTask()
const data = shallowRef<Overview>()
const selected = ref('')
const closed = ref(new Set<string>())
const pending = ref<HTMLElement>()
const detail = shallowRef<GoodsDetail>()
const task = shallowRef<{ warehouse: Warehouse; number: string }>()
const failed = ref(false)
const groups = computed(() => data.value?.groups ?? [])
const total = computed(() => pendingTotal(data.value?.groups))
const online = computed(() => data.value?.groups?.filter(g => g.warehouse.enabled).length)
const visible = computed(() => groups.value.filter(g => !selected.value || g.warehouse.id === selected.value))
const low = computed(() => data.value?.inventory?.filter(i => i.quantity < lowStock).length)
const status = computed(() => failed.value ? '订单履约数据同步失败' : !data.value ? '正在同步订单履约数据'
  : total.value == null ? '暂无履约数据权限' : '订单履约数据已同步')
const empty = computed(() => failed.value ? '数据同步失败' : data.value ? '暂无可查看的仓库' : '正在同步数据')
const path = (wh: DashboardWarehouse) => warehousePath(staff.value?.menus ?? [], wh.unitId)
let controller: AbortController | undefined
let timer: number
let disposed = false
async function refresh(message?: string) {
  controller?.abort()
  const request = new AbortController()
  controller = request
  try {
    const snapshot = await loadOverview(request.signal)
    if (request.signal.aborted) return
    data.value = snapshot
    failed.value = false
    if (!groups.value.some(g => g.warehouse.id === selected.value)) selected.value = ''
    if (message) toast(message)
  } catch (e) {
    if (request.signal.aborted) return
    failed.value = true
    data.value = undefined
    toast(e instanceof Error ? e.message : '看板同步失败', 'error')
  } finally {
    if (controller === request) controller = undefined
  }
}
function resume() {
  if (!document.hidden && !controller && !busy.value && !task.value && !detail.value) void refresh()
}
onMounted(() => {
  void refresh()
  timer = window.setInterval(resume, 60000)
  document.addEventListener('visibilitychange', resume)
})
const access = computed(() => overviewAccess(staff.value))
watch(access, () => {
  data.value = detail.value = task.value = undefined
  controller?.abort()
  if (staff.value?.permissions.overview) void refresh()
})
onUnmounted(() => {
  disposed = true
  controller?.abort()
  window.clearInterval(timer)
  document.removeEventListener('visibilitychange', resume)
})

function go(page: string) {
  if (page === 'pending') {
    pending.value?.focus({ preventScroll: true })
    pending.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    return
  }
  const target = linkFor(page)
  if (target) void router.push(target)
  else if (page === 'fulfillment' || page === 'afterSales')
    toast((page === 'fulfillment' ? '履约' : '售后退换货') + '页面暂未接入当前菜单', 'info')
  else toast('当前账号暂无对应页面入口，请核对菜单及权限', 'info')
}
function openWarehouse(wh: DashboardWarehouse) {
  const target = path(wh)
  if (!target) return toast('未找到可访问的仓库，请刷新后重试', 'error')
  void router.push(target)
}
function openItem(wh: DashboardWarehouse, row: Pending, process = false) {
  const owner = access.value
  void run(async () => {
    try {
      if (process) {
        const [current, warehouse] = await Promise.all([checkPending(row), warehouseByUnit(wh.unitId)])
        if (disposed || access.value !== owner) return
        if (warehouse.id !== wh.id || current.warehouseId !== wh.id || current.id !== row.id || current.taskNo !== row.taskNo)
          throw new Error('该商品已不在本仓待出库列表中，请刷新后查看')
        task.value = { warehouse, number: current.taskNo }
      } else {
        const record = await pendingDetail(row)
        if (!disposed && access.value === owner) detail.value = record
      }
    } catch (e) {
      if (!disposed && e instanceof ApiError && e.status === 404) await refresh()
      throw e
    }
  })
}
function toggle(id: string, event: Event) {
  if ((event.currentTarget as HTMLDetailsElement).open) closed.value.delete(id)
  else closed.value.add(id)
}
</script>

<template>
  <PageTitle title="综合看板" eyebrow="MODULE 01 · OPERATION DASHBOARD"
    description="商城经营全景：订单、收款、客户、商品与供应商一屏掌握；点击任一指标可直接进入对应管理界面。" />
  <section class="dash-hero">
    <img class="hero-bg" src="/brand/sports-mall.jpg" alt="瑞盖体育商城品牌视觉"><span class="hero-mask" />
    <div class="hero-inner">
      <div class="hero-copy">
        <span class="eyebrow">RIGOUR SPORTS · 瑞盖体育商城运营指挥舱</span>
        <h1>全国商城经营总览</h1>
        <p>从俱乐部下单、城市仓出库、总部仓流转，到自动签收与售后退换货，全链路数据在同一工作台联动；点击任一指标直达对应管理界面。</p>
        <div class="hero-meta">
          <span><i v-if="total != null" />{{ status }}</span>
          <span><i v-if="online" />{{ online ?? '—' }} 座仓库在线</span>
          <span>最后同步 {{ formatCatalogTime(data?.syncedAt) }}</span>
        </div>
      </div>
      <div class="hero-side">
        <span class="eyebrow">今日待办</span><strong>{{ total ?? '—' }}<small>项商品待出库</small></strong>
        <p v-if="data?.policy?.categories">{{ data.policy.categories }}自动流转总部仓发货</p>
      </div>
    </div>
  </section>
  <div class="flow-strip">
    <button v-for="(step, i) in flow(data)" :key="step.label" class="flow-step"
      :title="'点击进入 ' + step.label" :disabled="step.num == null" @click="go(step.page)">
      <span class="step-ico" :class="'tone-' + step.tone">{{ step.ico }}</span>
      <span class="step-copy"><strong>{{ i + 1 }}. {{ step.label }}</strong><small>{{ step.sub }}</small></span>
      <span class="step-num">{{ step.num ?? '—' }}</span>
    </button>
  </div>
  <div class="kpi-grid">
    <button v-for="k in cards(data)" :key="k.label" class="kpi-card" :disabled="!linkFor(k.page)" @click="go(k.page)">
      <span class="kpi-top"><span class="kpi-label">{{ k.label }}</span><span class="kpi-ico" :class="'tone-' + k.tone">{{ k.ico }}</span></span>
      <span class="kpi-num">{{ k.value ?? '—' }}<small v-if="k.unit">{{ k.unit }}</small></span>
      <span class="kpi-foot">{{ k.foot }}</span><span class="kpi-go">进入界面 →</span>
    </button>
  </div>
  <div class="split-2">
    <article id="dashboardPending" ref="pending" tabindex="-1" class="panel dp-panel">
      <div class="panel-heading">
        <div><span class="eyebrow">WAREHOUSE TO SHIP</span><h2>待出库商品列</h2><p>汇总总部仓及各本地仓的待出库商品；已出库待签收商品不计入。</p></div>
        <span class="count-badge">{{ selected ? '当前 ' + pendingTotal(visible) + ' 项 / 全部 ' + total + ' 项' : '共 ' + (total ?? '—') + ' 项商品' }}</span>
      </div>
      <div class="dp-controls">
        <span>{{ data?.groups ? visible.length : '—' }} 个仓库 · 按仓库分组</span>
        <label>仓库 <select v-model="selected" :disabled="!groups.length">
          <option value="">全部仓库</option>
          <option v-for="g in groups" :key="g.warehouse.id" :value="g.warehouse.id">{{ g.warehouse.name }}</option>
        </select></label>
      </div>
      <div class="dp-warehouses">
        <div v-if="!visible.length" class="dp-empty">{{ empty }}</div>
        <details v-for="{ warehouse: wh, rows } in visible" :key="wh.id" class="dp-warehouse"
          :open="!closed.has(wh.id)" @toggle="toggle(wh.id, $event)">
          <summary>
            <span class="dp-chevron" aria-hidden="true" /><strong>{{ wh.name }}</strong>
            <span class="chip" :class="!wh.enabled ? 'chip-muted' : wh.type === 'HQ' ? 'chip-brand' : 'chip-info'">
              {{ !wh.enabled ? '停止使用' : wh.type === 'HQ' ? '总部仓' : '本地仓' }}
            </span>
            <span class="dp-group-count">{{ rows.length }} 项待出库</span>
          </summary>
          <div class="dp-group-toolbar">
            <span>待出库台账商品</span>
            <button class="btn btn-sm btn-soft" :disabled="!path(wh)" @click="openWarehouse(wh)">查看该仓待出库</button>
          </div>
          <div v-if="!rows.length" class="dp-empty">暂无待出库商品</div>
          <article v-for="r in rows" :key="r.id" class="dp-item">
            <div class="dp-item-top">
              <ProductPhoto v-if="r.imageKey" :src="r.imageKey" :name="r.name" /><span v-else class="dp-image-empty">暂无图片</span>
              <div class="dp-product"><strong>{{ r.name }}</strong><small>{{ r.code || r.skuCode || r.id }} · {{ r.category || '未分类' }}</small></div>
              <div class="dp-quantity"><b>{{ r.quantity }}</b><span>{{ r.unit }}</span></div>
            </div>
            <div class="dp-item-meta">
              <span>库存编号：{{ r.id }}</span><span v-if="box(r)">箱规：{{ box(r) }}</span>
              <span>关联订单：{{ r.orderNo || '未关联订单' }}</span>
              <span>台账收货信息：{{ [r.receiver, r.phone].filter(Boolean).join(' · ') || '未登记' }}{{ r.club ? ' · ' + r.club : '' }}</span>
            </div>
            <div class="dp-item-actions">
              <button class="btn btn-sm" :disabled="busy" @click="openItem(wh, r)">查看商品</button>
              <button class="btn btn-sm btn-soft" :disabled="busy || !path(wh)" @click="openItem(wh, r, true)">到该仓处理</button>
            </div>
          </article>
        </details>
      </div>
    </article>
    <article id="dashboardInventory" class="panel">
      <div class="panel-heading">
        <div><span class="eyebrow">LIVE INVENTORY</span><h2>库存商品剩余数量</h2><p>按剩余数量自动滚动排序 · 悬停暂停</p></div>
        <div class="right"><button class="btn btn-sm btn-soft" :disabled="!linkFor('stockPlans')" @click="go('stockPlans')">去备货</button></div>
      </div>
      <div class="low-stock-banner">
        <span>⚠</span><span>低于 {{ lowStock }} 件的商品共 {{ low ?? '—' }} 个，请尽快补货</span>
        <button class="btn btn-xs btn-danger" :disabled="!linkFor('stockPlans')" @click="go('stockPlans')">生成备货计划</button>
      </div>
      <div v-if="data?.inventory?.length" class="ticker-window" tabindex="0">
        <div class="ticker-track" :class="{ rolling: data.inventory.length > 6 }">
          <div v-for="copy in data.inventory.length > 6 ? 2 : 1" :key="copy" :aria-hidden="copy > 1">
            <div v-for="i in data.inventory" :key="i.code" class="ticker-row" :class="{ 'is-low': i.quantity < lowStock }">
              <span class="tk-name" :title="i.name + ' · ' + i.code">{{ i.name }}<span class="tk-code"> · {{ i.code }}</span></span>
              <span class="bar-track"><span class="bar-fill" :style="{ width: Math.max(3, Math.min(100, i.quantity / 210 * 100)) + '%' }" /></span>
              <span class="tk-qty">{{ i.quantity }}</span><span v-if="i.quantity < lowStock" class="chip chip-danger">尽快补货</span>
            </div>
          </div>
        </div>
      </div>
      <div v-else class="dp-empty">{{ data?.inventory ? '暂无库存商品' : empty }}</div>
    </article>
  </div>
  <OverviewDetail v-if="detail" :detail="detail" @close="detail = undefined" />
  <FulfillmentTasks v-if="task" :warehouse="task.warehouse" :initial="{ taskNo: task.number }" :inventory-busy="busy"
    @close="task = undefined" @refresh="refresh" />
</template>

<style scoped src="../views/overview.css"></style>
