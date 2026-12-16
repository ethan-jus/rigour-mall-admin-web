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
const tab = ref<'rules' | 'contracts'>(can('orders.accountRules') ? 'rules' : 'contracts')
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
  if (!can(value === 'contracts' ? 'orders.contractTemplates' : 'orders.accountRules')) return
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

onMounted(() => {
  if (can('orders.accountRules')) loadRules()
  else if (can('orders.contractTemplates')) loadTemplates()
})
</script>

<template>
  <EditorDialog title="账期规则和合同模块配置" eyebrow="ACCOUNT RULES · CONTRACT CONFIGURATION" size="xl"
    description="账期规则与合同模板分别维护。合同正文修改后，先确认保存，再单独生效。" @close="close">
    <nav class="settings-tabs" aria-label="账期配置分组">
      <button v-if="can('orders.accountRules')" class="tab" type="button" :class="{ 'is-active': tab === 'rules' }" :aria-pressed="tab === 'rules'" @click="selectTab('rules')">账期规则</button>
      <button v-if="can('orders.contractTemplates')" class="tab" type="button" :class="{ 'is-active': tab === 'contracts' }" :aria-pressed="tab === 'contracts'" @click="selectTab('contracts')">合同模块</button>
    </nav>
    <section v-if="tab === 'rules'" aria-label="账期规则">
      <p v-if="ruleTask.busy.value && !rules" role="status">正在加载账期规则…</p>
      <p v-if="ruleTask.error.value" role="alert" class="settings-error">{{ ruleTask.error.value }} <button v-if="!rules" class="btn btn-sm" type="button" @click="loadRules">重试</button></p>
      <p v-if="ruleTask.notice.value" role="status" class="settings-success">{{ ruleTask.notice.value }}</p>
      <form v-if="rules" id="account-rules-form" class="account-form" @submit.prevent="saveRules">
        <fieldset class="globals" :disabled="ruleTask.busy.value || !can('orders.accountRules')">
          <legend class="section-title">全局账期参数 <small>支付与提醒参数 · 非品类规则</small></legend>
          <div class="account-fields">
            <label class="field"><span>{{ statusText(labels.payMode, 'CASH') }}折扣（折）</span><input v-model.number="rules.cashDiscount" type="number" min="0.1" max="10" step="0.1" required /></label>
            <label class="field"><span>单俱乐部账期额度（元）</span><input v-model.number="rules.accountLimit" type="number" min="0.01" step="0.01" required /></label>
            <label class="field">
              <span>逾期提醒</span>
              <select v-model.number="rules.remindDays" required>
                <option v-for="option in labels.reminders" :key="option.code" :value="Number(option.code)">{{ option.label }}</option>
              </select>
            </label>
          </div>
          <p>实际账期天数由下方规则 A / B 按品类决定。</p>
        </fieldset>
        <section>
          <h3 class="section-title">区间边界规则（统一口径）<small>R = 剩余账期天数</small></h3>
          <div class="boundary">
            <header><strong>统一口径 · 左开右闭 (min, max]</strong>R 按北京时间计算，等于到期日与今天相差的自然日数。</header>
            <dl>
              <div><dt>区间判定</dt><dd>min &lt; R ≤ max，下界不含、上界包含</dd></div>
              <div><dt>边界归属</dt><dd>相邻档位的边界归入风险较高的一档</dd></div>
              <div><dt>最低档</dt><dd>包含 0 天，到期当天仍属高风险</dd></div>
              <div><dt>超账期</dt><dd>R 大于账期天数时归入第 1 档</dd></div>
              <div><dt>{{ statusText(labels.creditDueStatus, 'OVERDUE') }}</dt><dd>R &lt; 0 时单独标识，不属于三档</dd></div>
              <div><dt>连续性校验</dt><dd>第 1 档上界等于账期天数，相邻档位首尾相接，第 3 档下界为 0</dd></div>
            </dl>
          </div>
        </section>
        <fieldset v-for="rule in rules.rules" :key="rule.code" :disabled="ruleTask.busy.value || !can('orders.accountRules')">
          <legend class="section-title">规则 {{ rule.code }} · {{ statusText(labels.creditRuleType, rule.code) }} · {{ rule.days }} 天 <small>品类账期与三档预警</small></legend>
          <div class="rule-card">
            <header class="account-terms">
              <span class="rule-code">{{ rule.code }}</span>
              <div>
                <b>{{ statusText(labels.creditRuleType, rule.code) }}</b>
                <small>{{ rule.code === 'A' ? '台呢、台布及鹰眼设备，混单按较短账期' : '快消品及其他适用品类，按本档账期' }}</small>
              </div>
              <label>账期天数<input v-model.number="rule.days" type="number" :min="accountLimits.minDays" :max="accountLimits.maxDays" required />天</label>
            </header>
            <div v-for="(tier, index) in rule.tiers" :key="index" class="tier-fields">
              <strong>第 {{ index + 1 }} 档</strong>
              <label><span>档位名称</span><input v-model="tier.name" :maxlength="accountLimits.nameLength" required /></label>
              <div>
                <span>剩余天数区间</span>
                <div class="range-inputs">
                  <input v-model.number="tier.min" aria-label="剩余天数下界" type="number" min="0" :max="rule.days" required /> ~
                  <input v-model.number="tier.max" aria-label="剩余天数上界" type="number" min="1" :max="rule.days" required /> 天
                </div>
              </div>
              <div>
                <span>预警颜色</span>
                <div class="color-inputs">
                  <input v-model="tier.color" aria-label="预警颜色" type="color" />
                  <i :style="{ backgroundColor: tier.color }"></i>
                  <input v-model="tier.color" aria-label="预警色值" maxlength="7" pattern="#[a-fA-F0-9]{6}" placeholder="#RRGGBB" required />
                </div>
              </div>
              <small>{{ tier.min === 0 ? '0 ≤' : tier.min + ' <' }} R ≤ {{ tier.max }}</small>
            </div>
          </div>
        </fieldset>
        <section class="account-preview" aria-label="预警状态实时预览">
          <h3 class="section-title">预警状态实时预览 <small>随上方输入即时重算，含全部边界值</small></h3>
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
          <label class="field"><span>合同正文</span><textarea v-model="content" rows="17" maxlength="50000" required :disabled="contractTask.busy.value" placeholder="按纯文本编辑合同条款" /></label>
          <div v-if="template.variables.length" class="contract-variables"><span>可插入变量</span><button v-for="variable in template.variables" :key="variable" type="button" class="btn btn-sm" :disabled="contractTask.busy.value" @click="content += variableText(variable)">{{ variableText(variable) }}</button></div>
          <p>电子章 · {{ (template.candidate ?? template.active)?.sealFileKey ? '已随模板保留' : '未配置' }}</p>
        </div>
        <aside class="contract-preview">
          <header><h3>合同预览</h3><span>{{ previewStatus }}</span></header>
          <div class="contract-body"><h4>{{ template.title }}</h4>
          <pre>{{ content || '暂无已配置的合同正文。' }}</pre></div>
        </aside>
      </div>
    </section>
    <template #footer>
      <span class="settings-path">订单管理 → 订单列表 → {{ tab === 'rules' ? '账期规则' : '合同模块' }}</span>
      <template v-if="tab === 'rules'">
        <button v-if="can('orders.accountRules')" class="btn btn-soft" type="button" :disabled="!rules || ruleTask.busy.value" @click="defaults">恢复默认</button>
        <button class="btn" type="button" :disabled="ruleTask.busy.value" @click="close">取消</button>
        <button v-if="can('orders.accountRules')" class="btn btn-primary" form="account-rules-form" type="submit" :disabled="!rules || ruleTask.busy.value">保存账期规则</button>
      </template>
      <template v-else-if="can('orders.contractTemplates')">
        <button class="btn" type="button" :disabled="contractTask.busy.value" @click="close">关闭</button>
        <button class="btn btn-soft" type="button" :disabled="!dirty || !content.trim() || contractTask.busy.value" @click="confirmTemplate">确认（保存待生效）</button>
        <button class="btn btn-primary" type="button" :disabled="!template?.candidate || dirty || contractTask.busy.value" @click="publishTemplate">生效</button>
      </template>
    </template>
  </EditorDialog>
