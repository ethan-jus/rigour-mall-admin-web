import { dictLabels, loadDicts, type DictMap } from './dicts.ts'
import { delivery, saleStatuses } from './afterSale.ts'
import { formatCatalogTime } from './catalogTime.ts'
import type { OrderAfterSale, OrderDetail } from './orders.ts'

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
  creditRuleType: 'trade_credit_rule_type',
  riskBasis: 'trade_credit_risk_basis',
  creditDueStatus: 'trade_credit_due_status',
  templateStatus: 'trade_contract_template_status',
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

export async function loadOrderLabels(signal?: AbortSignal) {
  return orderLabels(await loadDicts(Object.values(orderDictCodes), false, signal))
}

const tones: Readonly<Record<string, string>> = {
  CASH: 'cyan', CREDIT: 'brand', UNPAID: 'warn', PENDING_OUTBOUND: 'warn',
  PARTIAL_OUTBOUND: 'info', PENDING_SIGN: 'info', PENDING: 'warn', BLOCKED: 'warn', PROCESSING: 'info',
  PENDING_REVIEW: 'warn', PAID: 'success', SIGNED: 'success', COMPLETED: 'success', ISSUED: 'success',
  PENDING_AFTER_SALE: 'warn', AFTER_SALE_COMPLETED: 'success',
  RETURNED: 'success', EXCHANGED: 'success', CANCELED: 'muted', REJECTED: 'danger',
  SUCCESS: 'success', FAILED: 'danger',
}
const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })
const decimal = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 3 })

export function chipTone(status?: string | null) {
  return `chip-${status ? tones[status] ?? 'muted' : 'muted'}`
}

export function statusText(labels: Readonly<Record<string, string>> | undefined, status?: string | null) {
  return status && labels && Object.hasOwn(labels, status) ? labels[status] || '—' : '—'
}

/** 旧接口未返回有效申请时，和新接口共用未申请的字典项。 */
export function invoiceStatusCode(status?: string | null) {
  return status ?? 'NOT_APPLIED'
}

/** 按服务端顺序展示分仓结果，历史订单无仓库时使用短横线。 */
export function shippingWarehouses(names?: readonly string[] | null) {
  const values = [...new Set(names?.map(name => name?.trim()).filter(Boolean))]
  return values.length ? values : ['-']
}

export function formatOrderAmount(amount?: number | null) {
  return typeof amount === 'number' && Number.isFinite(amount) ? currency.format(amount) : '—'
}

export function formatDiscountAmount(amount?: number | null) {
  const formatted = formatOrderAmount(amount)
  return amount != null && Number.isFinite(amount) && amount > 0 ? '− ' + formatted : formatted
}

/** 退款按实际币种逐笔显示，不把未返回币种的历史退款当成人民币。 */
export function formatRefundAmount(amount: number, code: string) {
  if (!Number.isFinite(amount) || !/^[A-Z]{3}$/.test(code)) return '-'
  if (code === 'CNY') return formatOrderAmount(amount)
  return new Intl.NumberFormat('zh-CN', { style: 'currency', currency: code, currencyDisplay: 'code' }).format(amount)
}

/** 成交数量和单价必须取自同一快照，不能用当前商品箱规倒推旧单。 */
export function itemSale(item: OrderDetail['items'][number]) {
  const sale = item.sale
  // 旧赠品行没有成交箱规，只显示基础件数，不能按当前主档反推。
  if (item.itemKind === 'GIFT' && (!sale?.packQty || sale.unitPrice !== 0)) return null
  if (sale?.packQty != null && (!Number.isInteger(sale.packQty) || sale.packQty < 1 ||
      sale.packQty * sale.quantity !== item.quantity || (sale.unit === 'SINGLE' && sale.packQty !== 1))) return null
  if (!sale || !['SINGLE', 'CASE'].includes(sale.unit) || !Number.isInteger(sale.quantity) ||
      sale.quantity <= 0 || !Number.isFinite(sale.unitPrice)) return null
  return sale
}

export function itemReturn(item: OrderDetail['items'][number]) {
  return item.itemKind === 'SALE' ? movement(item, item.returnedQty, '退货') : null
}

export function itemExchange(item: OrderDetail['items'][number]) {
  return movement(item, item.exchangedQty, '换货')
}

/** 仅换算本单核实的实退或换货签收数量，不足整箱时保留基础单位。 */
function movement(item: OrderDetail['items'][number], qty: number | null | undefined, kind: '退货' | '换货') {
  if (qty == null || !Number.isSafeInteger(qty) || qty <= 0 ||
      !Number.isSafeInteger(item.quantity) || qty > item.quantity) return null
  const bought = orderQuantity(item, item.quantity)
  const actual = orderQuantity(item, qty)
  const source = item.itemKind === 'GIFT' ? '赠送' : '购买'
  const action = kind === '换货' ? '已换' : '已退'
  return { label: (qty < item.quantity ? '部分' : '全部') + kind, note: `${source} ${bought} · ${action} ${actual}` }
}

