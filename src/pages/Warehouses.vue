<script setup lang="ts">
import { computed, onMounted, reactive, ref, shallowRef } from 'vue'
import {
  deleteWarehouse, exportWarehouses, listRegions, listWarehouses, locationText, saveWarehouse,
  unboundUnits, warehouseSummary, type Region, type Summary, type Warehouse, type WarehouseDraft,
} from '../api/warehouses'
import type { Page } from '../api/system'
import { can, reconcile, staff } from '../router'
import { useTask } from '../task'
import PageTitle from '../components/PageTitle.vue'
import StatStrip from '../components/StatStrip.vue'
import Pager from '../components/Pager.vue'
import EditorDialog from '../components/EditorDialog.vue'
import WarehouseEditor from '../views/WarehouseEditor.vue'
import WarehouseFacts from '../views/WarehouseFacts.vue'

const { run, error, notice, busy } = useTask()
const empty = { keyword: '', cityCode: '', status: '', full: '' }
const filters = reactive({ ...empty })
const applied = ref({ ...empty })
const data = ref<Page<Warehouse>>({ items: [], page: 1, size: 10, total: 0 })
const summary = ref<Summary>()
const regions = shallowRef(new Map<string, Region>())
const cityGroups = computed(() => {
  const areas = Array.from(regions.value.values())
  const cities = areas.filter(r => r.level === 2)
  return areas.filter(r => r.level === 1).map(province => ({
    province, cities: cities.filter(city => city.parentCode === province.code),
  }))
})
const units = ref<{ id: string; name: string }[]>([])
const mode = ref<'view' | 'edit' | 'delete'>('view')
const current = ref<Warehouse>()
const cards = computed(() => [
  { label: '仓库总数', value: summary.value?.total, unit: '座', tone: 'violet', icon: '▤', foot: '当前授权范围' },
  { label: '使用中', value: summary.value?.enabled, unit: '座', tone: 'green', icon: '↗', foot: '已启用仓库' },
  { label: '本地仓', value: summary.value?.regional, unit: '座', tone: 'cyan', icon: '⌖', foot: '城市地区仓' },
  { label: '满仓预警', value: summary.value?.full, unit: '座', tone: 'orange', icon: '⚠', foot: '仓管标记为满仓' },
])

function path(row: Warehouse) {
  return row.status === 'ENABLED' && staff.value?.menus.find(
    (m) => m.viewKey === 'Warehouse' && m.resourceId === row.iamUnitId,
  )?.path || undefined
}
async function load(page = 1, updateFilters = false) {
  const params = { ...(updateFilters ? filters : applied.value) }
  const [rows, totals, areas] = await Promise.all([
    listWarehouses(params, page, data.value.size), warehouseSummary(),
    regions.value.size ? undefined : listRegions(),
  ])
  if (areas) regions.value = new Map(areas.map((area) => [area.code, area]))
  data.value = rows
  summary.value = totals
  applied.value = params
}
function reset() {
  Object.assign(filters, empty)
  void run(() => load(1, true))
}
function openEditor(row?: Warehouse) {
  void run(async () => {
    if (!row) units.value = await unboundUnits()
    current.value = row
    mode.value = 'edit'
  })
}
function close() {
  if (busy.value) return
  current.value = undefined
  mode.value = 'view'
  error.value = ''
}
function remove() {
  const row = current.value
  if (!row || mode.value !== 'delete') return
  void run(async () => {
    await deleteWarehouse(row)
    current.value = undefined
    mode.value = 'view'
    try {
      await reconcile()
      await load(data.value.items.length === 1 ? Math.max(1, data.value.page - 1) : data.value.page)
    } catch {
      throw new Error('误建仓已删除，请刷新核对清单和菜单。')
    }
  }, '误建仓已删除，授权单元保留')
}
function save(draft: WarehouseDraft, unitId: string) {
  const row = current.value
  void run(async () => {
    await saveWarehouse(draft, row, unitId)
    mode.value = 'view'
    current.value = undefined
    try {
      await reconcile()
      if (!row) Object.assign(filters, empty)
      await load(row ? data.value.page : 1, !row)
    } catch {
      throw new Error('仓库已保存，菜单或清单刷新失败，请重新加载页面，勿重复提交。')
    }
  }, row ? '仓库资料已更新' : '已建仓并绑定授权单元')
}
onMounted(() => run(() => load()))
</script>

