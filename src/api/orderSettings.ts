import type { OrderFileReference } from './orders.ts'
import { query, read, request } from './http.ts'

const adminPath = '/api/admin/v1'
const cashRulesPath = `${adminPath}/trade/order-cash-discount-rules`
const accountRulesPath = `${adminPath}/credit/account-rules`
const templatesPath = `${adminPath}/contract/templates`

/** 后台维护的定期现金销售折扣授权。 */
export interface CashRuleDraft {
  /** 新增时省略，编辑时保持原编码。 */
  ruleCode?: string
  /** 展示给管理者和适用订单的规则名称。 */
  ruleName: string
  /** 适用省级区划码，空数组表示全国。 */
  provinceCodes: string[]
  /** 适用城市编码，空数组时所选省份全覆盖。 */
  cityCodes: string[]
  /** 按商品原价合计判断的最低消费门槛，单位为元。 */
  minOrderAmount: number
  /** 销售可选折扣范围，单位为基点，1 折为 1000。 */
  salesMinRateBps: number
  salesMaxRateBps: number
  /** 开始时间，RFC 3339 UTC。 */
  validFrom: string
  /** 结束时间，RFC 3339 UTC。 */
  validTo: string | null
}

/** 服务端存储的一条现金折扣规则。 */
export interface CashRule extends Omit<CashRuleDraft, 'salesMinRateBps' | 'salesMaxRateBps'> {
  /** 旧记录可能尚无销售授权，编辑时必须补齐。 */
  salesMinRateBps: number | null
  salesMaxRateBps: number | null
  /** 服务器分配的业务编号，历史规则沿用原号。 */
  ruleCode: string
  /** 规则主键，以字符串传递。 */
  id: string
  /** 人工启用状态，命中时还需核对实际有效时间。 */
  enabled: boolean
  /** 现金规则版本，变更时传回。 */
  version: number
}

/** 按页面读取的现金折扣规则。 */
export interface CashRulePage {
  /** 当前页的规则。 */
  items: CashRule[]
  /** 符合当前筛选的规则总数。 */
  total: number
  /** 当前筛选下开关已启用的规则总数，实际销售改价还须校验有效期。 */
  activeCount?: number
  /** 从 1 开始的页码。 */
  page: number
  /** 当前分页容量。 */
  size: number
}

export function getCashRules(page = 1, size = 20, name?: string, enabled?: boolean) {
  return read<CashRulePage>(`${cashRulesPath}?${query({ page, size, name, enabled })}`)
}

/** 区划主档的省或城市名称和业务编码。 */
interface CashRegion {
  /** 国家标准区划编码。 */
  code: string
  /** 供运营人员选择的区划名称。 */
  name: string
}

/** 现金规则可选的省份，附其有效市级区划。 */
export interface CashRegionProvince extends CashRegion {
  /** 所属城市列表。 */
  children: CashRegion[]
}

export function getCashRuleRegions() {
  return read<CashRegionProvince[]>(`${cashRulesPath}/regions`)
}

function cashRuleUrl(id: string) {
  return `${cashRulesPath}/${encodeURIComponent(id)}`
}

function writeJson(path: string, method: string, payload?: unknown, key?: string) {
  const headers = new Headers()
  if (payload !== undefined) headers.set('Content-Type', 'application/json')
  if (key) headers.set('Idempotency-Key', key)
  return request(path, { method, headers, body: payload === undefined ? undefined : JSON.stringify(payload) })
}

export function saveCashRule(draft: CashRuleDraft, key: string, existing?: CashRule) {
  if (existing) return writeJson(cashRuleUrl(existing.id), 'PUT', {
    ...draft, ruleCode: existing.ruleCode, version: existing.version,
  }, key)
  if (draft.ruleCode !== undefined) throw new Error('新增折扣规则由系统生成编号')
  return writeJson(cashRulesPath, 'POST', draft, key)
}

export function setCashRuleEnabled(rule: CashRule, enabled: boolean, key: string) {
  return writeJson(`${cashRuleUrl(rule.id)}/status`, 'PATCH', { version: rule.version, enabled }, key)
}

