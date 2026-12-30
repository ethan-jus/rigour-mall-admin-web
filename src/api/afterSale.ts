import { query, read, request } from './http.ts'

export const actionLabels = {
  APPLY: '申请售后', DETAIL: '售后详情', REVIEW: '售后审核', RETURN_SHIP: '代客户登记退回',
  WAREHOUSE_CHECK: '核收退回商品', RESERVE: '重新预占', EXCHANGE_SHIP: '换货补发',
  EXCHANGE_RECEIPT: '登记换货签收', SETTLE: '重新清算', CLOSE: '销售结案',
} as const
export type Action = keyof typeof actionLabels
export type SaleType = 'RETURN_REFUND' | 'EXCHANGE'
export const saleTypes = { RETURN_REFUND: '退货', EXCHANGE: '换货' }
export const saleStatuses: Record<string, string> = {
  PENDING_REVIEW: '待审核', APPROVED: '待退回', RETURNING: '退回中', INSPECTING: '待核收',
  DIFFERENCE: '差异待核实', WAIT_STOCK: '待补货', RESEND: '待补发', SENT: '待换货签收',
  DONE: '本仓已办理', OPEN_CASE: '整单未结', COMPLETED: '已结案',
  REJECTED: '已驳回', CANCELLED: '已取消', UNKNOWN: '关联或权限待核实',
}
export const pendingStages = ['PENDING_REVIEW', 'APPROVED', 'RETURNING', 'INSPECTING', 'DIFFERENCE', 'WAIT_STOCK', 'RESEND', 'UNKNOWN']
export const handledStages = ['SENT', 'DONE', 'OPEN_CASE', 'COMPLETED', 'UNKNOWN']
export const qualities: Record<string, string> = { QUALIFIED: '合格', DAMAGED: '破损', REJECTED: '拒收' }
export const delivery: Record<string, string> = { EXPRESS: '快递', PICKUP: '取货', SELF: '自送' }
export const settlementStatuses = {
  NOT_POSTED: '尚未清算', PENDING: '退款处理中', FAILED: '退款失败',
  REFUNDED: '已退款', ADJUSTED: '已冲减应收', REVIEW: '待财务核实',
} as const

export interface SaleTarget {
  orderNo: string
  warehouseId?: string
  afterSaleNo?: string
  itemId?: string
  shipmentItemId?: string
  action: Action
}

export interface StockSale {
  type: SaleType
  source: string
  status: string
  progress: string
  reason: string
  productName: string
  spec?: string
  applied: number
  received: number
  allowedActions?: Action[]
}

export function saleStage(sale: Pick<StockSale, 'status' | 'progress'>) {
  if (['COMPLETED', 'REJECTED', 'CANCELLED'].includes(sale.status)) return sale.status
  return sale.progress && sale.progress !== 'WAITING' ? sale.progress : sale.status
}

export function matchesSaleStage(filter: string, sale?: StockSale | null) {
  if (filter === 'OPEN_CASE') {
    return sale?.status === 'INSPECTING' && (sale.progress === 'DONE' || sale.progress === 'SENT')
  }
  return !filter || filter === (sale ? saleStage(sale) : 'UNKNOWN')
}

export interface Goods {
  receiptId: string
  sourceId?: string
  acceptanceNo: string
  acceptedAt: string
  shipmentNo: string
  shipmentItemId: string
  warehouseName: string
  itemKind: 'SALE' | 'GIFT'
  skuCode: string
  productName: string
  spec?: string
  signedQty: number
  available: number
}

export interface SaleLine {
  itemId: string
  goods?: Goods
  stockReceived?: boolean | null
  skuCode: string
  applied: number
  approved: number
  received: number
  progress: string
  allowedActions?: Action[]
}

