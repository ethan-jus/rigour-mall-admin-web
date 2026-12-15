<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { formatCatalogTime } from '../api/catalogTime'
import { newRequestKey } from '../api/http'
import { formatOrderAmount, formatOrderDiscount } from '../api/orderDisplay'
import { deleteCashRule, getCashRuleRegions, getCashRules, saveCashRule, setCashRuleEnabled, type CashRegionProvince, type CashRule, type CashRuleDraft, type CashRulePage } from '../api/orderSettings'
import EditorDialog from '../components/EditorDialog.vue'
import Pager from '../components/Pager.vue'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'

const emit = defineEmits<{ close: []; changed: [] }>()
const list = useTask()
const action = useTask()
const regionTask = useTask()
const page = ref<CashRulePage>()
const keyword = ref('')
const enabled = ref<boolean>()
let filters: { name?: string; enabled?: boolean } = {}
const editor = ref<{ rule?: CashRule; values: CashRuleDraft; automaticRate: number; area: 'all' | 'province'; selectedCities: string[] | null }>()
const removing = ref<CashRule>()
const regions = ref<CashRegionProvince[]>([])
let previousWrite: { operation: string; key: string } | undefined
const rates = [9500, 9600, 9700, 9800, 9900]
const regionNames = computed(() => new Map(regions.value.map(province => [province.code, province.name])))
const cityOptions = computed(() => regions.value.filter(province => editor.value?.values.provinceCodes.includes(province.code))
  .flatMap(province => province.children))
const checkedCities = computed({
  get: () => editor.value?.selectedCities ?? cityOptions.value.map(city => city.code),
  set: (selected: string[]) => { if (editor.value) editor.value.selectedCities = selected },
})

watch(() => editor.value?.values.provinceCodes?.slice(), (selected, previous) => {
  const current = editor.value
  if (!selected || !previous || !current?.selectedCities) return
  const selectedCodes = new Set(current.selectedCities)
  const addedCities = regions.value.filter(province => selected.includes(province.code) && !previous.includes(province.code))
    .flatMap(province => province.children)
  for (const city of addedCities) selectedCodes.add(city.code)
  current.selectedCities = cityOptions.value.filter(city => selectedCodes.has(city.code)).map(city => city.code)
})

function loadRegions() {
  void regionTask.run(async () => { regions.value = await getCashRuleRegions() })
}

function beijingInput(value: string | null) {
  if (!value) return ''
  const time = Date.parse(value)
  return Number.isFinite(time) ? new Date(time + 28_800_000).toISOString().slice(0, 19) : ''
}

function businessKey(operation: string) {
  if (previousWrite?.operation !== operation) previousWrite = { operation, key: newRequestKey() }
  return previousWrite.key
}

function load(target = page.value?.page ?? 1) {
  return list.run(async () => {
    const next = await getCashRules(target, 20, filters.name, filters.enabled)
    const lastPage = Math.max(1, Math.ceil(next.total / next.size))
    page.value = target > lastPage ? await getCashRules(lastPage, 20, filters.name, filters.enabled) : next
  })
}

function search() {
  filters = { name: keyword.value.trim(), enabled: enabled.value }
  void load(1)
}

function openEditor(rule?: CashRule) {
  previousWrite = undefined
  action.error.value = ''
  editor.value = {
    rule,
    values: {
      ruleCode: rule?.ruleCode ?? '', ruleName: rule?.ruleName ?? '', provinceCodes: [...(rule?.provinceCodes ?? [])],
      cityCodes: [...(rule?.cityCodes ?? [])],
      minOrderAmount: rule?.minOrderAmount ?? 5000, discountRateBps: rule?.discountRateBps ?? 10000,
      salesMinRateBps: rule ? rule.salesMinRateBps : 9500, salesMaxRateBps: rule ? rule.salesMaxRateBps : 9900,
      validFrom: beijingInput(rule?.validFrom ?? new Date().toISOString()), validTo: beijingInput(rule?.validTo ?? null),
    },
    automaticRate: (rule?.discountRateBps ?? 10000) / 1000,
    area: rule?.provinceCodes.length ? 'province' : 'all',
    selectedCities: rule?.cityCodes?.length ? [...rule.cityCodes] : null,
  }
}