export function deleteCashRule(rule: CashRule, key: string) {
  return writeJson(`${cashRuleUrl(rule.id)}?${query({ version: rule.version })}`, 'DELETE', undefined, key)
}

/** 下单支付档位。新建时不传业务编号及模板编号。 */
export interface TermOption {
  termCode?: string
  name: string
  days: number
  enabled: boolean
  templateCode?: string | null
}
/** 订单内部风险口径。逾期和账龄均按北京时间的自然日计算。 */
export interface RiskSettings {
  basis: 'OVERDUE' | 'AGING'
  basisConfirmed: boolean
  stageOneDays: number
  stageTwoDays: number
}
/** 与支付档位共同保存、按版本生效的商城规则。 */
export interface CheckoutSettings {
  /** 基础折扣须明确启用，不能按已有折数推定。 */
  cashDiscountEnabled: boolean
  /** 新设基础折扣为 1 至 10 折，步长 0.1。历史折数未改时保留原值。 */
  cashDiscount: number
  /** 单俱乐部新授信默认额度，单位为元。 */
  accountLimit: number
  /** 到期前提醒的自然日数，0 表示到期当天。 */
  remindDays: number
}

/** 文本框保留用户输入，提交前统一校验精度与范围。 */
export interface CheckoutEditor {
  cashDiscount: string
  accountLimit: string
  remindDays: string
}

/** 旧接口可能保留未启用的历史折数，回显和变更检测均取实际基础折数。 */
export function effectiveCashDiscount(saved: CheckoutSettings) {
  return saved.cashDiscountEnabled === false ? 10 : saved.cashDiscount
}

export function checkoutDraft(saved: CheckoutSettings): CheckoutEditor {
  return {
    cashDiscount: String(effectiveCashDiscount(saved) ?? ''),
    accountLimit: String(saved.accountLimit ?? ''),
    remindDays: String(saved.remindDays ?? ''),
  }
}

export function isCashDiscountStep(value: number) {
  return value >= 1 && value <= 10 && Number.isInteger(value * 10)
}

export function checkoutValues(input: CheckoutEditor, savedDiscount?: number): CheckoutSettings {
  const cashDiscount = Number(input.cashDiscount)
  const accountLimit = Number(input.accountLimit)
  const remindDays = Number(input.remindDays)
  const decimal = /^\d+(?:\.\d{1,2})?$/
  // 只允许和本次读取的旧折数相同的历史值随其他设置原样保存，不向接口提交兼容标志。
  const unchanged = cashDiscount === savedDiscount && cashDiscount >= 0.01 && cashDiscount <= 10
  if (!decimal.test(input.cashDiscount) || (!unchanged && !isCashDiscountStep(cashDiscount))) {
    throw new Error('基础现金折扣须为 1 至 10 折，步长 0.1')
  }
  // 超过 2^46 元时 JS 无法逐分区分相邻金额，须避免已读取金额被静默舍入写回。
  if (!decimal.test(input.accountLimit) || accountLimit >= 2 ** 46) {
    throw new Error('账期额度须为非负金额，最多两位小数，且小于 70,368,744,177,664 元')
  }
  if (!/^\d+$/.test(input.remindDays) || remindDays > 30) throw new Error('到期提醒须为 0 至 30 的整数')
  return { cashDiscountEnabled: cashDiscount < 10, cashDiscount, accountLimit, remindDays }
}

export interface AccountRules extends CheckoutSettings {
  contractReadyTerms?: string[]
  version: number
  defaultTermCode: string
  modes: TermOption[]
  risk: RiskSettings
}

/** 账期类型来源于受控字典，只有信用账期可由运营增删。 */
export function baseTerm(code?: string) {
  return code === 'CASH' || code === 'COD'
}

