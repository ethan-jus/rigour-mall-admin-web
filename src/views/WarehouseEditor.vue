<script setup lang="ts">
import BusinessDate from '../components/BusinessDate.vue'
import { computed, reactive, ref } from 'vue'
import { timestamp } from './stockPlan'
import { coverageText, toggleCoverage, type WarehouseDraft, type Warehouse, type Region } from '../api/warehouses'

const props = defineProps<{
  row?: Warehouse
  regions: Map<string, Region>
  units: { id: string; name: string }[]
  busy: boolean
}>()
const emit = defineEmits<{ close: []; save: [draft: WarehouseDraft, unitId: string] }>()
const row = props.row
const draft = reactive<WarehouseDraft>({
  warehouseCode: row?.warehouseCode || '',
  name: row?.name || '',
  warehouseType: row?.warehouseType || 'REGIONAL',
  ownerName: row?.ownerName || '',
  contactPhone: row?.contactPhone || '',
  provinceCode: row?.provinceCode || '',
  cityCode: row?.cityCode || '',
  districtCode: row?.districtCode || '',
  address: row?.address || '',
  areaM2: row?.areaM2 ?? null,
  leaseStart: row?.leaseStart || null,
  leaseEnd: row?.leaseEnd || null,
  full: row?.full ?? false,
  status: row?.status || 'ENABLED',
  remark: row?.remark || '',
  coverageMode: row?.coverageMode || 'CUSTOM',
  coverageCodes: [...(row?.coverageCodes || [])],
})