</template>

<style scoped>
.settings-tabs { display: flex; flex-wrap: wrap; margin-bottom: 18px; gap: 5px; }
.settings-tabs button { padding: 8px 16px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); color: var(--text-2); }
.settings-tabs .is-active { background: var(--brand-grad); border-color: transparent; color: white; }
.settings-path { margin-right: auto; font-size: 11px; color: var(--text-3); }
.account-form, .contract-editor { display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; }
.account-form fieldset { min-width: 0; padding: 0; margin: 0; border: 0; }
.section-title {
  display: flex; align-items: center; flex-wrap: wrap; gap: 10px; width: 100%; padding: 0 0 9px;
  margin: 0 0 13px; border-bottom: 1px dashed var(--line-strong); font-size: 13px; font-weight: 700;
}
.section-title::before { content: '§'; display: grid; place-items: center; width: 21px; height: 21px; border-radius: 6px; color: var(--brand-ink); background: var(--brand-soft); }
.section-title small, .account-terms small, .globals p { color: var(--text-3); font-weight: 400; font-size: 11px; }
.account-fields, .boundary dl, .contract-versions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.globals p { margin: 8px 0 0; }
.boundary, .rule-card, .contract-preview { border: 1px solid var(--line); border-radius: 12px; }
.boundary { background: var(--surface-2); padding: 12px 16px; border-left: 3px solid var(--brand); font-size: 11.5px; line-height: 1.6; }
.boundary header { display: flex; flex-wrap: wrap; gap: 5px 12px; align-items: baseline; color: var(--text-2); }
.boundary strong { font-size: 12.5px; color: var(--brand-ink); }
.boundary dl { margin: 6px 0 0; gap: 0 22px; }
.boundary dl div { display: flex; gap: 10px; padding: 7px 0; border-bottom: 1px dashed var(--line); }
.boundary dt { min-width: 78px; color: var(--text-3); }
.boundary dd { margin: 0; font-weight: 600; }
.rule-card { padding-bottom: 10px; overflow: hidden; box-shadow: var(--shadow); }
.account-terms { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 11px 14px; border-bottom: 1px solid var(--line); background: var(--surface-2); font-size: 13px; }
.rule-code { display: grid; place-items: center; width: 30px; height: 30px; background: var(--brand-grad); color: white; border-radius: 8px; font-weight: 800; }
.account-terms > div { flex: 1 1 130px; }
.account-terms small { display: block; margin-top: 2px; }
.account-terms label, .range-inputs, .color-inputs { display: flex; align-items: center; gap: 6px; color: var(--text-2); font-size: 11px; }
.rule-card input { width: 100%; min-width: 0; height: 28px; padding: 5px 7px; border: 1px solid var(--line-strong); border-radius: 7px; background: var(--surface); color: var(--text-1); font-size: 12px; }
.account-terms input, .range-inputs input { width: 62px; text-align: center; }
.tier-fields { display: grid; grid-template-columns: 54px minmax(100px, 1.05fr) minmax(154px, 1.25fr) minmax(140px, 1.4fr) 1.05fr; gap: 12px; align-items: center; padding: 10px 0; margin: 0 14px; }
.tier-fields + .tier-fields { border-top: 1px dashed var(--line); }
.tier-fields > strong { text-align: center; padding: 5px 4px; font-size: 11px; color: var(--brand-ink); background: var(--brand-soft); border-radius: 6px; }
.tier-fields span { display: block; font-size: 10.5px; margin-bottom: 5px; color: var(--text-3); }
.color-inputs input[type='color'] { width: 32px; padding: 2px; flex: none; cursor: pointer; }
.color-inputs i { width: 16px; height: 16px; border-radius: 4px; flex: none; box-shadow: 0 0 0 1px var(--line-strong); }
.tier-fields small { padding: 6px 8px; background: var(--surface-2); border: 1px solid var(--line); border-radius: 7px; font: 11px/1.5 monospace; color: var(--text-2); }
.account-preview table { min-width: 0; width: 100%; table-layout: fixed; }
.account-preview :is(th, td) { white-space: normal; overflow-wrap: anywhere; padding: 7px; font-size: 11px; }
.warning-chip { display: inline-block; padding: 3px 6px; border-left: 4px solid var(--warning-color, var(--line)); background: var(--surface-2); border-radius: 6px; }
.contract-settings { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr); align-items: start; gap: 24px; }
.contract-editor { min-width: 0; gap: 18px; align-content: start; }
.contract-editor .field { min-width: 0; align-content: start; }
.contract-editor :is(select, textarea) { width: 100%; min-width: 0; }
.contract-editor textarea { min-height: 330px; resize: vertical; font-size: 14px; line-height: 1.9; }
.contract-versions { gap: 10px 16px; background: var(--surface-2); border-radius: 10px; padding: 13px; }
.contract-versions span, .contract-variables, .contract-editor p, .contract-preview header span { font-size: 12px; color: var(--text-3); }
.contract-versions b { display: block; margin-top: 4px; color: var(--text-1); }
.contract-variables { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.contract-variables button { max-width: 100%; overflow-wrap: anywhere; white-space: normal; }
.contract-preview { position: sticky; top: 0; min-width: 0; padding: 17px; background: var(--surface-2); overflow-wrap: anywhere; }
.contract-preview header { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 8px; margin-bottom: 13px; }
.contract-preview h3 { margin: 0; font-size: 14px; }
.contract-body { min-height: min(570px, 46dvh); max-height: min(720px, 55dvh); overflow: auto; background: #fff; color: #25243a; padding: 25px; border: 1px solid var(--line); border-radius: 7px; font-size: 13px; line-height: 2; }
.contract-body h4 { text-align: center; margin: 0 0 20px; font-size: 16px; }
.contract-body pre { font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; }
.settings-error { color: var(--danger); }
.settings-success { color: var(--success); }
@media (max-width: 1000px) {
  .contract-settings { grid-template-columns: minmax(0, 1fr); }
  .contract-preview { position: static; }
  .contract-body { min-height: 250px; padding: 14px; }
}
@media (max-width: 740px) {
  .account-fields, .boundary dl { grid-template-columns: minmax(0, 1fr); }
  .tier-fields { grid-template-columns: 60px minmax(0, 1fr); }
  .tier-fields > :nth-child(n + 3) { grid-column: 1 / -1; }
  .settings-path { display: none; }
}
@media (max-width: 480px) {
  .contract-versions { grid-template-columns: minmax(0, 1fr); }
  .settings-tabs button { flex: 1; padding-inline: 5px; }
  .boundary dt { min-width: 60px; }
}
</style>