function save() {
  const current = editor.value
  if (!current || !can('orders.cashRules')) return
  void action.run(async () => {
    const values = current.values
    const from = Date.parse(`${values.validFrom}+08:00`)
    const to = values.validTo ? Date.parse(`${values.validTo}+08:00`) : undefined
    if (!Number.isFinite(from) || (to !== undefined && (!Number.isFinite(to) || to <= from))) throw new Error('结束时间须晚于开始时间。')
    if (current.area === 'province' && values.provinceCodes.length === 0) throw new Error('请选择至少一个生效省份。')
    if (current.area === 'province' && regionTask.error.value) throw new Error('请先重新加载生效地区。')
    if (current.area === 'province' && current.selectedCities?.length === 0) throw new Error('请选择覆盖城市或全选城市。')
    const min = values.salesMinRateBps
    const max = values.salesMaxRateBps
    if ((min === null) !== (max === null) || (min !== null && max !== null && min > max)) throw new Error('请选择完整且有效的销售折扣范围。')
    if (!values.ruleName.trim()) throw new Error('请输入规则名称。')
    const draft: CashRuleDraft = {
      ...values, ruleCode: values.ruleCode.trim(), ruleName: values.ruleName.trim(),
      discountRateBps: Math.round(current.automaticRate * 1000),
      validFrom: new Date(from).toISOString(), validTo: to === undefined ? null : new Date(to).toISOString(),
      provinceCodes: current.area === 'all' ? [] : [...values.provinceCodes].sort(),
      cityCodes: current.area === 'all' || !current.selectedCities || current.selectedCities.length === cityOptions.value.length
        ? [] : [...current.selectedCities].sort(),
    }
    await saveCashRule(draft, businessKey(JSON.stringify([current.rule?.id, draft])), current.rule)
    editor.value = undefined
    emit('changed')
    await load(current.rule ? page.value?.page : 1)
  }, '现金折扣规则已保存。')
}

function toggle(rule: CashRule) {
  if (!can('orders.cashRules')) return
  void action.run(async () => {
    await setCashRuleEnabled(rule, !rule.enabled, businessKey(`status:${rule.id}:${rule.version}:${!rule.enabled}`))
    emit('changed')
    await load()
  }, rule.enabled ? '规则已停用。' : '规则已生效。')
}

function remove() {
  const rule = removing.value
  if (!rule || !can('orders.cashRules')) return
  void action.run(async () => {
    await deleteCashRule(rule, businessKey(`delete:${rule.id}:${rule.version}`))
    removing.value = undefined
    emit('changed')
    await load()
  }, '规则已删除。')
}

function close() {
  if (action.busy.value) return
  if (editor.value) {
    editor.value = undefined
    action.error.value = ''
  } else {
    emit('close')
  }
}

onMounted(() => { void load(); loadRegions() })
</script>

