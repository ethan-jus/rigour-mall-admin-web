<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { toast } from '../toast'
import { formatOrderAmount, statusText, type OrderLabels } from '../api/orderDisplay'
import {
  baseTerm, checkoutDraft, checkoutValues, getAccountRules, isCashDiscountStep, saveAccountRules, saveRisk, validateTerms,
  type AccountRules, type CheckoutEditor, type RiskSettings, type TermOption,
} from '../api/orderSettings'
import { useOrderRead } from './useOrderRead'
import EditorDialog from '../components/EditorDialog.vue'
import OrderTemplateSettings from './OrderTemplateSettings.vue'
import { accountChanges } from './orderSettingsForm'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'

const props = defineProps<{ labels: OrderLabels }>()
const emit = defineEmits<{ close: []; saved: [rules: AccountRules] }>()
const tab = ref<'rules' | 'contracts' | 'risk'>(can('orders.accountRules') ? 'rules' : 'contracts')
const contracts = ref<InstanceType<typeof OrderTemplateSettings>>()
const { run: read, busy: loading, error } = useTask()
const { run, busy } = useTask()
const confirmDiscard = ref(false)
const saved = ref<AccountRules>()
const pricing = ref<CheckoutEditor>()
const preview = computed(() => {
  if (!pricing.value) return {}
  try { return { values: checkoutValues(pricing.value, saved.value?.cashDiscount) } }
  catch (cause) { return { error: (cause as Error).message } }
})
const keepingLegacyDiscount = computed(() => {
  const original = saved.value?.cashDiscount
  return original != null && !isCashDiscountStep(original) && Number(pricing.value?.cashDiscount) === original
})
const modes = ref<TermOption[]>([])
const preferred = ref(-1)
const risk = ref<RiskSettings>()
// 预览跟随当前草稿，切换账龄时不改变法务评估按实际逾期天数计算的口径。
const riskFlow = computed(() => {
  const draft = risk.value
  if (!draft) return []
  const { basis, stageOneDays, stageTwoDays } = draft
  if (!Number.isInteger(stageOneDays) || !Number.isInteger(stageTwoDays)
    || stageOneDays < 1 || stageOneDays >= stageTwoDays || stageTwoDays >= 90) return []
  return [basis === 'AGING' ? '应收账龄' : '逾期天数', `${stageOneDays}天 · 一级关注`, `${stageTwoDays}天 · 二级升级`]
})
const adding = ref<{ name: string; days?: number }>()
const removing = ref<number>()
const replacement = ref<number>()
const pending = computed(() => adding.value || removing.value !== undefined)
const enabled = computed(() => modes.value.filter(m => m.enabled))
const locked = computed(() => busy.value || !!contracts.value?.saving)
const changes = computed(() => {
  const account = saved.value && can('orders.accountRules')
    ? accountChanges(saved.value, modes.value, preferred.value, risk.value, adding.value, pricing.value) : []
  return account.concat(contracts.value?.unsaved ?? [])
})

function resetModes(value: AccountRules) {
  pricing.value = typeof value.cashDiscountEnabled === 'boolean' ? checkoutDraft(value) : undefined
  modes.value = value.modes.map(item => ({ ...item }))
  preferred.value = modes.value.findIndex(row => row.termCode === value.defaultTermCode)
}

function title(mode: TermOption) {
  return baseTerm(mode.termCode) ? props.labels.creditRuleType[mode.termCode!] || mode.name : mode.name
}

const verifiedTemplates = computed(() => can('orders.contractTemplates') ? contracts.value?.templates : undefined)
function templateFor(mode: TermOption) {
  if (!mode.templateCode || mode.termCode === 'CASH') return
  const matches = verifiedTemplates.value?.filter(entry => entry.templateCode === mode.templateCode && !entry.readOnly)
  return matches?.length === 1 ? matches[0] : undefined
}

// 只管账期时依赖服务端就绪标识。具备合同权限时以刚刷新的模板为准，刷新失败不能复用旧值。
function readyFromRules(mode: TermOption) {
  return can('orders.accountRules') && !can('orders.contractTemplates') && !!mode.termCode && !!mode.templateCode
    && saved.value?.contractReadyTerms?.includes(mode.termCode) === true
}