<template>
  <PageTitle eyebrow="MODULE 07 · WAREHOUSE"
    description="全国城市本地仓与总部仓统一建档。点击仓库名称进入库存明细，启用仓按授权生成同名下级菜单。" />
  <StatStrip :cards="cards" />
  <section v-if="can('warehouses.export') || can('warehouses.create')" class="panel supply-operations">
    <div class="supply-actions">
      <button v-if="can('warehouses.export')" class="btn" :disabled="busy"
        @click="run(() => exportWarehouses(applied), '仓库清单已导出')">⇩ 导出仓库清单</button>
      <button v-if="can('warehouses.create') && staff?.permissions.warehouses === 'ALL'"
        class="btn btn-primary" :disabled="busy" @click="openEditor()">＋ 新增仓库</button>
    </div>
  </section>
  <form class="panel filter-panel" @submit.prevent="run(() => load(1, true))">
    <div class="filter-row">
      <label class="field">
        <span>仓库名称 / 负责人</span><input v-model.trim="filters.keyword" placeholder="名称、编码、负责人或电话" maxlength="80" />
      </label>
      <label class="field">
        <span>所在地区</span>
        <select v-model="filters.cityCode">
          <option value="">全部地区</option>
          <optgroup v-for="{ province, cities } in cityGroups" :key="province.code" :label="province.name">
            <option v-for="city in cities" :key="city.code" :value="city.code">
              {{ city.name.endsWith('直辖县级行政区划') ? province.name + ' / ' + city.name : city.name }}
            </option>
          </optgroup>
        </select>
      </label>
      <label class="field">
        <span>仓库状态</span>
        <select v-model="filters.status">
          <option value="">全部状态</option><option value="ENABLED">使用中</option><option value="DISABLED">停止使用</option>
        </select>
      </label>
      <label class="field">
        <span>是否满仓</span>
        <select v-model="filters.full">
          <option value="">全部</option><option value="true">是</option><option value="false">否</option>
        </select>
      </label>
      <div class="filter-actions">
        <button class="btn btn-primary" :disabled="busy">查询</button>
        <button class="btn" type="button" :disabled="busy" @click="reset">重置</button>
      </div>
    </div>
  </form>
  <p v-if="error && mode === 'view'" class="error" role="alert">{{ error }}</p>
  <p v-if="notice" class="notice" role="status">{{ notice }}</p>
  <section class="panel" :aria-busy="busy">
    <div class="panel-heading supply-heading">
      <h2>仓库列表清单</h2>
      <div class="right">
        <span class="count-badge">共 {{ data.total }} 条</span>
        <button v-if="can('warehouses.export')" class="btn btn-sm" :disabled="busy"
          @click="run(() => exportWarehouses(applied), '仓库清单已导出')">导出列表</button>
      </div>
    </div>
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th v-for="column in ['序号', '仓库名称', '仓库负责人', '电话', '省 / 市 / 区', '详细地址', '仓库 m² 数', '商品类型数', '商品数量', '仓库租期', '是否满仓', '仓库状态']" :key="column">{{ column }}</th>
            <th class="op-cell">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, i) in data.items" :key="row.id">
            <td class="idx">{{ (data.page - 1) * data.size + i + 1 }}</td>
            <td>
              <RouterLink v-if="path(row)" class="warehouse" :to="path(row)!">{{ row.name }}</RouterLink>
              <b v-else>{{ row.name }}</b>
              <span class="cell-sub">{{ row.warehouseCode }} · {{ row.warehouseType === 'HQ' ? '总部仓' : '本地仓' }}</span>
            </td>
            <td>{{ row.ownerName || '—' }}</td>
            <td>{{ row.contactPhone || '—' }}</td>
            <td>{{ locationText(row, regions) || '—' }}</td>
            <td><span class="clip" :title="row.address">{{ row.address || '—' }}</span></td>
            <td>{{ row.areaM2 == null ? '—' : Number(row.areaM2).toLocaleString('zh-CN') + ' m²' }}</td>
            <td><b>{{ row.categoryCount }}</b> 类</td>
            <td><b>{{ row.availableQty + row.reservedQty }}</b> 件<span class="cell-sub">在途 {{ row.inTransitQty }} 件</span></td>
            <td class="muted">{{ row.leaseStart || '—' }} ~ {{ row.leaseEnd || '—' }}</td>
            <td><span :class="['chip', row.full ? 'chip-warn' : 'chip-muted']">{{ row.full ? '是' : '否' }}</span></td>
            <td>
              <span :class="['chip', row.status === 'ENABLED' ? 'chip-success' : 'chip-muted']">
                {{ row.status === 'ENABLED' ? '使用中' : '停止使用' }}
              </span>
            </td>
            <td class="op-cell">
              <button class="op-btn" :disabled="busy" @click="current = row">查看</button>
              <button v-if="row.actions.includes('warehouses.edit')" class="op-btn" :disabled="busy" @click="openEditor(row)">编辑</button>
              <button v-if="row.actions.includes('warehouses.delete')" class="op-btn danger" :disabled="busy"
                @click="mode = 'delete'; current = row; error = ''">删除</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="!busy && !error && !data.items.length" class="empty-state">当前范围内暂无符合条件的仓库</p>
    <Pager v-bind="data" @change="(page) => run(() => load(page))" />
  </section>
  <EditorDialog v-if="mode === 'edit'" class="supply-dialog warehouse-dialog"
    :eyebrow="current ? 'EDIT RECORD' : 'CREATE RECORD'" :title="current ? '编辑 · ' + current.name : '新增 · 仓库列表'"
    description="带 * 为必填项，标注「自动生成」的字段由后台写入，无需录入。" @close="close">
    <WarehouseEditor
      :row="current" :regions="regions" :units="units" :busy="busy" :error="error" @save="save" @close="close"
    />
  </EditorDialog>
  <EditorDialog v-else-if="mode === 'delete' && current" class="supply-dialog"
    eyebrow="DELETE CONFIRMATION" title="删除确认" @close="close">
    <strong>确定删除误建的「{{ current.name }}」吗？</strong>
    <p>仅可删除无业务引用的误建仓。删除后仓库会从列表和菜单移除，原名称、编号和授权单元仍保留，不能用于新仓。若需纠正资料，请选择编辑。</p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div class="form-actions">
      <button type="button" class="btn" :disabled="busy" @click="close">取消</button>
      <button type="button" class="btn btn-danger" :disabled="busy" @click="remove">确认删除</button>
    </div>
  </EditorDialog>
  <EditorDialog v-else-if="current" class="supply-dialog warehouse-dialog" eyebrow="RECORD DETAIL · 仓库列表"
    :title="'查看 · ' + current.name" @close="close">
    <WarehouseFacts :row="current" :regions="regions" />
    <div class="form-actions">
      <small>记录 ID　{{ current.warehouseCode }}</small>
      <button type="button" class="btn" aria-label="关闭详情" @click="close">关闭</button>
      <button v-if="current.actions.includes('warehouses.edit')" type="button" class="btn btn-primary"
        @click="openEditor(current)">编辑该记录</button>
    </div>
  </EditorDialog>
</template>
<style scoped>
.warehouse-dialog { width: min(880px, calc(100% - 24px)); }
.warehouse { color: var(--brand-ink); font-weight: 700; }
.clip { display: block; max-width: 6em; overflow: hidden; text-overflow: ellipsis; }
.data-table :is(td, th) { padding-inline: 9px; }
</style>
