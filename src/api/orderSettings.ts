import { statusText, type OrderLabels } from './orderDisplay.ts'
import type { OrderFileReference } from './orders.ts'
import { query, read, request } from './http.ts'

const adminPath = '/api/admin/v1'
const cashRulesPath = `${adminPath}/trade/order-cash-discount-rules`
const accountRulesPath = `${adminPath}/credit/account-rules`
const templatesPath = `${adminPath}/contract/templates`

/** 后台维护的定期现金折扣及销售折扣授权范围。 */
export interface CashRuleDraft {
  /** 稳定的规则编码，由管理者维护。 */
  ruleCode: string
  /** 展示给管理者和适用订单的规则名称。 */
  ruleName: string
  /** 适用省级区划码，空数组表示全国。 */
  provinceCodes: string[]
  /** 适用城市编码，空数组时所选省份全覆盖。 */
  cityCodes: string[]
  /** 按商品原价合计判断的最低消费门槛，单位为元。 */
  minOrderAmount: number
  /** 自动折扣倍率的基点，10000 为不折扣。 */
  discountRateBps: number
  /** 销售可选择的最低折扣基点，未授权时为空。 */
  salesMinRateBps: number | null
  /** 销售可选择的最高折扣基点，未授权时为空。 */
  salesMaxRateBps: number | null
  /** 开始时间，RFC 3339 UTC。 */
  validFrom: string
  /** 结束时间，RFC 3339 UTC。 */
  validTo: string | null
}

/** 服务端存储的一条现金折扣规则。 */
export interface CashRule extends CashRuleDraft {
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
  /** 已启用且在规定有效期内的规则数。 */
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
  return existing
    ? writeJson(cashRuleUrl(existing.id), 'PUT', { ...draft, version: existing.version }, key)
    : writeJson(cashRulesPath, 'POST', draft, key)
}

export function setCashRuleEnabled(rule: CashRule, enabled: boolean, key: string) {
  return writeJson(`${cashRuleUrl(rule.id)}/status`, 'PATCH', { version: rule.version, enabled }, key)
}

export function deleteCashRule(rule: CashRule, key: string) {
  return writeJson(`${cashRuleUrl(rule.id)}?${query({ version: rule.version })}`, 'DELETE', undefined, key)
}

/** 单档账期预警，R 为北京时间自然日剩余天数。 */
export interface CreditWarningTier {
  /** 预警等级名称。 */
  name: string
  /** 下界，非零时左开，零时包含零。 */
  min: number
  /** 包含在本档的上界。 */
  max: number
  /** 预警颜色，6 位十六进制 RGB。 */
  color: string
}

/** 账期规则中的一类商品。 */
export interface AccountRule {
  /** A 对应台呢和鹰眼，B 对应快消品。 */
  code: 'A' | 'B'
  /** 后端绑定的账期档位。恢复默认配置的草稿没有档位编码，保存时不回传。 */
  readonly termCode?: string
  /** 账期自然天数。 */
  days: number
  /** 覆盖整个账期的三档预警配置。 */
  tiers: CreditWarningTier[]
}

/** 全局账期设置与按品类的预警规则。 */
export interface AccountRules {
  /** 配置版本，首次创建由服务端指定。 */
  version: number
  /** 账期预警配置中的现金参考折数，例如 8 表示 8 折。 */
  cashDiscount: number
  /** 全局账期额度，单位为元。 */
  accountLimit: number
  /** 到期前提醒的自然天数。 */
  remindDays: number
  /** 各品类账期规则与预警配置。 */
  rules: AccountRule[]
}

/** 与账期配置写入接口和预警档位名称列的容量保持一致。 */
export const accountLimits = { minDays: 3, maxDays: 365, nameLength: 40 } as const

