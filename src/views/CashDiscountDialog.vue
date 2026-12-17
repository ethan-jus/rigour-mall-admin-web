<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { formatCatalogTime } from '../api/catalogTime'
import { ApiError, newRequestKey } from '../api/http'
import { formatOrderAmount, formatOrderDiscount, statusText, type OrderLabels } from '../api/orderDisplay'
import { deleteCashRule, getCashRuleRegions, getCashRules, saveCashRule, setCashRuleEnabled, type CashRegionProvince, type CashRule, type CashRulePage } from '../api/orderSettings'
import EditorDialog from '../components/EditorDialog.vue'
import Pager from '../components/Pager.vue'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'
import { cashRuleDraft, coveredCities, endTimeRequired, minimumAmount, openCashRule, toggleProvince, type CashRuleEditor } from './cashRuleForm'

const props = defineProps<{ labels: OrderLabels }>()
const emit = defineEmits<{ close: []; changed: [] }>()
const list = useTask()
const action = useTask()
const regionTask = useTask()
const page = ref<CashRulePage>()
const pageSize = 10
let requestedPage = 1
let closed = false
const loading = computed(() => list.busy.value || action.busy.value)
const keyword = ref('')
const enabled = ref<boolean>()
let filters: { name?: string; enabled?: boolean } = {}
const editor = ref<CashRuleEditor>()
const removing = ref<CashRule>()
const regions = ref<CashRegionProvince[]>([])
let previousWrite: { operation: string; key: string } | undefined
const regionModes = computed(() => (['NATIONWIDE', 'PROVINCE'] as const).filter(code => props.labels.cashRegionMode[code]))
const regionNames = computed(() => new Map(regions.value.map(province => [province.code, province.name])))
const cityOptions = computed(() => editor.value ? coveredCities(editor.value, regions.value) : [])
const checkedCities = computed(() => new Set(editor.value?.selectedCities ?? cityOptions.value.map(city => city.code)))
const updating = ref<string>()
const canManage = computed(() => can('orders.cashRules'))

function toggleCity(code: string) {
  if (!editor.value) return
  const selected = new Set(checkedCities.value)
  if (!selected.delete(code)) selected.add(code)
  editor.value.selectedCities = [...selected]
}

function loadRegions() {
  void regionTask.run(async () => {
    try {
      regions.value = await getCashRuleRegions()
    } catch (error) {
      if (!closed) throw error
    }
  })
}

function businessKey(operation: string) {
  if (previousWrite?.operation !== operation) previousWrite = { operation, key: newRequestKey() }
  return previousWrite.key
}

function load(target = requestedPage) {
  return list.run(async () => {
    // 重试保留本次筛选和目标页，不重复使用上次成功的页码和统计。
    requestedPage = target
    page.value = undefined
    try {
      const next = await getCashRules(target, pageSize, filters.name, filters.enabled)
      if (closed) return
      requestedPage = Math.min(target, Math.max(1, Math.ceil(next.total / next.size)))
      page.value = requestedPage === target ? next : await getCashRules(requestedPage, pageSize, filters.name, filters.enabled)
    } catch (error) {
      if (!closed) throw error
    }
  })
}

function search() {
  if (loading.value) return
  filters = { name: keyword.value.trim(), enabled: enabled.value }
  void load(1)
}

function openEditor(rule?: CashRule) {
  if (!canManage.value || loading.value) return
  previousWrite = undefined
  editor.value = openCashRule(rule)
}

function save() {
  const current = editor.value
  if (!current || !canManage.value) return
  void action.run(async () => {
    if (!regionModes.value.includes(current.area)) throw new Error('生效地区字典不可用，请刷新页面。')
    if (current.area === 'PROVINCE' && (regionTask.busy.value || regionTask.error.value || !regions.value.length)) {
      throw new Error('地区列表尚不可用，请等待加载完成或重试。')
    }
    const draft = cashRuleDraft(current, regions.value)
    await saveCashRule(draft, businessKey(JSON.stringify([current.rule?.id, draft])), current.rule)
    editor.value = undefined
    emit('changed')
    await load(current.rule ? page.value?.page : 1)
  }, current.rule ? '现金折扣规则已保存。' : '规则已新增，当前未启用。')
}

