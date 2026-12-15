/** 列表和详情共用的订单状态文案。 */
export const orderStatusLabels: Readonly<Record<string, string>> = {
  PENDING_PAYMENT: '待支付',
  PENDING_AUTHORIZATION: '待签约',
  PENDING_OUTBOUND: '待出库',
  PARTIAL_OUTBOUND: '部分出库',
  PENDING_SIGN: '待签收',
  SIGNED: '已签收',
  COMPLETED: '已完成',
  CANCELED: '已取消',
  CLOSED: '已关闭',
}

export const settlementLabels: Readonly<Record<string, string>> = { CASH: '现金支付', CREDIT: '账期支付' }
export const paymentLabels: Readonly<Record<string, string>> = { UNPAID: '待支付', PAID: '已支付', CANCELED: '已取消' }
export const invoiceLabels: Readonly<Record<string, string>> = {
  NOT_APPLIED: '未申请', PENDING: '开票中', ISSUED: '已开票', BLOCKED: '暂缓开票',
}
export const afterSaleLabels: Readonly<Record<string, string>> = {
  PENDING_REVIEW: '待审核', PROCESSING: '处理中', REJECTED: '已驳回', RETURNED: '已退货', EXCHANGED: '已换货',
}

const tones: Readonly<Record<string, string>> = {
  CASH: 'cyan', CREDIT: 'brand', PENDING_PAYMENT: 'warn', PENDING_AUTHORIZATION: 'warn', UNPAID: 'warn', PENDING_OUTBOUND: 'warn',
  PARTIAL_OUTBOUND: 'info', PENDING_SIGN: 'info', PENDING: 'warn', BLOCKED: 'warn', PROCESSING: 'info',
  PENDING_REVIEW: 'warn', PAID: 'success', SIGNED: 'success', COMPLETED: 'success', ISSUED: 'success',
  RETURNED: 'success', EXCHANGED: 'success', CANCELED: 'muted', CLOSED: 'muted', REJECTED: 'danger',
}
const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })
const decimal = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 3 })

export function chipTone(status?: string | null) {
  return `chip-${status ? tones[status] ?? 'muted' : 'muted'}`
}

export function statusText(labels: Readonly<Record<string, string>>, status?: string | null) {
  return status ? labels[status] ?? '—' : '—'
}

export function formatOrderAmount(amount?: number | null) {
  return typeof amount === 'number' && Number.isFinite(amount) ? currency.format(amount) : '—'
}

export function formatOrderDiscount(rate?: number | null) {
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0) return '—'
  return rate < 10_000 ? `${decimal.format(rate / 1000)} 折` : '无折扣'
}