const unitId = ref('')
const areas = Array.from(props.regions.values())
const provinces = areas.filter((r) => r.level === 1)
const allCities = areas.filter((r) => r.level === 2)
const cities = computed(() => allCities.filter((r) => r.parentCode === draft.provinceCode))
const districts = computed(() => areas.filter((r) => r.level === 3 && r.parentCode === draft.cityCode))
const usesTowns = computed(() => districts.value[0]?.code.length === 9)
const selectedProvinces = ref([...new Set(draft.coverageCodes.map((code) => {
  const area = props.regions.get(code)
  return area?.level === 1 ? code : area?.parentCode || ''
}).filter(Boolean))])
const coverageGroups = computed(() => selectedProvinces.value.map(code => ({
  code, name: props.regions.get(code)?.name, cities: allCities.filter(city => city.parentCode === code),
})))
const stale = computed(() => draft.coverageCodes.filter(code => !props.regions.has(code)))
const audit = [
  ['创建人', row?.creatorName], ['创建时间', timestamp(row?.createdAt || null)],
  ['更新人', row?.updaterName], ['更新时间', timestamp(row?.updatedAt || null)],
]
let custom = !!row
function changeProvince() {
  draft.cityCode = cities.value.length === 1 ? cities.value[0].code : ''
  draft.districtCode = ''
  if (!custom) {
    selectedProvinces.value = draft.provinceCode ? [draft.provinceCode] : []
    draft.coverageCodes = [...selectedProvinces.value]
  }
}
function selectProvinces(codes: string[]) {
  custom = true
  selectedProvinces.value = codes
  draft.coverageCodes = [...codes]
}
function toggleProvince(code: string) {
  custom = true
  const selected = selectedProvinces.value.includes(code)
  const ids = selectedProvinces.value.filter(id => id !== code)
  draft.coverageCodes = draft.coverageCodes.filter(id => id !== code && props.regions.get(id)?.parentCode !== code)
  if (!selected) {
    ids.push(code)
    draft.coverageCodes.push(code)
  }
  selectedProvinces.value = ids
}
function covered(city: Region) {
  return draft.coverageCodes.includes(city.code) || draft.coverageCodes.includes(city.parentCode || '')
}
function toggleCity(city: Region, siblings: Region[]) {
  custom = true
  draft.coverageCodes = toggleCoverage(draft.coverageCodes, city.parentCode!, siblings, city.code)
}
function selectCities(all: boolean) {
  custom = true
  draft.coverageCodes = all ? [...selectedProvinces.value] : []
}
const invalid = computed(() => {
  if (!provinces.length) return '暂无可选行政区划，请联系管理员导入区划后再建档。'
  if (draft.provinceCode && !cities.value.length) return '该省份暂无可用城市，请检查区划。'
  if (draft.cityCode && !districts.value.length) return '该城市暂无可用区县或镇街，请检查区划。'
  if (draft.leaseStart && draft.leaseEnd && draft.leaseStart > draft.leaseEnd) return '租期结束时间不能早于起始时间。'
  if (draft.coverageMode === 'ALL') return ''
  if (!draft.coverageCodes.length) return '请选择覆盖的省、市或全国。'
  if (draft.coverageCodes.some((code) => !props.regions.has(code))) return '请先移除已停用的覆盖区域。'
  return ''
})
</script>
<template>
  <form @submit.prevent="!invalid && emit('save', draft, unitId)">
    <section class="form-section">
      <div class="form-section-head"><span class="sec-no">1</span><h4>仓库信息</h4></div>
      <div class="form-grid">
        <label class="field"><span>仓库名称<em>*</em></span>
          <input v-model.trim="draft.name" required maxlength="80" placeholder="如：洛阳仓" />
        </label>
        <label class="field"><span>仓库负责人<em>*</em></span><input v-model.trim="draft.ownerName" required maxlength="80" /></label>
        <label class="field"><span>电话<em>*</em></span><input v-model.trim="draft.contactPhone" type="tel" required maxlength="24" /></label>
        <div class="field">
          <span>省 / 市 / {{ usesTowns ? '镇 / 街道' : '区 / 县' }}<em>*</em></span>
          <div class="region">
            <select v-model="draft.provinceCode" aria-label="省份" required @change="changeProvince">
              <option value="">省份</option><option v-for="r in provinces" :key="r.code" :value="r.code">{{ r.name }}</option>
            </select>
            <select v-model="draft.cityCode" aria-label="城市" :disabled="!draft.provinceCode" required @change="draft.districtCode = ''">
              <option value="">城市</option><option v-for="r in cities" :key="r.code" :value="r.code">{{ r.name }}</option>
            </select>
            <select v-model="draft.districtCode" :aria-label="usesTowns ? '镇街' : '区县'" :disabled="!draft.cityCode" required>
              <option value="">{{ usesTowns ? '镇 / 街道' : '区 / 县' }}</option><option v-for="r in districts" :key="r.code" :value="r.code">{{ r.name }}</option>
            </select>
          </div>
        </div>
        <label class="field"><span>详细地址<em>*</em></span><input v-model.trim="draft.address" required maxlength="255" /></label>
        <label class="field"><span>仓库 m² 数</span>
          <input v-model.number="draft.areaM2" type="number" min="0" max="9999999999.99" step="0.01" />
        </label>
        <label class="field"><span>租期起始时间</span><BusinessDate v-model="draft.leaseStart" :max="draft.leaseEnd || undefined" /></label>
        <label class="field"><span>租期结束时间</span><BusinessDate v-model="draft.leaseEnd" :min="draft.leaseStart || undefined" /></label>
        <label class="field"><span>仓库状态<em>*</em></span>
          <select v-model="draft.status"><option value="ENABLED">使用中</option><option value="DISABLED">停止使用</option></select>
        </label>
        <label class="field"><span>是否满仓<em>*</em></span>
          <select v-model="draft.full"><option :value="false">否</option><option :value="true">是</option></select>
        </label>
      </div>
      <p v-if="row && row.inTransitQty > 0 && draft.status === 'DISABLED'" class="inline-note" role="status">
        当前有 {{ row.inTransitQty }} 件在途。停用后需重新启用才能签收、验收或确认短少，建议先处理在途货物。
      </p>
      <div class="form-grid cols-3 binding">
        <label class="field"><span>仓库类型<em>*</em></span>
          <select v-model="draft.warehouseType"><option value="REGIONAL">本地仓</option><option value="HQ">总部仓</option></select>
        </label>
        <label class="field"><span>仓库编号</span><input v-model.trim="draft.warehouseCode" :readonly="!!row" maxlength="64" placeholder="留空自动生成" /></label>
        <label class="field"><span>授权单元</span>
          <input v-if="row" :value="row.name + ' · ' + row.iamUnitId" readonly />
          <select v-else v-model="unitId">
            <option value="">同步创建同名仓库单元</option>
            <option v-for="item in units" :key="item.id" :value="item.id">{{ item.name }} · {{ item.id }}</option>
          </select>
        </label>
      </div>
      <p v-if="unitId" class="inline-note">绑定后保留此单元的成员与授权，并同步为当前仓库名称。</p>
    </section>
    <section class="form-section">
      <div class="form-section-head"><span class="sec-no">2</span><h4>仓库覆盖用户范围</h4>
        <small>支持全国、多省或多市。新建默认覆盖仓库所在省。</small></div>
      <div class="coverage">
        <div class="choices">
          <b>覆盖范围<em>*</em></b>
          <button type="button" :aria-pressed="draft.coverageMode === 'CUSTOM'" @click="draft.coverageMode = 'CUSTOM'">自定义省 / 市（可多选）</button>
          <button type="button" :aria-pressed="draft.coverageMode === 'ALL'" @click="draft.coverageMode = 'ALL'">全国</button>
        </div>
        <template v-if="draft.coverageMode === 'CUSTOM'">
          <div class="bar">
            <b>覆盖省份（可多选）</b>
            <button type="button" class="op-btn" @click="selectProvinces(provinces.map(p => p.code))">全选</button>
            <button type="button" class="op-btn" @click="selectProvinces([])">清空</button>
          </div>
          <div class="choices">
            <button v-for="p in provinces" :key="p.code" type="button" :aria-pressed="selectedProvinces.includes(p.code)"
              @click="toggleProvince(p.code)">{{ p.name }}</button>
          </div>
          <div class="bar">
            <b>覆盖城市（可多选）</b>
            <button type="button" class="op-btn" @click="selectCities(true)">全选所选省份下的城市</button>
            <button type="button" class="op-btn" @click="selectCities(false)">清空</button>
          </div>
          <div class="cities">
            <span v-if="!coverageGroups.length" class="muted">请先选择省份</span>
            <div v-for="group in coverageGroups" :key="group.code" class="choices">
              <b v-if="coverageGroups.length > 1">{{ group.name }}</b>
              <button v-for="city in group.cities" :key="city.code" type="button" :aria-pressed="covered(city)"
                :title="group.name" @click="toggleCity(city, group.cities)">{{ city.name }}</button>
            </div>
            <button v-for="code in stale" :key="code" type="button"
              @click="draft.coverageCodes = draft.coverageCodes.filter(id => id !== code)">{{ code }}（已停用）×</button>
          </div>
        </template>
        <p>覆盖范围　{{ coverageText(draft, regions) }}</p>
      </div>
    </section>
    <section class="form-section">
      <div class="form-section-head"><span class="sec-no">3</span><h4>说明</h4></div>
      <label class="field"><span>备注</span>
        <textarea v-model.trim="draft.remark" maxlength="500" rows="2" placeholder="填写仓库管理说明" />
      </label>
    </section>
    <section class="form-section">
      <div class="form-section-head"><span class="sec-no">4</span><h4>系统自动生成字段（页面不录入）</h4></div>
      <div class="form-grid">
        <label v-for="[label, value] in audit" :key="label!" class="field">
          <span>{{ label }}　<small>自动生成</small></span>
          <input :value="row ? value || '—' : '保存后自动生成'" readonly />
        </label>
      </div>
    </section>
    <div class="form-actions">
      <small v-if="invalid" class="error" role="alert">{{ invalid }}</small>
      <small v-else>{{ row ? '记录 ID　' + row.warehouseCode : '启用后按授权生成同名下级菜单' }}</small>
      <button class="btn" type="button" :disabled="busy" @click="emit('close')">取消</button>
      <button class="btn btn-primary" :disabled="busy || !!invalid">{{ row ? '保存修改' : '保存' }}</button>
    </div>
  </form>