// 冲突后必须用列表里的最新版本重新选择。断网时保留本次操作及请求键。
async function changeStatusOrDelete(write: () => Promise<unknown>) {
  try {
    await write()
  } catch (cause) {
    if (cause instanceof ApiError && [403, 404, 409].includes(cause.status)) {
      removing.value = undefined
      previousWrite = undefined
      void load()
    }
    throw cause
  }
}

function toggle(rule: CashRule) {
  if (!canManage.value) return
  void action.run(async () => {
    updating.value = rule.id
    try {
      const key = businessKey(`status:${rule.id}:${rule.version}:${!rule.enabled}`)
      await changeStatusOrDelete(() => setCashRuleEnabled(rule, !rule.enabled, key))
    } finally {
      updating.value = undefined
    }
    emit('changed')
    await load()
  }, rule.enabled ? '规则已停用。' : '规则已启用，在有效期内参与折扣判断。')
}

function remove() {
  const rule = removing.value
  if (!rule || !canManage.value) return
  void action.run(async () => {
    const key = businessKey(`delete:${rule.id}:${rule.version}`)
    await changeStatusOrDelete(() => deleteCashRule(rule, key))
    removing.value = undefined
    emit('changed')
    await load()
  }, '规则已删除。')
}

function close() {
  if (action.busy.value) return
  if (editor.value) {
    editor.value = undefined
  } else {
    emit('close')
  }
}

onMounted(() => { void load(); loadRegions() })
onBeforeUnmount(() => { closed = true })
</script>

