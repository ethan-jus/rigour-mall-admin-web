<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { statusText, type OrderLabels } from '../api/orderDisplay'
import { formatCatalogTime } from '../api/catalogTime'
import {
  accountLimits, validateAccountRule, confirmContractTemplate, getAccountRules, getContractTemplates, publishContractTemplate,
  saveAccountRules, warningTier, type AccountRules, type ContractTemplate,
} from '../api/orderSettings'
import EditorDialog from '../components/EditorDialog.vue'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'

const props = defineProps<{ labels: OrderLabels }>()
const emit = defineEmits<{ close: []; saved: [rules: AccountRules] }>()
const tab = ref<'rules' | 'contracts'>('rules')
const ruleTask = useTask()
const contractTask = useTask()
const rules = ref<AccountRules>()
const templateList = ref<ContractTemplate[]>()
const templateCode = ref('')
const texts = ref<Record<string, string>>({})
const template = computed(() => templateList.value?.find(item => item.templateCode === templateCode.value))
const savedText = computed(() => template.value?.candidate?.content ?? template.value?.active?.content ?? '')
const content = computed({
  get: () => texts.value[templateCode.value] ?? savedText.value,
  set: (value: string) => { texts.value[templateCode.value] = value },
})
const dirty = computed(() => content.value !== savedText.value)
const previewStatus = computed(() => {
  if (dirty.value) return '草稿预览 · 尚未确认'
  const version = template.value?.candidate ?? template.value?.active
  return version ? statusText(props.labels.templateStatus, version.status) : '编辑预览'
})
const previewRows = computed(() => {
  const active = rules.value?.rules ?? []
  const boundaries = active.flatMap(rule => rule.tiers.flatMap(tier => [tier.min, tier.max]))
  const days = [...new Set([-1, 0, ...boundaries])].filter(day => Number.isSafeInteger(day)).sort((a, b) => b - a)
  return days.map(day => ({
    day,
    tiers: active.map(rule => ({ code: rule.code, tier: warningTier(rule, day, props.labels.creditDueStatus) })),
  }))
})

function loadRules() {
  void ruleTask.run(async () => { rules.value = await getAccountRules() })
}

function loadTemplates() {
  void contractTask.run(async () => {
    const items = await getContractTemplates()
    templateList.value = items
    if (!items.some(item => item.templateCode === templateCode.value)) templateCode.value = items[0]?.templateCode ?? ''
  })
}

function selectTab(value: 'rules' | 'contracts') {
  if (value === 'contracts' && !can('orders.contractTemplates')) return
  if (value === 'contracts' && !templateList.value && !contractTask.busy.value) loadTemplates()
  tab.value = value
}

function defaults() {
  if (!rules.value) return
  rules.value = {
    version: rules.value.version, cashDiscount: 8, accountLimit: 50000, remindDays: 3,
    rules: [
      { code: 'A', days: 30, tiers: [
        { name: '正常 / 安全', min: 20, max: 30, color: '#2F80ED' },
        { name: '中风险 / 关注', min: 10, max: 20, color: '#E9B23C' },
        { name: '高风险 / 预警', min: 0, max: 10, color: '#E8664C' },
      ] },
      { code: 'B', days: 60, tiers: [
        { name: '正常 / 安全', min: 30, max: 60, color: '#2F80ED' },
        { name: '中风险 / 关注', min: 10, max: 30, color: '#E9B23C' },
        { name: '高风险 / 预警', min: 0, max: 10, color: '#E8664C' },
      ] },
    ],
  }
  ruleTask.notice.value = '已恢复默认值到草稿。'
  ruleTask.error.value = ''
}

function saveRules() {
  const draft = rules.value
  if (!draft || !can('orders.accountRules')) return
  void ruleTask.run(async () => {
    if (!props.labels.reminders.some(item => item.code === String(draft.remindDays))) {
      throw new Error('到期提醒选项已停用或不存在，请重新选择。')
    }
    draft.rules.forEach(validateAccountRule)
    const saved = await saveAccountRules(draft)
    rules.value = saved
    emit('saved', saved)
  }, '账期规则已保存。')
}

function replaceTemplate(saved: ContractTemplate) {
  templateList.value = templateList.value?.map(item => item.templateCode === saved.templateCode ? saved : item)
  delete texts.value[saved.templateCode]
}

function confirmTemplate() {
  const current = template.value
  if (!can('orders.contractTemplates') || !current || !content.value.trim() || !dirty.value) return
  const body = content.value
  void contractTask.run(async () => {
    replaceTemplate(await confirmContractTemplate(current, body))
  }, '合同版本已确认，等待生效。')
}

function publishTemplate() {
  const current = template.value
  const candidate = current?.candidate
  if (!can('orders.contractTemplates') || !current || !candidate || dirty.value) return
  void contractTask.run(async () => {
    replaceTemplate(await publishContractTemplate(current, candidate))
  }, '合同版本已生效。')
}