/** 按服务端接收的档位顺序校验，不通过重新排序掩盖提交顺序错误。 */
export function validateAccountRule({ code, tiers, days }: AccountRule) {
  const { minDays, maxDays, nameLength } = accountLimits
  if (!Number.isInteger(days) || days < minDays || days > maxDays) {
    throw new Error(`规则 ${code} 的账期须为 ${minDays} 至 ${maxDays} 个自然日。`)
  }
  if (tiers.some(tier => !tier.name.trim() || tier.name.length > nameLength)) {
    throw new Error(`规则 ${code} 的预警档位名称必填，最多 ${nameLength} 个字符。`)
  }
  if (tiers.length !== 3 || tiers[0]?.max !== days || tiers.at(-1)?.min !== 0
      || tiers.some((tier, index) => !Number.isInteger(tier.min) || !Number.isInteger(tier.max)
        || tier.min >= tier.max || (index > 0 && tiers[index - 1]?.min !== tier.max)
        || !/^#[0-9a-f]{6}$/i.test(tier.color))
      || new Set(tiers.map(tier => tier.color.toUpperCase())).size !== 3) {
    throw new Error(`规则 ${code} 的三档必须从高到低连续覆盖 0 到 ${days} 天，颜色各不相同。`)
  }
}

export function getAccountRules() {
  return read<AccountRules>(accountRulesPath)
}

export async function saveAccountRules(payload: AccountRules) {
  const rules = payload.rules.map(({ code, days, tiers }) => ({ code, days, tiers }))
  return (await writeJson(accountRulesPath, 'PUT', { ...payload, rules })).json() as Promise<AccountRules>
}

/** 同天数可以属于不同档位。现行天数若与成交快照不符，保留原到期日，不套用新分档。 */
export function accountRuleForOrder(
  rules: AccountRule[] | undefined, termCode?: string | null, creditDays?: number | null,
) {
  if (!termCode || !creditDays) return undefined
  return rules?.find(rule => rule.termCode === termCode && rule.days === creditDays)
}

/** 已保存的合同模板某一版本。 */
export interface ContractTemplateVersion {
  /** 合同版本主键，以字符串传递。 */
  versionId: string
  /** 同一模板的递增版本号。 */
  versionNo: number
  /** 已确认待生效、正在生效或已退役。 */
  status: 'DRAFT' | 'ACTIVE' | 'RETIRED'
  /** 当时确认的纯文本合同正文。 */
  content: string
  /** 已随模板保存的电子章对象键，无章时为空。 */
  sealFileKey: string | null
  /** 生效时点，未生效时为空。 */
  activatedAt: string | null
}

/** 合同模块编辑器使用的一套模板。 */
export interface ContractTemplate {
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
  /** 签约时点，未签约为空。 */
  signedAt: string | null
}

export function getContractTemplates() {
  return read<ContractTemplate[]>(templatesPath)
}

export async function confirmContractTemplate(template: ContractTemplate, content: string) {
  const path = `${templatesPath}/${encodeURIComponent(template.templateCode)}/versions`
  return (await writeJson(path, 'POST', { version: template.version, content })).json() as Promise<ContractTemplate>
}

export async function publishContractTemplate(template: ContractTemplate, candidate: ContractTemplateVersion) {
  const path = `${templatesPath}/${encodeURIComponent(template.templateCode)}/versions/${encodeURIComponent(candidate.versionId)}/publication`
  return (await writeJson(path, 'POST', { version: template.version })).json() as Promise<ContractTemplate>
}

export function getOrderContract(orderNo: string) {
  return read<OrderContract>(`${adminPath}/trade/orders/${encodeURIComponent(orderNo)}/contract`)
}

/** 按原型规定的左开右闭区间选择预警档，区间下界为 0 时包含当天。 */
export function warningTier(rule: AccountRule, remaining: number, dueStatus: OrderLabels['creditDueStatus']) {
  if (remaining < 0) return { name: statusText(dueStatus, 'OVERDUE'), color: '#e2556d' }
  const days = Math.min(rule.days, remaining)
  return rule.tiers.find(tier => (tier.min === 0 ? days >= 0 : days > tier.min) && days <= tier.max)
}

/** 按北京时间自然日计算到期差，避免部署主机或浏览器时区影响。 */
export function daysUntilDue(date: string, now: Date = new Date()) {
  const deadline = Date.parse(`${date}T00:00:00+08:00`)
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(now)
  return (deadline - Date.parse(`${today}T00:00:00+08:00`)) / 86_400_000
}