<template>
  <EditorDialog
    :title="editor ? (editor.rule ? '编辑现金折扣规则 · ' + editor.rule.ruleCode : '新增现金折扣规则') : '现金折扣定期配置'"
    :eyebrow="editor ? 'CASH DISCOUNT RULE · ' + (editor.rule ? 'EDIT' : 'CREATE') : 'CASH DISCOUNT SCHEDULE'" size="xl"
    :description="editor ? '设置折扣有效期、最低消费、折扣范围与生效地区。' : '已启用且处于有效期内的规则参与订单折扣判断。'" @close="close"
  >
    <form v-if="editor" id="cash-rule-form" class="cash-form" :inert="action.busy.value" @submit.prevent="save">
      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no" aria-hidden="true">§</span><h4>基础设置</h4><small>时间精确到年月日时分秒（北京时间）</small>
        </div>
        <div class="cash-fields">
          <div>
            <label><span>规则名称</span><input v-model="editor.ruleName" placeholder="如 双十一现金折扣" maxlength="120" required /></label>
            <details class="cash-auto" :open="!!editor.rule && (editor.rule.discountRateBps !== 10000 || !editor.salesEnabled)">
              <summary>自动折扣（{{ formatOrderDiscount(editor.automaticRate * 1000, labels.discountSource) }}）</summary>
              <label><span>自动折扣（折）</span><input v-model.number="editor.automaticRate" type="number" min="0.001" max="10" step="0.001" required /></label>
              <label class="cash-sales-switch"><input v-model="editor.salesEnabled" type="checkbox" />允许销售设置订单折扣</label>
            </details>
          </div>
          <label>
            <span>折扣最低消费金额（元）</span>
            <input v-model.number="editor.minOrderAmount" type="number" :min="minimumAmount(editor)" step="0.01" required />
            <small>默认 5000，可修改</small>
          </label>
          <label><span>折扣开始时间</span><input v-model="editor.validFrom" type="datetime-local" step="1" required /></label>
          <label><span>折扣结束时间</span><input v-model="editor.validTo" type="datetime-local" step="1" :required="endTimeRequired(editor)" /></label>
        </div>
      </section>
      <section v-if="editor.salesEnabled" class="form-section">
        <div class="form-section-head">
          <span class="sec-no" aria-hidden="true">§</span><h4>折扣范围</h4><small>规则可设置 1.0 至 10.0 折。单笔销售折扣仅可选该区间与 9.5 至 9.9 折的交集。</small>
        </div>
        <div class="cash-fields">
          <label>
            <span>最低折扣（折）</span>
            <input v-model.number="editor.salesMin" type="number" step="0.1" min="1" max="10" required />
            <small>默认 9.5</small>
          </label>
          <label>
            <span>最高折扣（折）</span>
            <input v-model.number="editor.salesMax" type="number" step="0.1" min="1" max="10" required />
            <small>默认 9.9</small>
          </label>
        </div>
      </section>
      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no" aria-hidden="true">§</span><h4>生效地区</h4><small>默认全国，可多选省份，选中后其下城市默认全选</small>
        </div>
        <div class="cash-area" role="group" aria-label="生效地区">
          <button v-for="mode in regionModes" :key="mode" type="button" :aria-pressed="editor.area === mode" @click="editor.area = mode">
            {{ labels.cashRegionMode[mode] }}
          </button>
        </div>
        <p v-if="!regionModes.includes(editor.area)" class="cash-error" role="alert">生效地区字典不可用，请刷新页面。</p>
        <template v-else-if="editor.area === 'PROVINCE'">
          <p v-if="regionTask.busy.value" role="status">正在加载地区…</p>
          <p v-else-if="regionTask.error.value || !regions.length" class="cash-error" role="alert">
            {{ regionTask.error.value || '暂无可用地区。' }} <button class="btn btn-sm" type="button" @click="loadRegions">重试</button>
          </p>
          <template v-else>
            <div class="cash-provinces" role="group" aria-label="生效省份">
              <button v-for="province in regions" :key="province.code" type="button" :aria-pressed="editor.provinceCodes.includes(province.code)" @click="toggleProvince(editor, province)">
                {{ province.name }}
              </button>
            </div>
            <div class="cash-city">
              <header>
                <b>覆盖城市（选中省份默认全选，可调整）</b>
                <span>
                  <button type="button" :disabled="!cityOptions.length" @click="editor.selectedCities = null">全选城市</button>
                  <button type="button" :disabled="!cityOptions.length" @click="editor.selectedCities = []">清空城市</button>
                </span>
              </header>
              <div class="cash-cities" role="group" aria-label="覆盖城市">
                <button v-for="city in cityOptions" :key="city.code" type="button" :aria-pressed="checkedCities.has(city.code)" @click="toggleCity(city.code)">
                  {{ city.name }}
                </button>
              </div>
            </div>
          </template>
        </template>
      </section>
      <p v-if="!editor.rule" class="cash-source">保存后该规则<b>默认不生效</b>，需在列表中点击「生效」才会参与订单折扣判断。</p>
      <p v-else class="cash-source">保存修改后保留当前生效状态。</p>
    </form>
    <template v-else>
      <form class="cash-toolbar" @submit.prevent="search">
        <h3>折扣规则列表（共 {{ page?.total ?? '—' }} 条<span v-if="page?.activeCount != null"> · 已生效 {{ page.activeCount }} 条</span>）</h3>
        <input v-model="keyword" :disabled="loading" type="search" placeholder="搜索规则名称" aria-label="规则名称" />
        <select v-model="enabled" :disabled="loading" aria-label="生效状态">
          <option :value="undefined">全部状态</option>
          <option v-if="labels.cashRuleStatus.ENABLED" :value="true">{{ labels.cashRuleStatus.ENABLED }}</option>
          <option v-if="labels.cashRuleStatus.DISABLED" :value="false">{{ labels.cashRuleStatus.DISABLED }}</option>
        </select>
        <button class="btn btn-sm" type="submit" :disabled="loading">{{ list.busy.value ? '查询中…' : '查询' }}</button>
      </form>
      <p v-if="list.busy.value" role="status">正在加载现金折扣规则…</p>
      <div v-else-if="list.error.value" class="cash-error" role="alert">{{ list.error.value }} <button class="btn btn-sm" type="button" @click="load()">重试</button></div>
      <template v-else-if="page">
        <p v-if="regionTask.error.value" class="cash-error" role="alert">
          地区名称加载失败，暂显示区划编码。<button type="button" class="btn btn-sm" @click="loadRegions">重试加载地区</button>
        </p>
        <div class="table-wrap">
          <table class="data-table cash-table">
            <thead><tr><th>序号</th><th>规则名称</th><th>折扣时间（起 ~ 止）</th><th>最低消费</th><th>折扣范围</th><th>生效地区</th><th>状态</th><th v-if="canManage" class="op-cell">操作</th></tr></thead>
            <tbody>
              <tr v-if="!page.items.length"><td :colspan="canManage ? 8 : 7" role="status">暂无匹配的现金折扣规则。</td></tr>
              <tr v-for="(rule, index) in page.items" :key="rule.id">
                <td>{{ (page.page - 1) * page.size + index + 1 }}</td>
                <td><strong>{{ rule.ruleName }}</strong><small>{{ rule.ruleCode }}</small></td>
                <td>{{ formatCatalogTime(rule.validFrom) }}<small>{{ rule.validTo ? '至 ' + formatCatalogTime(rule.validTo) : '长期' }}</small></td>
                <td>{{ formatOrderAmount(rule.minOrderAmount) }}</td>
                <td><span v-if="rule.salesMinRateBps !== null && rule.salesMaxRateBps !== null">{{ rule.salesMinRateBps / 1000 }} ~ {{ rule.salesMaxRateBps / 1000 }} 折</span><span v-else>未开放销售设置</span><small>自动 {{ formatOrderDiscount(rule.discountRateBps, labels.discountSource) }}</small></td>
                <td class="cash-region">{{ rule.provinceCodes.length ? rule.provinceCodes.map(code => regionNames.get(code) ?? code).join('、') : statusText(labels.cashRegionMode, 'NATIONWIDE') }}<small v-if="rule.cityCodes?.length">{{ rule.cityCodes.length }} 市</small></td>
                <td><span class="chip" :class="rule.enabled ? 'chip-success' : 'chip-muted'">{{ statusText(labels.cashRuleStatus, rule.enabled ? 'ENABLED' : 'DISABLED') }}</span></td>
                <td v-if="canManage" class="op-cell"><div class="cash-ops">
                  <button class="btn btn-sm" type="button" :disabled="action.busy.value" @click="openEditor(rule)">编辑</button>
                  <button v-if="!rule.enabled" class="btn btn-sm cash-error" type="button" :disabled="action.busy.value" @click="removing = rule">删除</button>
                  <button class="btn btn-sm btn-soft" type="button" :disabled="action.busy.value" @click="toggle(rule)">{{ updating === rule.id ? '更新中…' : rule.enabled ? '不生效' : '生效' }}</button>
                </div></td>
              </tr>
            </tbody>
          </table>
        </div>
        <Pager numbered :page="page.page" :total="page.total" :size="page.size" :busy="loading" @change="load" />
      </template>
    </template>
    <template #footer>
      <button class="btn" type="button" :disabled="action.busy.value" @click="close">{{ editor ? '返回列表' : '关闭' }}</button>
      <button v-if="editor && canManage" class="btn btn-primary" type="submit" form="cash-rule-form" :disabled="action.busy.value">{{ action.busy.value ? '保存中…' : editor.rule ? '保存修改' : '新增规则' }}</button>
      <button v-else-if="canManage" class="btn btn-primary" type="button" :disabled="loading" @click="openEditor()">＋ 新增规则</button>
    </template>
  </EditorDialog>
  <EditorDialog v-if="removing" title="删除现金折扣规则" size="sm" @close="!action.busy.value && (removing = undefined)">
    <p>确定删除已停用的规则「{{ removing.ruleName }}」？</p>
    <template #footer>
      <button class="btn" type="button" :disabled="action.busy.value" @click="removing = undefined">取消</button>
      <button class="btn btn-primary" type="button" :disabled="action.busy.value" @click="remove">{{ action.busy.value ? '删除中…' : '确认删除' }}</button>
    </template>
  </EditorDialog>