export function validateTerms(modes: TermOption[], preferred: number) {
  if (!modes[preferred]?.enabled) throw new Error('请选择一个已启用的默认支付方式')
  const days = new Set<number>()
  for (const row of modes) {
    if (!row.name.trim() || row.name.trim().length > 30) throw new Error('请输入1至30字的账期名称')
    if (row.termCode === 'CASH') {
      if (row.days !== 0) throw new Error('现金即时支付固定0天')
      continue
    }
    if (!Number.isInteger(row.days) || row.days < 1 || row.days > 30) throw new Error('账期天数须为1至30的整数')
    if (row.termCode === 'COD') continue
    if (days.has(row.days)) throw new Error('信用账期天数不能重复')
    days.add(row.days)
  }
}

export function getAccountRules(signal?: AbortSignal) {
  return read<AccountRules>(accountRulesPath, signal)
}

export async function saveAccountRules(
  version: number, modes: TermOption[], preferred: number, editor?: CheckoutEditor, savedDiscount?: number,
) {
  validateTerms(modes, preferred)
  const body = { version, ...(editor && checkoutValues(editor, savedDiscount)), modes: modes.map(({ termCode, name, days, enabled }, index) =>
    ({ termCode, name, days, enabled, preferred: index === preferred })) }
  return (await writeJson(accountRulesPath, 'PUT', body)).json() as Promise<AccountRules>
}

export async function saveRisk(version: number, risk: RiskSettings) {
  const { stageOneDays: first, stageTwoDays: second } = risk
  if (!Number.isInteger(first) || !Number.isInteger(second) || first < 1 || first >= second || second >= 90) {
    throw new Error('须满足 1 ≤ 一级风险天数 < 二级风险天数 < 90')
  }
  return (await writeJson(accountRulesPath + '/risk', 'PUT', { version, ...risk })).json() as Promise<AccountRules>
}

/** 仅用于未结清账期。法务评估始终按实际逾期天数，不按账龄自动执行。 */
export function riskStage(risk: RiskSettings | undefined, remaining: number, age: number) {
  if (!Number.isFinite(remaining)) return null
  if (remaining <= -90) return 'LEGAL_REVIEW'
  if (risk) {
    const elapsed = risk.basis === 'AGING' ? age : -remaining
    if (elapsed >= risk.stageTwoDays) return 'CONTROL'
    if (elapsed >= risk.stageOneDays) return 'FOLLOW_UP'
  }
  return remaining < 0 ? 'OVERDUE' : 'NOT_DUE'
}

/** 已保存的合同模板某一版本。 */
export interface ContractTemplateVersion {
  /** 合同版本主键，以字符串传递。 */
  versionId: string
  /** 同一模板的递增版本号。 */
  versionNo: number
  /** 已确认待生效、正在生效或已退役。 */
  status: 'DRAFT' | 'ACTIVE' | 'RETIRED'
  /** 本版确认的乙方名称，首次使用商城默认名称。 */
  sellerName?: string | null
  /** 当时确认的纯文本合同正文。 */
  content: string
  /** 已随模板保存的电子章对象键，无章时为空。 */
  sealFileKey: string | null
  /** 本次模板查阅授权的私桶电子章地址，不写回确认请求。 */
  sealUrl?: string | null
  /** 该版本正文及电子章的确认时间（ISO 8601 UTC），历史记录未留存时为空。 */
  confirmedAt?: string | null
  /** 生效时点，未生效时为空。 */
  activatedAt: string | null
}

/** 合同模块编辑器使用的一套模板。 */
export interface ContractTemplate {
  /** 历史及退役支付档位的合同仅允许查阅。 */
  readOnly: boolean
  /** 稳定业务编码。 */
  templateCode: string
  /** 合同模板名称。 */
  title: string
  /** 模板主档的并发版本，确认正文和发布版本时均须传回。 */
  version: number
  /** 当前生效版本，可能为空。 */
  active: ContractTemplateVersion | null
  /** 已确认的待生效版本，可能为空。 */
  candidate: ContractTemplateVersion | null
  /** 正文可以引用的合同变量。 */
  variables: string[]
}