</template>
<style scoped>
.field { min-width: 0; }
.field input, .field select { min-width: 0; height: 35px; }
.field small, .field input[readonly] { color:var(--text-3); }
.binding { margin-top: 13px; }
.region { display: grid; gap: 6px; grid-template-columns: repeat(3, minmax(0, 1fr)); }
em { color:var(--danger); font-style:normal; margin-left:3px; }
.coverage { background:var(--surface-2); border-radius:12px; border:1px solid var(--line-strong); padding:14px; font-size:12px; }
.choices, .bar { display:flex; align-items:center; flex-wrap:wrap; gap:6px; }
.choices button { padding:6px 11px; border:1px solid var(--line-strong); background:var(--surface); border-radius:16px; font-size:12px; color:var(--text-2); }
.coverage > .choices:first-child button { border-radius:8px; }
.choices button[aria-pressed=true] { background:var(--brand-soft); border-color:var(--brand); color:var(--brand-ink); font-weight:700; }
.coverage > .choices:not(:first-child) button[aria-pressed=true]::before, .cities button[aria-pressed=true]::before { content:'✓ '; }
.bar { margin:10px 0 5px; }
.bar b { margin-right:auto; }
.cities { max-height:180px; overflow-y:auto; }
.cities .choices + .choices { padding-top: 10px; margin-top: 10px; border-top: 1px dashed var(--line-strong); }
.cities .choices b { flex-basis: 100%; color: var(--text-2); }
.coverage p { max-height: 88px; overflow-y: auto; margin:12px 0 0; color:var(--text-2); line-height:1.7; }
.form-actions .error { color:var(--danger); display:block; margin-block:0; }
@media(max-width:600px) { .form-grid, .form-grid.cols-3 { grid-template-columns:1fr; } }
</style>