</template>

<style scoped>
.cash-toolbar, .cash-area, .cash-provinces, .cash-ops { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.cash-toolbar { margin-bottom: 12px; }
.cash-toolbar h3 { margin: 0 auto 0 0; }
.cash-table { min-width: 940px; }
.cash-table small { display: block; color: var(--text-3); }
.cash-region { min-width: 100px; max-width: 160px; white-space: normal; }
.cash-table .op-cell { min-width: 180px; }
.cash-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 13px 16px; }
.cash-fields label { display: flex; flex-direction: column; gap: 6px; font-size: 11.5px; min-width: 0; }
.cash-fields label > span { color: var(--text-2); font-weight: 600; }
.cash-fields input {
  width: 100%; min-width: 0; padding: 8px 10px; border: 1px solid var(--line-strong); border-radius: 8px;
  background: var(--surface); color: var(--text-1); font-size: 12px; outline: none;
}
.cash-fields input:focus { border-color: var(--brand); box-shadow: 0 0 0 2px var(--brand-soft); }
.cash-fields small, .cash-auto { color: var(--text-3); font-size: 10.5px; }
.cash-auto, .cash-auto label { margin-top: 6px; }
.cash-auto .cash-sales-switch { flex-direction: row; align-items: center; color: var(--text-2); }
.cash-sales-switch input { width: auto; margin: 0; }
.cash-auto summary { cursor: pointer; width: fit-content; }
.cash-area, .cash-provinces { margin-bottom: 12px; }
.cash-form button[aria-pressed] {
  padding: 6px 15px; border: 1px solid var(--line-strong); border-radius: 8px;
  background: var(--surface); color: var(--text-2); font-size: 11.5px;
}
.cash-provinces { gap: 7px; }
.cash-provinces button[aria-pressed] { padding: 5px 12px; border-radius: 7px; font-size: 11px; }
.cash-form button[aria-pressed="true"] { border-color: var(--brand); background: var(--brand-soft); color: var(--brand-ink); font-weight: 700; }
.cash-city { padding-top: 11px; border-top: 1px dashed var(--line); }
.cash-city header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 9px; font-size: 11px; color: var(--text-2); }
.cash-city header button { border: 0; background: transparent; color: var(--brand); font-size: 10.8px; padding: 2px 6px; }
.cash-city header button:hover { text-decoration: underline; }
.cash-cities { display: flex; flex-wrap: wrap; gap: 6px; }
.cash-cities button[aria-pressed="false"] { background: var(--surface-2); color: var(--text-3); }
.cash-cities button[aria-pressed] { padding: 4px 10px; border-color: var(--line); border-radius: 6px; font-size: 10.5px; }
.cash-cities button[aria-pressed="true"] { border-color: var(--brand-2); font-weight: 400; }
.cash-form button[aria-pressed]:hover { border-color: var(--brand); }
.cash-source { margin: 14px 0 0; padding: 9px 12px; background: var(--warn-soft); border-radius: 8px; color: var(--warn); font-size: 10.8px; line-height: 1.6; }
@media (max-width: 650px) {
  .cash-fields { grid-template-columns: 1fr; }
  .form-section-head { flex-wrap: wrap; }
}
.cash-error { color: var(--danger); }
</style>