function templateState(mode: TermOption) {
  if (mode.termCode === 'CASH') return '即时付款 · 无账期合同'
  if (!mode.templateCode) return mode.termCode ? '未关联合同模板' : '保存后生成合同模板'
  if (readyFromRules(mode)) return '对应合同：已生效'
  if (!can('orders.contractTemplates') && saved.value?.contractReadyTerms) return '对应合同：尚未生效'
  const item = templateFor(mode)
  if (!item) return mode.templateCode + (verifiedTemplates.value ? ' · 未找到模板' : ' · 生效状态未核实')
  if (item.active?.status === 'ACTIVE') return '对应合同：已生效 · V' + item.active.versionNo
  return item.candidate ? '对应合同：已确认 · 待生效' : '对应合同：尚未生效'
}

function missingContract(mode: TermOption) {
  return mode.termCode !== 'CASH' && !readyFromRules(mode) && templateFor(mode)?.active?.status !== 'ACTIVE'
}

function paymentPreview(mode: TermOption) {
  const label = (mode.termCode === 'CASH' ? '即时付款 · ' : '') + mode.days + '天'
  const preferredLabel = modes.value[preferred.value] === mode ? ' · 默认' : ''
  const pending = missingContract(mode) && (verifiedTemplates.value || !mode.templateCode || saved.value?.contractReadyTerms)
  return label + preferredLabel + (pending ? ' · 待合同生效' : missingContract(mode) ? ' · 生效状态未核实' : '')
}

function canPrefer(mode: TermOption) {
  return mode.enabled && !missingContract(mode)
}

// 与支付方式保存接口一致。只复核本次新增启用、修改天数和新设默认的档位，存量未配置合同不影响其他设置。
function requiresContract(mode: TermOption, index: number) {
  if (!mode.enabled || !missingContract(mode)) return false
  const old = saved.value?.modes.find(row => row.termCode === mode.termCode)
  return !old?.enabled || old.days !== mode.days ||
    (preferred.value === index && saved.value?.defaultTermCode !== mode.termCode)
}

function openTemplate(code: string) {
  tab.value = 'contracts'
  contracts.value?.selectTemplate(code)
}

const rulesRead = useOrderRead()

function load() {
  // 合同维护人员也可按订单查看权限读取已保存的档位，配置和风控仍需各自的管理权限。
  if (!can('orders') || !(can('orders.accountRules') || can('orders.contractTemplates'))) return
  void read(async () => {
    const value = await rulesRead.load(getAccountRules)
    if (!value) return
    saved.value = value
    if (can('orders.accountRules')) {
      resetModes(value)
      risk.value = { ...value.risk }
    }
  })
}

function close() {
  if (locked.value) {
    toast('正在保存，请稍后关闭。', 'info')
    return
  }
  if (changes.value.length) confirmDiscard.value = true
  else emit('close')
}

function addMode() {
  if (!adding.value) return
  const row = { name: adding.value.name.trim(), days: Number(adding.value.days), enabled: false }
  try {
    validateTerms([...modes.value, row], preferred.value < 0 ? modes.value.length : preferred.value)
    modes.value.push(row)
    adding.value = undefined
  } catch (e) {
    toast((e as Error).message, 'error')
  }
}

function confirmDelete() {
  const index = removing.value
  if (index === undefined || baseTerm(modes.value[index]?.termCode)) return
  if (preferred.value === index) {
    if (replacement.value === undefined || replacement.value === index || !modes.value[replacement.value] || !canPrefer(modes.value[replacement.value])) {
      toast('删除默认账期前请明确选择替代的默认方式', 'error')
      return
    }
    preferred.value = replacement.value
  }
  if (preferred.value > index) preferred.value--
  modes.value.splice(index, 1)
  removing.value = undefined
}

function save() {
  const current = saved.value
  const isRisk = tab.value === 'risk'
  if (!current || !can('orders') || !can('orders.accountRules') || (!isRisk && (pending.value || preview.value.error)) || locked.value) return
  if (!isRisk && modes.value.some(requiresContract)) {
    toast('请先核实对应的生效合同，再启用账期、修改天数或设置默认选项。', 'error')
    return
  }
  void run(async () => {
    const next = isRisk ? await saveRisk(current.version, risk.value!)
      : await saveAccountRules(current.version, modes.value, preferred.value, pricing.value, current.cashDiscount)
    saved.value = next
    if (isRisk) risk.value = { ...next.risk }
    else {
      resetModes(next)
      void contracts.value?.refresh()
    }
    emit('saved', next)
  }, isRisk ? '已保存内部风控设置。' : '已保存支付与账期。')
}