/** 真实账期订单关联的电子合同。 */
export interface OrderContract {
  /** 独立手签留档与本次签发的短时授权图片。旧接口没有留档标志时保持未知。 */
  hasSignature?: boolean
  signatureUrl?: string | null
  /** 签署记录和原始合同留存的签署人、甲乙方名称，不能用当前主档填补。 */
  signerName?: string | null
  partyAName?: string | null
  partyBName?: string | null
  /** 已按订单及模板权限核对的原版电子章，未授权则为空。 */
  sealUrl?: string | null
  /** 本次可见的本单章暂时无法签发，刷新仍须重新鉴权。 */
  sealUnavailable?: boolean
  /** 原合同中缺少已核实值的变量名。 */
  unresolvedVariables?: string[]
  /** 按本次合同查询授权生成的私有文件引用，未签署时为空。 */
  contractFile?: OrderFileReference | null
  /** 订单业务编号。 */
  orderNo: string
  /** 电子合同业务编号。 */
  contractNo: string
  /** 签订时引用的模板编码。 */
  templateCode: string
  /** 签订时冻结的模板版本。 */
  versionNo: number
  /** 合同名称。 */
  title: string
  /** 订单引用的历史模板原文，可能包含未展开变量。 */
  content: string
  /** 合同签署状态。 */
  status: string
  /** 订单锁定的账期自然天数。 */
  creditDays: number | null
  /** 到期业务日期，YYYY-MM-DD。 */
  dueDate: string | null
  /** 合同金额，单位为元。 */
  amount: number | null
  /** 本单合同生效起点，取订单创建时间。旧接口可能缺失，不能用签署时间补填。 */
  effectiveAt?: string | null
  /** 签约时点，未签约为空。 */
  signedAt: string | null
}

export function getContractTemplates(signal?: AbortSignal) {
  return read<ContractTemplate[]>(templatesPath, signal)
}

/** 不传电子章时沿用，null 明确移除，传文件只上传新章。私桶键及签名地址一律由服务端生成。 */
export async function confirmContractTemplate(template: ContractTemplate, content: string, seal?: File | null, sellerName?: string) {
  const path = `${templatesPath}/${encodeURIComponent(template.templateCode)}/versions`
  if (seal) {
    const body = new FormData()
    body.append('version', String(template.version))
    body.append('content', content)
    if (sellerName !== undefined) body.append('sellerName', sellerName)
    body.append('file', seal)
    return (await request(path + '/with-seal', { method: 'POST', body })).json() as Promise<ContractTemplate>
  }
  return (await writeJson(path, 'POST', {
    version: template.version, content, sellerName, ...(seal === null ? { removeSeal: true } : {}),
  })).json() as Promise<ContractTemplate>
}

export async function publishContractTemplate(template: ContractTemplate, candidate: ContractTemplateVersion) {
  const path = `${templatesPath}/${encodeURIComponent(template.templateCode)}/versions/${encodeURIComponent(candidate.versionId)}/publication`
  return (await writeJson(path, 'POST', { version: template.version })).json() as Promise<ContractTemplate>
}

export function getOrderContract(orderNo: string, signal?: AbortSignal) {
  return read<OrderContract>(`${adminPath}/trade/orders/${encodeURIComponent(orderNo)}/contract`, signal)
}

/** 独立合同缺档时只按原订单追溯模板编码，不根据当前账期配置推断。 */
export function getOrderContractTemplateReference(orderNo: string, signal?: AbortSignal) {
  return read<{ orderNo: string, templateCode: string }>(
    `${adminPath}/trade/orders/${encodeURIComponent(orderNo)}/contract/template-reference`, signal)
}

/** 按北京时间自然日计算到期差，避免部署主机或浏览器时区影响。 */
export function daysUntilDue(date: string, now: Date = new Date()) {
  // Date.parse 会把 2 月 30 日顺延到 3 月，异常到期日不能参与预警。
  const day = new Date(date + 'T00:00:00Z')
  if (!Number.isFinite(day.valueOf()) || day.toISOString().slice(0, 10) !== date) return NaN
  const deadline = Date.parse(`${date}T00:00:00+08:00`)
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(now)
  return (deadline - Date.parse(`${today}T00:00:00+08:00`)) / 86_400_000
}
