import { dictLabels, loadDicts, type DictMap } from './dicts.ts'

/** 订单列表、详情、规则和打印共用一次请求，业务含义不同的同名项独立展示。 */
const orderDictCodes = {
  orderStatus: 'trade_order_status',
  payMode: 'trade_order_pay_mode',
  paymentStatus: 'trade_order_payment_status',
  itemStatus: 'trade_order_item_status',
  orderType: 'trade_order_type',
  itemKind: 'trade_order_item_kind',
  nodeStatus: 'trade_order_node_status',
  signStatus: 'trade_order_sign_status',
  deliveryMethod: 'trade_order_delivery_method',
  legType: 'trade_order_leg_type',
  shipmentStatus: 'trade_order_shipment_status',
  financialStatus: 'trade_order_financial_status',
  contractStatus: 'trade_order_contract_status',
  refundStatus: 'trade_order_refund_status',
  afterSaleStatus: 'trade_order_after_sale_status',
  afterSaleType: 'trade_order_after_sale_type',
  afterSaleStage: 'trade_order_after_sale_stage',
  afterSaleResult: 'trade_order_after_sale_result',
  discountSource: 'trade_order_discount_source',
  cashRuleStatus: 'trade_cash_rule_status',
  cashRegionMode: 'trade_cash_region_mode',
  priceAction: 'trade_order_price_action',
  invoiceStatus: 'finance_invoice_status',
  invoiceType: 'finance_invoice_type',
  invoiceBusiness: 'finance_invoice_business_type',
  documentType: 'finance_invoice_document_type',
} as const

export type OrderLabels = Record<keyof typeof orderDictCodes, Record<string, string>>

export function orderLabels(dicts: DictMap): OrderLabels {
  return Object.fromEntries(
    Object.entries(orderDictCodes).map(([name, code]) => [name, dictLabels(dicts, code)]),
  ) as OrderLabels
}

export async function loadOrderLabels() {
  return orderLabels(await loadDicts(Object.values(orderDictCodes)))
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