onMounted(load)
</script>

<template>
  <EditorDialog title="账期规则和合同模块配置" eyebrow="ACCOUNT RULES · CONTRACT CONFIGURATION" size="xl"
    :description="'线上支付与账期最长30天，' + (risk ? risk.stageOneDays + '/' + risk.stageTwoDays + '天' : '') + '内部风控单独维护。合同正文与电子章仍需确认后再生效。'" @close="close">
    <nav class="policy-tabs" aria-label="支付、合同与内部风控配置">
      <button v-if="can('orders.accountRules')" class="btn policy-tab" :disabled="locked" :aria-pressed="tab === 'rules'" :class="{ 'is-active': tab === 'rules' }" @click="tab = 'rules'">支付与账期</button>
      <button v-if="can('orders.contractTemplates')" class="btn policy-tab" :disabled="locked" :aria-pressed="tab === 'contracts'" :class="{ 'is-active': tab === 'contracts' }" @click="tab = 'contracts'">合同模块</button>
      <button v-if="can('orders.accountRules')" class="btn policy-tab" :disabled="locked" :aria-pressed="tab === 'risk'" :class="{ 'is-active': tab === 'risk' }" @click="tab = 'risk'">内部风控</button>
    </nav>
    <p v-if="loading && !saved" role="status">正在加载支付方式…</p>
    <button v-if="error && !saved" class="link-btn" @click="load">重新加载支付方式</button>
    <OrderTemplateSettings v-if="can('orders.contractTemplates')" v-show="tab === 'contracts'" ref="contracts" :labels="labels" :terms="saved?.modes" />
    <template v-if="tab !== 'contracts' && can('orders.accountRules')">
      <fieldset v-if="saved && tab === 'rules'" class="policy" :disabled="locked">
        <section v-if="pricing" class="mall-rules" aria-labelledby="mall-rules-title">
          <h4 id="mall-rules-title">当前商城规则</h4>
          <div class="mall-rule-grid">
            <div class="form-item">
              <label for="ptCashDiscount">基础现金折扣（折）</label>
              <input id="ptCashDiscount" type="number" inputmode="decimal" :min="keepingLegacyDiscount ? 0.01 : 1" max="10"
                :step="keepingLegacyDiscount ? 'any' : '0.1'" required :value="pricing.cashDiscount"
                aria-describedby="ptCashNote" @input="pricing.cashDiscount = ($event.target as HTMLInputElement).value" />
              <small id="ptCashNote">现金支付到手价折扣，1至10折，步长0.1。账期订单不叠加现金折扣。<template v-if="pricing.cashDiscountEnabled">改动随底部保存生效。</template>
                <strong v-else>折扣未启用。仅修改折数不会生效，请在下方补充设置中开启并保存。</strong>
                <span v-if="keepingLegacyDiscount">当前保留历史折扣 {{ saved.cashDiscount }} 折，修改其他设置不会改变此值。</span>
              </small>
            </div>
            <div class="form-item">
              <label for="ptRemindDays">到期提醒（天）</label>
              <input id="ptRemindDays" type="number" inputmode="numeric" min="0" max="30" step="1" required
                :value="pricing.remindDays" aria-describedby="ptRemindNote"
                @input="pricing.remindDays = ($event.target as HTMLInputElement).value" />
              <small id="ptRemindNote">账期到期前提醒天数，0表示不提前提醒，最长30天。改动随底部保存生效。</small>
            </div>
          </div>
          <p v-if="preview.error" role="alert">{{ preview.error }}</p>
        </section>
        <p v-else>当前服务暂不支持修改商城规则。</p>
        <header class="intro">
          <div><h3>支付与账期</h3><p>现金与货到付款为基础方式，信用账期支持新增和删除。变更先保存在本窗口草稿，点击底部保存后生效，历史订单和合同不追改。</p></div>
          <span class="policy-tag">线上最长30天</span>
        </header>
        <div class="toolbar">
          <p>信用账期可配置1–30天，每个天数保留一个档位。</p>
          <button class="btn btn-primary" :disabled="!!pending || modes.length >= 32" @click="adding = { name: '' }">＋ 新增账期</button>
        </div>
        <form v-if="adding" class="draft" @submit.prevent="addMode">
          <h4>新增信用账期</h4>
          <p>账期先加入草稿。保存后生成专属模板，合同生效后才可启用。信用账期天数不可重复，货到付款可与信用账期同天。</p>
          <div class="pair">
            <label><span>账期名称 <b class="danger" aria-hidden="true">*</b></span><input v-model="adding.name" maxlength="30" placeholder="例如：10天信用账期（30字以内）" required /></label>
            <label><span>账期天数 <b class="danger" aria-hidden="true">*</b></span><input v-model.number="adding.days" type="number" min="1" max="30" step="1" required placeholder="1–30天" /></label>
          </div>
          <div class="draft-actions">
            <button type="button" class="btn btn-sm" @click="adding = undefined">取消新增</button>
            <button class="btn btn-sm btn-primary" type="submit">添加到账期草稿</button>
          </div>
        </form>
        <section v-if="removing !== undefined" class="draft removing">
          <h4>确认删除“{{ title(modes[removing]) }}”？</h4>
          <p>保存后该账期不再供新订单选择，原订单和合同版本继续保留。</p>
          <label v-if="preferred === removing">替代默认支付方式
            <select v-model="replacement">
              <option :value="undefined">请选择</option>
              <template v-for="(row, i) in modes" :key="i">
                <option v-if="i !== removing && canPrefer(row)" :value="i">{{ title(row) }}</option>
              </template>
            </select>
          </label>
          <div class="draft-actions">
            <button class="btn btn-sm" type="button" @click="removing = undefined">取消</button>
            <button class="btn btn-sm btn-danger" type="button" @click="confirmDelete">确认删除</button>
          </div>
        </section>
        <div class="cards">
          <article v-for="(mode, i) in modes" :key="mode.termCode || 'draft-' + mode.days" :class="{ enabled: mode.enabled }">
            <header><h4>{{ title(mode) }}</h4>
              <small v-if="baseTerm(mode.termCode)">基础方式</small>
              <button v-else class="link-btn danger" :disabled="!!pending" @click="removing = i; replacement = undefined">删除</button>
            </header>
            <div class="days">
              <input v-if="mode.termCode === 'COD'" v-model.number="mode.days" type="number" min="1" max="30" aria-label="货到付款天数" />
              <template v-else>{{ mode.days }}</template><small>天</small>
            </div>
            <p>{{ mode.termCode === 'CASH' ? '下单即时付款，不产生延期应付账期。' : mode.termCode === 'COD' ? '收货后付款，默认7天，可设置1至30天。' : '信用账期档位，可删除，线上账期最长30天。' }}</p>
            <label><input v-model="mode.enabled" type="checkbox" :disabled="!!pending || (!mode.enabled && missingContract(mode))" @change="!modes[preferred]?.enabled && (preferred = modes.findIndex(canPrefer))" />在小程序提供此选项</label>
            <label><input v-model="preferred" type="radio" :value="i" name="ptDefault" :disabled="!!pending || !canPrefer(mode)" />设为默认选项</label>
            <div class="contract-state">
              <small :class="{ pending: missingContract(mode) }">{{ templateState(mode) }}</small>
              <small v-if="missingContract(mode) && (verifiedTemplates || !mode.templateCode || (!can('orders.contractTemplates') && saved?.contractReadyTerms))" class="pending">{{ mode.enabled ? '无生效合同，小程序暂不可选' : '合同生效后可启用' }}</small>
              <button v-if="mode.templateCode && templateFor(mode)" class="btn btn-sm btn-soft" @click="openTemplate(mode.templateCode)">
                {{ missingContract(mode) ? '去配置' : '查看配置' }}
              </button>
            </div>
          </article>
        </div>
        <section class="preview">
          <h4>小程序支付选项预览</h4>
          <p v-if="!enabled.length">当前没有启用选项，保存前至少启用一种支付方式。</p>
          <div v-else class="options">
            <div v-for="row in enabled" :key="row.termCode || 'draft-' + row.days" :class="{ active: modes[preferred] === row && canPrefer(row) }">
              <i /><div><strong>{{ title(row) }}</strong><small>{{ paymentPreview(row) }}</small></div>
            </div>
          </div>
          <p>按本窗口设置即时预览，保存后生效。非现金方式需对应合同生效后才能生成新合同。货到付款和信用账期均从北京时间下单日按自然日起算。</p>
        </section>
        <details v-if="pricing" class="additional">
          <summary>补充设置</summary>
          <div class="reference">
            <article>
              <label><input v-model="pricing.cashDiscountEnabled" type="checkbox" />启用基础现金折扣</label>
              <small>10 折为原价。启用后与俱乐部等级优惠择优，不叠加。保存不改变已下单金额。</small>
            </article>
            <article>
              <label>单俱乐部账期额度<input v-model="pricing.accountLimit" inputmode="decimal" aria-label="单俱乐部账期额度" />元</label>
              <small>作为新增授信的默认额度，不自动授信，已有授信保持不变。</small>
            </article>
          </div>
          <p v-if="preview.values" aria-live="polite">
            当前设置 · 基础现金折扣{{ preview.values.cashDiscountEnabled ? preview.values.cashDiscount + '折' : '未启用' }}
            · 新增授信默认额度 {{ formatOrderAmount(preview.values.accountLimit) }}
            · {{ preview.values.remindDays ? '到期前' + preview.values.remindDays + '天' : '到期当天' }}提醒
          </p>
        </details>
      </fieldset>
      <fieldset v-if="saved && risk && tab === 'risk'" class="policy" :disabled="locked">
        <header class="intro"><div><h3>内部风控</h3><p>用于内部风险关注与人工处置，不延长合同期限。</p></div><span class="chip chip-brand">不进入小程序账期选项</span></header>
        <label class="basis">{{ risk.stageOneDays }} / {{ risk.stageTwoDays }} 天的计算口径
          <select v-model="risk.basis" @change="risk.basisConfirmed = false">
            <option v-for="(label, code) in labels.riskBasis" :key="code" :value="code">{{ label }} · {{ code === 'OVERDUE' ? '从合同到期后计算' : '从订单创建日计算' }}</option>
          </select>
        </label>
        <label><input v-model="risk.basisConfirmed" type="checkbox" />该计算口径已由业务确认</label>
        <div class="cards risk">
          <article v-for="(key, index) in (['stageOneDays', 'stageTwoDays'] as const)" :key="key" class="enabled">
            <h4>{{ statusText(labels.creditDueStatus, index ? 'CONTROL' : 'FOLLOW_UP') }}</h4>
            <div class="days"><input v-model.number="risk[key]" type="number" :aria-label="index ? '二级风险阈值' : '一级风险阈值'" :min="index + 1" :max="index + 88" /><small>天</small></div>
            <p>{{ index ? '达到阈值后升级内部关注等级，保留人工跟进和审核。' : '达到阈值后进入内部风险关注，交由人员核查与跟进。' }}</p>
          </article>
          <article class="legal"><h4>逾期90天 · 人工法务评估</h4><div class="days">90<small>天</small></div><p>仅提示人工评估。固定按实际逾期天数计算，不自动执行法律或资金操作。</p></article>
        </div>
        <div class="risk-flow" aria-label="内部风控预览" aria-live="polite">
          <template v-for="(label, index) in riskFlow" :key="index">
            <b v-if="index" aria-hidden="true">→</b><span>{{ label }}</span>
          </template>
          <span v-if="!riskFlow.length" class="danger">一级和二级阈值须为 1 至 89 天的整数，二级须大于一级。</span>
          <span class="legal-step">逾期90天 · 人工法务评估</span>
        </div>
      </fieldset>
      <p v-if="saved" class="status">当前生效配置 · 版本 {{ saved.version }}{{ tab === 'risk' && !risk?.basisConfirmed ? ' · 计算口径待业务确认' : '' }}</p>
    </template>
    <template #footer>
      <span class="hint" :class="{ payment: tab === 'rules' }">{{ tab === 'risk' ? '风险配置不延长账期' : tab === 'rules' ? '保存后生效 · 历史订单不追改' : contracts?.hint }}</span>
      <button class="btn" :disabled="locked" @click="close">{{ tab === 'contracts' ? '关闭' : '取消' }}</button>
      <template v-if="tab === 'contracts' && can('orders.contractTemplates')">
        <button class="btn btn-soft" :disabled="!contracts?.canConfirm" @click="contracts?.confirmTemplate()">{{ contracts?.saving === 'confirm' ? '正在确认…' : '确认（保存待生效）' }}</button>
        <button class="btn btn-primary" :disabled="!contracts?.canPublish" @click="contracts?.publishTemplate()">{{ contracts?.saving === 'publish' ? '正在生效…' : '生效' }}</button>
      </template>
      <button v-else-if="tab !== 'contracts' && can('orders.accountRules')" class="btn btn-primary" :disabled="!saved || locked || (tab === 'rules' && (!!pending || !!preview.error))" @click="save">{{ busy ? '正在保存…' : tab === 'rules' ? '保存支付与账期' : '保存内部风控' }}</button>
    </template>
  </EditorDialog>
  <EditorDialog v-if="confirmDiscard" title="放弃未保存的修改？" size="sm" @close="confirmDiscard = false">
    <p>以下修改尚未保存，关闭后将丢失。</p>
    <ul class="changes"><li v-for="item in changes" :key="item">{{ item }}</li></ul>
    <template #footer>
      <button type="button" class="btn" @click="confirmDiscard = false">继续编辑</button>
      <button type="button" class="btn btn-primary" @click="emit('close')">放弃并关闭</button>
    </template>
  </EditorDialog>