function variableText(variable: string) {
  return variable.startsWith('{') ? variable : '{{' + variable + '}}'
}

function close() {
  if (!ruleTask.busy.value && !contractTask.busy.value) emit('close')
}

onMounted(loadRules)
</script>

<template>
  <EditorDialog title="账期规则和合同模块配置" eyebrow="ACCOUNT RULES · CONTRACT CONFIGURATION" size="xl"
    description="按品类维护账期和预警；合同正文确认保存后，可单独生效。" @close="close">
    <nav class="tabs settings-tabs" aria-label="账期配置分组">
      <button class="tab" type="button" :class="{ 'is-active': tab === 'rules' }" :aria-pressed="tab === 'rules'" @click="selectTab('rules')">账期规则</button>
      <button v-if="can('orders.contractTemplates')" class="tab" type="button" :class="{ 'is-active': tab === 'contracts' }" :aria-pressed="tab === 'contracts'" @click="selectTab('contracts')">合同模块</button>
    </nav>
    <section v-if="tab === 'rules'" aria-label="账期规则">
      <p v-if="ruleTask.busy.value && !rules" role="status">正在加载账期规则…</p>
      <p v-if="ruleTask.error.value" role="alert" class="settings-error">{{ ruleTask.error.value }} <button v-if="!rules" class="btn btn-sm" type="button" @click="loadRules">重试</button></p>
      <p v-if="ruleTask.notice.value" role="status" class="settings-success">{{ ruleTask.notice.value }}</p>
      <form v-if="rules" id="account-rules-form" class="account-form" @submit.prevent="saveRules">
        <fieldset :disabled="ruleTask.busy.value || !can('orders.accountRules')">
          <legend>全局账期参数</legend>
          <div class="account-fields">
            <label class="field"><span>{{ statusText(labels.payMode, 'CASH') }}折扣（折）</span><input v-model.number="rules.cashDiscount" type="number" min="0.1" max="10" step="0.1" required /></label>
            <label class="field"><span>单俱乐部账期额度（元）</span><input v-model.number="rules.accountLimit" type="number" min="0.01" step="0.01" required /></label>
            <label class="field">
              <span>到期提醒</span>
              <select v-model.number="rules.remindDays" required>
                <option v-for="option in labels.reminders" :key="option.code" :value="Number(option.code)">{{ option.label }}</option>
              </select>
            </label>
          </div>
        </fieldset>
        <section class="boundary"><b>区间边界规则</b><p>R 为剩余账期天数，采用左开右闭区间，边界值归入风险较高档。最低档包含 0 天，负数显示「{{ statusText(labels.creditDueStatus, 'OVERDUE') }}」。</p></section>
        <fieldset v-for="rule in rules.rules" :key="rule.code" :disabled="ruleTask.busy.value || !can('orders.accountRules')">
          <legend>规则 {{ rule.code }} · {{ statusText(labels.creditRuleType, rule.code) }} · {{ rule.days }} 天</legend>
          <div class="account-terms"><label class="field"><span>账期天数</span><input v-model.number="rule.days" type="number" :min="accountLimits.minDays" :max="accountLimits.maxDays" required /></label><p>{{ rule.code === 'A' ? '混单按较短账期。' : '该类商品按本档账期。' }}</p></div>
          <div v-for="(tier, index) in rule.tiers" :key="index" class="tier-fields">
            <span>第 {{ index + 1 }} 档</span>
            <label class="field"><span>档位名称</span><input v-model="tier.name" :maxlength="accountLimits.nameLength" required /></label>
            <label class="field"><span>剩余天数下界</span><input v-model.number="tier.min" type="number" min="0" :max="rule.days" required /></label>
            <label class="field"><span>剩余天数上界</span><input v-model.number="tier.max" type="number" min="1" :max="rule.days" required /></label>
            <label class="field"><span>预警颜色</span><input v-model="tier.color" type="color" /></label>
            <small>{{ tier.min === 0 ? '0 ≤' : `${tier.min} <` }} R ≤ {{ tier.max }}</small>
          </div>
        </fieldset>
        <section class="account-preview" aria-label="预警状态实时预览">
          <h3>预警状态实时预览</h3>
          <table class="data-table"><thead><tr><th>剩余账期 R</th><th v-for="rule in rules.rules" :key="rule.code">规则 {{ rule.code }} · {{ rule.days }} 天</th></tr></thead>
            <tbody>
              <tr v-for="row in previewRows" :key="row.day">
                <td>{{ row.day }} 天</td>
                <td v-for="{ code, tier } in row.tiers" :key="code">
                  <span class="warning-chip" :style="{ '--warning-color': tier?.color }">{{ tier?.name ?? '无匹配档位' }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </section>
      </form>
    </section>
    <section v-else aria-label="合同模块">
      <p v-if="contractTask.busy.value && !templateList" role="status">正在加载合同模板…</p>
      <p v-if="contractTask.error.value" role="alert" class="settings-error">{{ contractTask.error.value }} <button v-if="!templateList" class="btn btn-sm" type="button" @click="loadTemplates">重试</button></p>
      <p v-if="contractTask.notice.value" role="status" class="settings-success">{{ contractTask.notice.value }}</p>
      <p v-if="templateList?.length === 0" role="status">暂无合同模板。</p>
      <div v-if="template" class="contract-settings">
        <div class="contract-editor">
          <label class="field"><span>合同模板</span><select v-model="templateCode" :disabled="contractTask.busy.value"><option v-for="item in templateList" :key="item.templateCode" :value="item.templateCode">{{ item.title }} · {{ item.templateCode }}</option></select></label>
          <div class="contract-versions">
            <span>已确认版本 <b>{{ template.candidate ? 'V' + template.candidate.versionNo : '—' }}</b></span>
            <span>当前生效版本 <b>{{ template.active ? 'V' + template.active.versionNo : '—' }}</b></span>
            <span>生效时间 <b>{{ formatCatalogTime(template.active?.activatedAt) }}</b></span>
          </div>
          <label class="field"><span>合同正文</span><textarea v-model="content" rows="16" maxlength="50000" :disabled="contractTask.busy.value" placeholder="按纯文本编辑合同条款" /></label>
          <div v-if="template.variables.length" class="contract-variables"><span>可插入变量</span><button v-for="variable in template.variables" :key="variable" type="button" class="btn btn-sm" :disabled="contractTask.busy.value" @click="content += variableText(variable)">{{ variableText(variable) }}</button></div>
          <p>电子章 · {{ (template.candidate ?? template.active)?.sealFileKey ? '已随模板保留' : '未配置' }}</p>
        </div>
        <aside class="contract-preview">
          <header><h3>合同预览</h3><span>{{ previewStatus }}</span></header>
          <h4>{{ template.title }}</h4>
          <pre>{{ content || '暂无已配置的合同正文。' }}</pre>
        </aside>
      </div>
    </section>
    <template #footer>
      <template v-if="tab === 'rules'">
        <button v-if="can('orders.accountRules')" class="btn btn-soft" type="button" :disabled="!rules || ruleTask.busy.value" @click="defaults">恢复默认</button>
        <button class="btn" type="button" :disabled="ruleTask.busy.value" @click="close">取消</button>
        <button v-if="can('orders.accountRules')" class="btn btn-primary" form="account-rules-form" type="submit" :disabled="!rules || ruleTask.busy.value">保存账期规则</button>
      </template>
      <template v-else>
        <button class="btn" type="button" :disabled="contractTask.busy.value" @click="close">关闭</button>
        <button class="btn btn-soft" type="button" :disabled="!dirty || !content.trim() || contractTask.busy.value" @click="confirmTemplate">确认（保存待生效）</button>
        <button class="btn btn-primary" type="button" :disabled="!template?.candidate || dirty || contractTask.busy.value" @click="publishTemplate">生效</button>
      </template>
    </template>
  </EditorDialog>
</template>

<style scoped>
.settings-tabs { margin-bottom: 12px; }
.account-form, .contract-editor { display: grid; gap: 12px; }
.account-form fieldset, .boundary, .account-preview, .contract-preview { min-width: 0; padding: 12px; border: 1px solid var(--line); border-radius: 10px; }
.account-form legend { padding: 0 5px; font-weight: 700; }
.account-fields, .tier-fields, .contract-settings { display: grid; gap: 10px; }
.account-fields { grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); }
.account-terms, .contract-versions, .contract-variables { display: flex; flex-wrap: wrap; align-items: end; gap: 10px; }
.account-terms input { max-width: 130px; }
.tier-fields { grid-template-columns: max-content minmax(110px, 1fr) repeat(2, minmax(75px, 1fr)) minmax(72px, 1fr) max-content; align-items: end; margin-top: 10px; }
.tier-fields > span, .tier-fields > small { padding-bottom: 7px; }
.boundary p { margin: 4px 0 0; }
.account-preview h3 { margin-top: 0; }
.warning-chip { padding: 3px 6px; border-left: 4px solid var(--warning-color, var(--line)); background: var(--surface-2); border-radius: 6px; }
.contract-settings { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.contract-preview { background: var(--surface-2); }
.contract-preview header { display: flex; align-items: baseline; flex-wrap: wrap; gap: 8px; }
.contract-preview h3, .contract-preview h4 { margin-block: 4px; }
.contract-preview pre { font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; }
.settings-error { color: var(--danger); }
.settings-success { color: var(--success); }
@media (max-width: 730px) { .tier-fields, .contract-settings { grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); } }
</style>