export function itemPricing(item: OrderDetail['items'][number]): {
  quantity: string; note: string; unitPrice: number | null; baseUnitPrice?: number | null
} {
  const base = `${item.quantity} ${item.saleUnitName ?? ''}`.trim()
  const sale = itemSale(item)
  if (!sale) {
    return { unitPrice: item.unitPrice, quantity: base, note: '基础数量' }
  }
  const unit = sale.unitName || (sale.unit === 'CASE' ? '箱' : item.saleUnitName)
  return {
    unitPrice: sale.unitPrice,
    ...(sale.unit === 'CASE' ? { baseUnitPrice: item.unitPrice } : {}),
    quantity: `${sale.quantity} ${unit ?? ''}`.trim(),
    note: sale.unit === 'CASE' ? '折合 ' + base : '',
  }
}

export function formatOrderDiscount(rate: number | null | undefined, sources: OrderLabels['discountSource']) {
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0) return '—'
  return rate < 10_000 ? `${decimal.format(rate / 1000)} 折` : statusText(sources, 'NONE')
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

/** 两种支付大类保持不变，显示下单时的货到付款或信用账期。 */
export function paymentModeLabel(labels: OrderLabels, mode: string, termCode?: string | null, creditDays?: number | null) {
  if (mode !== 'CREDIT' || !creditDays) return statusText(labels.payMode, mode)
  const label = termCode === 'COD' ? statusText(labels.creditRuleType, 'COD') : statusText(labels.payMode, mode)
  return label + ' · ' + creditDays + '天'
}


type OrderItem = OrderDetail['items'][number]

/** 数量均以成交时的基础单位入账。只有完整箱规且能整除时才换算整箱。 */
export function orderQuantity(item: OrderItem | undefined, qty: number | null | undefined) {
  if (qty == null || !Number.isSafeInteger(qty) || qty < 0) return '—'
  const sale = item && itemSale(item)
  if (sale?.packQty && qty % sale.packQty === 0 && sale.unitName) {
    return String(qty / sale.packQty) + ' ' + sale.unitName
  }
  return String(qty) + (item?.saleUnitName ? ' ' + item.saleUnitName : '（基础数量）')
}

/** 同一 SKU 可以拆成多行，实购与赠品编号也可能相同。 */
export function saleSource(items: OrderItem[] | undefined, kind?: string | null, id?: string | null) {
  if (!kind || !id) return
  return items?.find(item => item.itemKind === kind && item.orderItemId === id)
}

export function afterSaleLines(row: OrderAfterSale, items?: OrderItem[]): string[] {
  if (!row.lines?.length) return [(row.goods || '—') + (row.qty != null ? ' · 申请合计 ' + row.qty + '（基础数量）' : '')]
  return row.lines.map(line => {
    const source = saleSource(items, line.itemKind, line.orderItemId)
    const kind = line.itemKind === 'GIFT' ? '赠品' : line.itemKind === 'SALE' ? '实购' : ''
    const difference = line.differenceReceivedQty != null
      ? '仓库实收 ' + orderQuantity(source, line.differenceReceivedQty) + '（差异待核实）' : ''
    const returned = line.returnedQty != null && line.returnedQty > 0 ? '实退 ' + orderQuantity(source, line.returnedQty) : ''
    const exchanged = line.exchangedQty != null && line.exchangedQty > 0 ? '已换 ' + orderQuantity(source, line.exchangedQty) : ''
    return [kind, line.productName || '—', line.skuCode, line.skuSpec,
      '申请 ' + orderQuantity(source, line.appliedQty), difference, returned, exchanged].filter(Boolean).join(' · ')
  })
}

export function saleStatus(row: OrderAfterSale, labels: OrderLabels) {
  // 整张申请结案不表示每件商品已退、已换。实物数量由各成交行单独给出。
  // 核收阶段也可能已经补发或签收，不能统一提示待核收。
  if (row.workflowStatus === 'INSPECTING') return statusText(labels.afterSaleStatus, row.status)
  return saleStatuses[row.workflowStatus || ''] || statusText(labels.afterSaleStatus, row.status)
}

export function saleShipping(row: OrderAfterSale) {
  const events = row.shipping ?? []
  const result: { label: string; text: string }[] = []
  if (row.logistics && !events.some(e => e.eventType === 'RETURN_SHIP')) {
    result.push({ label: '退回单号', text: row.logistics })
  }
  for (const e of events) {
    const label = { RETURN_SHIP: '退回方式', EXCHANGE_SHIP: '换货补发', EXCHANGE_RECEIPT: '补发签收' }[e.eventType]
    if (!label) continue
    const item = row.lines?.find(t => t.itemKind === e.itemKind && t.orderItemId === e.orderItemId)
    if (e.eventType !== 'RETURN_SHIP' && !item) continue
    const ref = item && (row.lines?.length ?? 0) > 1 ? [item.itemKind === 'GIFT' ? '赠品' : '实购', item.skuCode, item.skuSpec] : []
    const express = e.mode === 'EXPRESS'
    const method = e.eventType === 'EXCHANGE_RECEIPT' ? '已签收' : delivery[e.mode || '']
    const text = [...ref, method, express && e.carrier, express && e.trackingNo,
      e.occurredAt && formatCatalogTime(e.occurredAt)].filter(Boolean).join(' · ')
    result.push({ label, text: text || '—' })
  }
  return result
}