</template>

<style scoped>
.policy-tabs { display: flex; gap: 8px; padding: 5px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface-2); margin-bottom: 22px; width: max-content; max-width: 100%; }
.policy-tab { flex: 1; min-width: 130px; background: transparent; color: var(--text-2); border-color: transparent; }
.policy-tab.is-active { color: #fff; background: var(--brand); box-shadow: 0 4px 14px color-mix(in srgb, var(--brand) 24%, transparent); }
.policy { min-width: 0; border: 0; padding: 0; margin: 0; color: var(--text); font-size: 13px; }
h3, h4, p { margin: 0; }
h3 { font-size: 17px; }
h4 { font-size: 15px; line-height: 1.6; overflow-wrap: anywhere; }
p, small, .status, .hint, .contract-state { color: var(--text-3); line-height: 1.85; font-size: 12px; }
header, .toolbar, .reference, .options, .options > div, label { display: flex; align-items: center; gap: 8px; }
header, .toolbar { justify-content: space-between; }
.policy .toolbar { padding: 0; border: 0; background: transparent; }
.policy .preview > p { margin-top: 10px; }
header > :last-child { flex-shrink: 0; }
.intro, .draft, .preview, article { padding: 18px; border: 1px solid var(--line); border-radius: 13px; background: var(--surface-2); }
.mall-rules { display: grid; gap: 14px; margin: 0 0 20px; padding: 19px; border: 1px solid var(--brand-soft); border-radius: 12px; background: var(--brand-soft); }
.mall-rules h4 { display: flex; align-items: center; gap: 8px; line-height: 1.7; color: var(--brand-ink); }
.mall-rules h4::before { content: ''; width: 4px; height: 15px; border-radius: 4px; background: var(--brand); }
.mall-rule-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; }
.mall-rule-grid .form-item { align-content: start; }
.mall-rule-grid input { font-size: 14px; max-width: 220px; }
.mall-rule-grid small { margin-top: 9px; }
.mall-rule-grid small span { display: block; color: var(--brand-ink); }
.intro { align-items: flex-start; gap: 22px; padding: 18px 20px; margin-bottom: 18px; }
.intro h3 { line-height: 1.5; margin-bottom: 8px; }
.intro p { line-height: 1.9; }
.policy-tag { white-space: nowrap; border: 1px solid var(--line-strong); padding: 5px 9px; border-radius: 99px; color: var(--brand-ink); font-size: 11px; background: var(--brand-soft); }
.toolbar, .preview, .basis, .status { margin: 16px 0; }
.cards, .pair { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); gap: 13px; margin: 18px 0; }
.risk { grid-template-columns: repeat(3,minmax(0,1fr)); }
article { display: grid; gap: 13px; min-width: 0; align-content: start; background: var(--surface); }
article.enabled { background: var(--surface-2); border-color: var(--line-strong); }
article p { font-size: 11px; min-height: 42px; }
.days { display: flex; align-items: baseline; gap: 7px; min-height: 40px; color: var(--brand-ink); font-size: 29px; font-weight: 750; }
.days input { width: 78px; height: 42px; padding: 7px; font-size: 22px; color: inherit; }
.contract-state { border-top: 1px solid var(--line); padding-top: 12px; display: grid; gap: 8px; justify-items: start; min-height: 58px; overflow-wrap: anywhere; }
.contract-state .pending { color: var(--orange, #b76200); }
.days input, .draft input, .draft select, .basis select { color: var(--text-1); border: 1px solid var(--line-strong); background: var(--surface); border-radius: 8px; min-width: 0; }
.draft input, .draft select, .basis select { height: 36px; padding: 0 10px; width: 100%; }
.draft { display: grid; gap: 13px; margin: 14px 0; padding: 18px 20px; border-color: var(--line-strong); border-radius: 12px; }
.draft label { display: grid; gap: 6px; min-width: 0; }
.draft-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 9px; }
.removing { border-color: color-mix(in srgb,var(--danger) 35%,transparent); background: var(--danger-soft); }
.removing h4 { color: var(--danger); }
.removing select { max-width: 500px; }
.pair { grid-template-columns: minmax(0,1fr) minmax(140px,.5fr); gap: 16px; margin: 0; }
.basis, .draft label { display: grid; max-width: 510px; }
input[type="checkbox"], input[type="radio"] { width: 15px; height: 15px; margin: 0; accent-color: var(--brand); }
.cards:not(.risk) article header small { border-radius: 4px; padding: 3px 6px; font-size: 10px; background: var(--brand-soft); }
.cards:not(.risk) article { grid-template-rows: auto 44px minmax(42px,auto) auto auto 1fr; }
.cards:not(.risk) .contract-state { align-content: start; }
.cards:not(.risk) .days input { font-weight: 700; color: var(--brand-ink); border-radius: 2px; }
.additional summary { cursor: pointer; font-size: 11px; color: var(--text-2); }
.options, .reference { flex-wrap: wrap; gap: 10px; margin-top: 10px; }
.reference { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 270px), 1fr)); align-items: stretch; gap: 12px; }
.reference article { display: flex; flex-direction: column; justify-content: center; gap: 10px; }
.reference label { flex-wrap: wrap; }
.reference input:not([type=checkbox]) { flex: 1; min-width: 75px; width: 110px; max-width: 178px; padding: 7px 8px; color: inherit; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); }
.options > div { padding: 10px 12px; border-radius: 10px; min-width: 145px; min-height: 60px; border: 1px solid var(--line); background: var(--surface); overflow-wrap: anywhere; }
.options i { width: 12px; height: 12px; flex: none; border: 1px solid var(--line-strong); border-radius: 50%; }
.options .active { background: var(--brand-soft); border-color: var(--brand); }
.active i { border: 4px solid var(--brand); }
.options small { display: block; margin-top: 5px; font-size: 10px; }
.legal { border-color: var(--danger); }
.risk-flow { display: flex; flex-wrap: wrap; align-items: center; gap: 9px; padding: 15px 18px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); color: var(--text-2); font-size: 12px; }
.risk-flow span { padding: 7px 10px; background: var(--surface-2); border-radius: 7px; }
.risk-flow .legal-step { color: var(--danger); }
.hint { margin-right: auto; }
.status { font-size: 11px; margin: 16px 0; }
.hint.payment { font-size: 12px; }
.changes { padding-left: 20px; font-size: 13px; line-height: 1.9; overflow-wrap: anywhere; }
button:disabled { cursor: not-allowed; opacity: .6; }
.danger, [role="alert"] { color: var(--danger); }
[role="status"] { color: var(--success); }
@media (max-width:1000px) { .cards { grid-template-columns: repeat(2,minmax(0,1fr)); } .legal { grid-column: 1/-1; } }
@media (max-width:650px) { .cards, .pair, .mall-rule-grid { grid-template-columns: 1fr; } .policy-tab { min-width: 0; padding-inline: 3px; font-size: 11px; white-space: normal; } .policy-tabs { width: 100%; gap: 2px; } .intro, .toolbar { flex-wrap: wrap; } .hint:not(.payment) { display: none; } .hint.payment { font-size: 11px; line-height: 1.4; min-width: 0; } }
</style>
