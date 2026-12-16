import { loadDicts, type DictMap } from './dicts.ts'

/** 订单、支付方式、支付状态、明细使用四份独立字典，同名编码不跨域取值。 */
const orderDictCodes = [
  'trade_order_status', 'trade_order_pay_mode', 'trade_order_payment_status', 'trade_order_item_status',
] as const

/** 从服务端给出的有效选项构建按编码查找的展示文案，保留选项顺序。 */
export function orderLabels(dicts: DictMap) {
  const labels = (code: typeof orderDictCodes[number]) =>
    Object.fromEntries((dicts[code] ?? []).map(option => [option.code, option.label]))
  return {
    orderStatus: labels('trade_order_status'),
    payMode: labels('trade_order_pay_mode'),
    paymentStatus: labels('trade_order_payment_status'),
    itemStatus: labels('trade_order_item_status'),
  }
}

export type OrderLabels = ReturnType<typeof orderLabels>

/** 每次进入订单页批量获取一次，筛选、列表、弹窗和打印复用本次数据。 */
export async function loadOrderLabels() {
  return orderLabels(await loadDicts(orderDictCodes))
}

export const invoiceLabels: Readonly<Record<string, string>> = {
  NOT_APPLIED: '未申请', PENDING: '开票中', ISSUED: '已开票', BLOCKED: '暂缓开票',
}
export const afterSaleLabels: Readonly<Record<string, string>> = {
  PENDING_REVIEW: '待审核', PROCESSING: '处理中', REJECTED: '已驳回', RETURNED: '已退货', EXCHANGED: '已换货',
}

const tones: Readonly<Record<string, string>> = {
  CASH: 'cyan', CREDIT: 'brand', UNPAID: 'warn', PENDING_OUTBOUND: 'warn',
  PARTIAL_OUTBOUND: 'info', PENDING_SIGN: 'info', PENDING: 'warn', BLOCKED: 'warn', PROCESSING: 'info',
  PENDING_REVIEW: 'warn', PAID: 'success', SIGNED: 'success', COMPLETED: 'success', ISSUED: 'success',
  PENDING_AFTER_SALE: 'warn', AFTER_SALE_COMPLETED: 'success',
  RETURNED: 'success', EXCHANGED: 'success', CANCELED: 'muted', REJECTED: 'danger',
}
const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })
const decimal = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 3 })

export function chipTone(status?: string | null) {
  return `chip-${status ? tones[status] ?? 'muted' : 'muted'}`
}

export function statusText(labels: Readonly<Record<string, string>>, status?: string | null) {
  return status && Object.hasOwn(labels, status) ? labels[status] || '—' : '—'
}

export function formatOrderAmount(amount?: number | null) {
  return typeof amount === 'number' && Number.isFinite(amount) ? currency.format(amount) : '—'
}

export function formatOrderDiscount(rate?: number | null) {
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0) return '—'
  return rate < 10_000 ? `${decimal.format(rate / 1000)} 折` : '无折扣'
}

export function safeFileUrl(value?: string | null) {
  if (!value) return ''
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? value : ''
  } catch {
    return ''
  }
}