<template>
  <EditorDialog
    :title="editor ? (editor.rule ? '编辑现金折扣规则' : '新增现金折扣规则') : '现金折扣定期配置'"
    eyebrow="CASH DISCOUNT SCHEDULE" size="xl"
    :description="editor ? '设置折扣有效期、消费门槛和适用地区。' : '已启用且处于有效期内的规则参与订单折扣判断。'" @close="close"
  >
    <form v-if="editor" id="cash-rule-form" class="cash-form" @submit.prevent="save">
      <fieldset>
        <legend>基础设置</legend>
        <div class="cash-fields">
          <label class="field"><span>规则编码</span><input v-model="editor.values.ruleCode" maxlength="64" pattern="[A-Za-z0-9_.\-]+" :readonly="!!editor.rule" placeholder="留空由系统生成" /></label>
          <label class="field"><span>规则名称</span><input v-model="editor.values.ruleName" placeholder="如 双十一现金折扣" maxlength="120" required /></label>
          <label class="field"><span>最低消费金额（元）</span><input v-model.number="editor.values.minOrderAmount" type="number" min="0" step="0.01" required /></label>
          <label class="field"><span>折扣开始时间（北京时间）</span><input v-model="editor.values.validFrom" type="datetime-local" step="1" required /></label>
          <label class="field"><span>折扣结束时间（北京时间）</span><input v-model="editor.values.validTo" type="datetime-local" step="1" /></label>
        </div>
      </fieldset>
      <fieldset>
        <legend>折扣范围</legend>
        <div class="cash-fields">
          <label class="field"><span>自动折扣（折）</span><input v-model.number="editor.automaticRate" type="number" min="0.001" max="10" step="0.001" required /></label>
          <label class="field"><span>销售最低折扣</span><select v-model="editor.values.salesMinRateBps"><option :value="null">不启用</option><option v-for="rate in rates" :key="rate" :value="rate">{{ formatOrderDiscount(rate) }}</option></select></label>
          <label class="field"><span>销售最高折扣</span><select v-model="editor.values.salesMaxRateBps"><option :value="null">不启用</option><option v-for="rate in rates" :key="rate" :value="rate">{{ formatOrderDiscount(rate) }}</option></select></label>
        </div>
      </fieldset>
      <fieldset>
        <legend>生效地区</legend>
        <div class="cash-area"><label><input v-model="editor.area" type="radio" value="all" /> 全国</label><label><input v-model="editor.area" type="radio" value="province" /> 按省份多选</label></div>
        <template v-if="editor.area === 'province'">
          <p v-if="regionTask.busy.value" role="status">正在加载地区…</p>
          <p v-else-if="regionTask.error.value" class="cash-error" role="alert">{{ regionTask.error.value }} <button class="btn btn-sm" type="button" @click="loadRegions">重试</button></p>
          <div v-else class="cash-provinces">
            <label v-for="province in regions" :key="province.code"><input v-model="editor.values.provinceCodes" type="checkbox" :value="province.code" /> {{ province.name }}</label>
          </div>
          <section v-if="cityOptions.length" class="cash-city">
            <header><strong>覆盖城市</strong><button class="btn btn-sm" type="button" @click="editor.selectedCities = null">全选城市</button><button class="btn btn-sm" type="button" @click="editor.selectedCities = []">清空城市</button></header>
            <div class="cash-provinces"><label v-for="city in cityOptions" :key="city.code"><input v-model="checkedCities" type="checkbox" :value="city.code" /> {{ city.name }}</label></div>
          </section>
        </template>
      </fieldset>
      <p v-if="!editor.rule" class="cash-source">新增后默认不生效，可在列表中单独启用。</p>
    </form>
    <template v-else>
      <form class="cash-toolbar" @submit.prevent="search">
        <h3>折扣规则列表（共 {{ page?.total ?? '—' }} 条<span v-if="page?.activeCount != null"> · 已生效 {{ page.activeCount }} 条</span>）</h3>
        <input v-model="keyword" type="search" placeholder="搜索规则名称" aria-label="规则名称" />
        <select v-model="enabled" aria-label="生效状态"><option :value="undefined">全部状态</option><option :value="true">已启用</option><option :value="false">未启用</option></select>
        <button class="btn btn-sm" type="submit" :disabled="list.busy.value">查询</button>
      </form>
      <p v-if="list.busy.value" role="status">正在加载现金折扣规则…</p>
      <div v-else-if="list.error.value" role="alert"><p>{{ list.error.value }}</p><button class="btn btn-sm" type="button" @click="load()">重试</button></div>
      <div v-else-if="page?.items.length" class="table-wrap">
        <table class="data-table cash-table">
          <thead><tr><th>序号</th><th>规则名称</th><th>折扣时间（起 ~ 止）</th><th>最低消费</th><th>折扣范围</th><th>生效地区</th><th>状态</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="(rule, index) in page.items" :key="rule.id">
              <td>{{ (page.page - 1) * page.size + index + 1 }}</td>
              <td><strong>{{ rule.ruleName }}</strong><small>{{ rule.ruleCode }}</small></td>
              <td>{{ formatCatalogTime(rule.validFrom) }}<small>{{ rule.validTo ? '至 ' + formatCatalogTime(rule.validTo) : '长期' }}</small></td>
              <td>{{ formatOrderAmount(rule.minOrderAmount) }}</td>
              <td><span v-if="rule.salesMinRateBps !== null && rule.salesMaxRateBps !== null">{{ formatOrderDiscount(rule.salesMinRateBps) }} ~ {{ formatOrderDiscount(rule.salesMaxRateBps) }}</span><span v-else>未开放销售设置</span><small>自动 {{ formatOrderDiscount(rule.discountRateBps) }}</small></td>
              <td class="cash-region">{{ rule.provinceCodes.length ? rule.provinceCodes.map(code => regionNames.get(code) ?? code).join('、') : '全国' }}<small v-if="rule.cityCodes?.length">{{ rule.cityCodes.length }} 市</small></td>
              <td><span class="chip" :class="rule.enabled ? 'chip-success' : 'chip-muted'">{{ rule.enabled ? '已生效' : '未生效' }}</span></td>
              <td class="cash-ops">
                <button class="btn btn-sm" type="button" :disabled="action.busy.value" @click="openEditor(rule)">编辑</button>
                <button v-if="!rule.enabled" class="btn btn-sm cash-error" type="button" :disabled="action.busy.value" @click="removing = rule">删除</button>
                <button class="btn btn-sm btn-soft" type="button" :disabled="action.busy.value" @click="toggle(rule)">{{ rule.enabled ? '不生效' : '生效' }}</button>
              </td>
            </tr>
          </tbody>
        </table>
        <Pager :page="page.page" :total="page.total" :size="page.size" @change="load" />
      </div>
      <p v-else role="status">暂无匹配的现金折扣规则。</p>
    </template>
    <p v-if="action.error.value && !removing" class="cash-error" role="alert">{{ action.error.value }}</p>
    <p v-if="action.notice.value" class="cash-success" role="status">{{ action.notice.value }}</p>
    <template #footer>
      <button class="btn" type="button" :disabled="action.busy.value" @click="close">{{ editor ? '返回列表' : '关闭' }}</button>
      <button v-if="editor" class="btn btn-primary" type="submit" form="cash-rule-form" :disabled="action.busy.value">{{ editor.rule ? '保存修改' : '新增规则' }}</button>
      <button v-else class="btn btn-primary" type="button" :disabled="action.busy.value" @click="openEditor()">＋ 新增规则</button>
    </template>
  </EditorDialog>
  <EditorDialog v-if="removing" title="删除现金折扣规则" size="sm" @close="!action.busy.value && (removing = undefined)">
    <p>确定删除已停用的规则「{{ removing.ruleName }}」？</p>
    <p v-if="action.error.value" class="cash-error" role="alert">{{ action.error.value }}</p>
    <template #footer>
      <button class="btn" type="button" :disabled="action.busy.value" @click="removing = undefined">取消</button>
      <button class="btn btn-primary" type="button" :disabled="action.busy.value" @click="remove">确认删除</button>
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
.cash-ops { min-width: 160px; }
.cash-form { display: grid; gap: 12px; }
.cash-form fieldset { min-width: 0; padding: 12px; border: 1px solid var(--line); border-radius: 10px; }
.cash-form legend { padding: 0 5px; font-weight: 700; }
.cash-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(185px, 1fr)); gap: 10px; }
.cash-provinces { margin-top: 10px; }
.cash-city { margin-top: 12px; padding-top: 8px; border-top: 1px solid var(--line); }
.cash-city header { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.cash-provinces label, .cash-area label { padding: 4px 7px; border-radius: 6px; background: var(--surface-2); }
.cash-provinces input, .cash-area input { width: auto; margin: 0; vertical-align: middle; }
.cash-source { color: var(--text-2); }
.cash-error { color: var(--danger); }
.cash-success { color: var(--success); }
</style>
