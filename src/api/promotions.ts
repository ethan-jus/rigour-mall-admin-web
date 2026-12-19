import { query, read, request } from './http.ts'
import type { CatalogTimestamp } from './catalogTime.ts'
import type { Listing, SaleUnitMode } from './listings.ts'
import type { Page } from './system.ts'

/** `DRAFT` 待生效，`ACTIVE` 已生效，`DISABLED` 已关闭。 */
export type PromotionStatus = 'DRAFT' | 'ACTIVE' | 'DISABLED'

/** `PRODUCT_GIFT` 商品买赠，`DEFAULT_GIFT` 渠道默认满额赠。 */
export type PromotionType = 'PRODUCT_GIFT' | 'DEFAULT_GIFT'

/** 当前账号和规则状态可执行的操作，包括编辑、删除、生效、不生效、开启或关闭默认满额赠。 */
export type PromotionAction = 'EDIT' | 'DELETE' | 'ACTIVATE' | 'DEACTIVATE' | 'ENABLE_DEFAULT' | 'DISABLE_DEFAULT'

/** 买赠规则的一个 SKU 条件或赠品配置。 */
export interface PromotionItemDraft {
  /** 购买门槛或赠品选择的 SKU 编码。 */
  skuCode: string
  /** 门槛购买量或赠品数量，以同一配置的 `unitMode` 计。 */
  quantity: number
  /** 门槛和赠品分别支持按个或按整箱设置。 */
  unitMode: SaleUnitMode
}

/** 服务端补充名称与箱规的门槛商品或赠品资料。 */
export interface PromotionItem extends PromotionItemDraft {
  /** SKU 所属的商品主档显示名称。 */
  productName: string
  /** SKU 的基础计量单位，例如「个」。 */
  baseUnit: string
  /** 当时按一个售卖单位换算的基础单位数量。按个为 1，整箱为箱规。 */
  packQty: number
}

/** 商品买赠规则的新增或编辑内容。 */
export interface PromotionDraft {
  /** 运营可自定义的规则名称。省略时使用服务端生成的默认名称。 */
  name?: string
  /** 达到促销资格前需购买的商品及数量。 */
  condition: PromotionItemDraft
  /** 订单金额门槛，单位为人民币元。商品买赠填 0 表示无金额门槛。 */
  minOrderAmount: number
  /** 命中规则可获得的赠品及数量。 */
  gift: PromotionItemDraft
}

/** 保存或关闭渠道默认满额赠。 */
export interface DefaultPromotionDraft {
  /** 开启后先进入待生效。关闭后不再参与满额赠。 */
  enabled: boolean
  /** 订单金额门槛，单位为人民币元。开启时应为正数。 */
  minOrderAmount?: number
  /** 默认满额赠返还的赠品，关闭时可省略。 */
  gift?: PromotionItemDraft
  /** 当前读取到的规则版本。从未配置时传 0。 */
  version: number
}

/** 后台读取得到的一个商品买赠或默认满额赠规则。 */
export interface PromotionRule {
  /** 规则的显示名称。 */
  name: string
  /** 跨页面和操作使用的促销规则业务编号。 */
  ruleNo: string
  /** 商品买赠的购买门槛。默认满额赠没有指定购买 SKU。 */
  condition: PromotionItem | null
  /** 订单金额门槛，单位为人民币元。 */
  minOrderAmount: number
  /** 命中规则可获得的赠品。尚无赠品配置时为 `null`。 */
  gift: PromotionItem | null
  /** 规则当前的生效状态。 */
  status: PromotionStatus
  /** 服务端根据规则状态和员工权限确定的操作集合。 */
  allowedActions: PromotionAction[]
  /** 默认满额赠的开启状态。商品买赠始终以自身状态决定是否生效。 */
  enabled: boolean
  /** 区分商品买赠和默认满额赠。 */
  ruleType: PromotionType
  /** 编辑、切换状态和删除时提交的乐观锁版本。 */
  version: number
  /** 最近一次生效的 RFC 3339 时间。尚未生效时为 `null`。 */
  activatedAt: CatalogTimestamp | null
}

/** 商品买赠分页和当前渠道唯一的默认满额赠配置。 */
export interface PromotionPage extends Page<PromotionRule> {
  /** 当前已有的默认满额赠。未建立时为 `null`。 */
  defaultPromotion: PromotionRule | null
  /** 当前渠道已生效的商品买赠数量。 */
  activeCount: number
}

/** 普通买赠列表的可选查询条件。 */
export interface PromotionFilters {
  /** 规则名称或编号关键词，空字符串表示全部。 */
  keyword: string
  /** 指定生效状态，空字符串表示所有状态。 */
  status: PromotionStatus | ''
}

/** 买赠候选使用完整发布链校验后的规格，整箱优先取在售货架箱规。 */
export type PromotionOption = Pick<Listing, 'productCode' | 'productName' | 'skuCode' | 'spec' | 'baseUnit'> & {
  /** 按箱赠送或设置购买门槛时一箱所含基础件数。 */
  defaultPackQty: number
}

/** 仅展示完整可选清单，翻页时目录发生变化则提示重新加载。 */
export async function getPromotionProducts(): Promise<PromotionOption[]> {
  const skus = new Map<string, PromotionOption>()
  let total: number | undefined
  for (let page = 1; ; page++) {
    const params = query({ scene: 'PROMOTION', page, size: 100 })
    const result = await read<Page<PromotionOption>>(`/api/admin/v1/catalog/products/options?${params}`)
    total ??= result.total
    const start = skus.size
    for (const row of result.items) skus.set(row.skuCode, row)
    if (result.total !== total || result.page !== page || skus.size !== start + result.items.length ||
      skus.size > total || (!result.items.length && skus.size !== total)) {
      throw new Error('可选规格已变化，请重新加载。')
    }
    if (skus.size === total) return [...skus.values()]
  }
}

const promotions = '/api/admin/v1/promotions'
const rules = `${promotions}/rules`
const rulePath = (ruleNo: string) => `${rules}/${encodeURIComponent(ruleNo)}`

export const getPromotionPage = (page: number, size: number, filters: PromotionFilters) =>
  read<PromotionPage>(`${rules}?${query({ page, size, ...filters })}`)

export const getPromotionRule = (ruleNo: string) => read<PromotionRule>(rulePath(ruleNo))

function writeRule(path: string, method: 'POST' | 'PUT' | 'PATCH', body: unknown, key: string) {
  return request(path, {
    method,
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(body),
  })
}

export const createPromotionRule = (draft: PromotionDraft, key: string) =>
  writeRule(rules, 'POST', draft, key)

export const updatePromotionRule = (rule: PromotionRule, draft: PromotionDraft, key: string) =>
  writeRule(rulePath(rule.ruleNo), 'PUT', { ...draft, version: rule.version }, key)

export const deletePromotionRule = (rule: PromotionRule, key: string) =>
  request(`${rulePath(rule.ruleNo)}?${query({ version: rule.version })}`, {
    method: 'DELETE',
    headers: { 'Idempotency-Key': key },
  })

export const changePromotionStatus = (rule: PromotionRule, active: boolean, key: string) =>
  writeRule(`${rulePath(rule.ruleNo)}/status`, 'PATCH', { active, version: rule.version }, key)

export const updateDefaultPromotion = (draft: DefaultPromotionDraft, key: string) =>
  writeRule(`${promotions}/default`, 'PUT', draft, key)