/** 旧单可能已登记核收、补发，但缺少实际入库和客户签收凭据。 */
export function lineProgress(line: SaleLine, detail: Detail) {
  const labels: string[] = []
  if (line.stockReceived === true) labels.push('已入库')
  else if (line.stockReceived === false && ['DONE', 'RESEND', 'SENT', 'WAIT_STOCK'].includes(line.progress)) {
    labels.push('入库凭据待核实')
  }
  if (detail.type === 'EXCHANGE') {
    const events = detail.history.filter(e => e.itemId === line.itemId)
    if (events.some(e => e.stage === 'EXCHANGE_SHIP')) labels.push('已补发')
    if (events.some(e => e.stage === 'EXCHANGE_RECEIPT')) labels.push('已签收')
  }
  return labels
}

export interface Detail {
  afterSaleNo: string
  orderNo: string
  type: SaleType
  source: string
  status: string
  reason: string
  customer?: string | null
  description?: string
  version: number | string
  createdAt: string
  settlement?: {
    status: keyof typeof settlementStatuses
    amount?: number | null
    refundNo?: string | null
    message?: string | null
  } | null
  items: SaleLine[]
  allowedActions?: Action[]
  history: {
    stage: Action
    itemId?: string
    operator: string
    time: string
    remark?: string
    quantity?: number
    quality?: string
    mode?: string
    carrier?: string
    trackingNo?: string
    photos: string[]
  }[]
}

export function actionableLines(target: SaleTarget, detail: Detail) {
  return detail.items.filter(line => (!target.itemId || line.itemId === target.itemId) &&
    line.allowedActions?.includes(target.action))
}

function endpoint(target: SaleTarget, suffix: string, extra: Record<string, string | undefined> = {}) {
  const search = query({ warehouseId: target.warehouseId, ...extra })
  return '/api/admin/v1/orders/' + encodeURIComponent(target.orderNo) + '/after-sales' + suffix +
    (search ? '?' + search : '')
}

function salePath(target: SaleTarget) {
  if (!target.afterSaleNo) throw new Error('缺少售后单号')
  return '/' + encodeURIComponent(target.afterSaleNo)
}

export async function options(target: SaleTarget) {
  const result = await read<{ orderNo: string; customer: string; items: Goods[] }>(endpoint(target, '/options'))
  const goods = result.items.filter(item => item.available > 0 &&
    (!target.shipmentItemId || item.shipmentItemId === target.shipmentItemId))
  if (result.orderNo !== target.orderNo || !goods.length) throw new Error('没有可申请的实签商品，请刷新后核对')
  return { customer: result.customer, goods }
}

export async function saleDetail(target: SaleTarget) {
  const detail = await read<Detail>(endpoint(target, salePath(target)))
  if (detail.orderNo !== target.orderNo || detail.afterSaleNo !== target.afterSaleNo ||
    (target.itemId && !detail.items.some(line => line.itemId === target.itemId))) {
    throw new Error('单据关联已变化，请刷新后核对')
  }
  return detail
}

export async function uploadPhoto(target: SaleTarget, file: File, itemId?: string) {
  const data = new FormData()
  data.append('file', file)
  const response = await request(endpoint(target, '/photos', {
    stage: target.action, no: target.afterSaleNo, itemId,
  }), { method: 'POST', body: data })
  const result = await response.json()
  if (!result?.fileId) throw new Error('上传未返回文件编号，请重新上传')
  return String(result.fileId)
}

const steps = {
  REVIEW: '/reviews', RETURN_SHIP: '/returns', WAREHOUSE_CHECK: '/checks', EXCHANGE_SHIP: '/reshipments',
  RESERVE: '/reservations', EXCHANGE_RECEIPT: '/receipts', SETTLE: '/settlements', CLOSE: '/closures',
}

export async function submitSale(target: SaleTarget, body: string, key: string): Promise<{ afterSaleNo: string }> {
  if (target.action === 'DETAIL') throw new Error('详情仅供查看')
  const path = target.action === 'APPLY' ? '' : salePath(target) + steps[target.action]
  const response = await request(endpoint(target, path), {
    method: 'POST', body, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
  })
  const result = await response.json()
  if (!result?.afterSaleNo || target.afterSaleNo && result.afterSaleNo !== target.afterSaleNo) {
    throw new Error('未能核对办理回执，请刷新确认')
  }
  return result
}
