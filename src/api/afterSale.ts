import { query, read, request } from './http.ts'

export const actionLabels = {
  APPLY: '申请售后', DETAIL: '售后详情', REVIEW: '售后审核', RETURN_SHIP: '登记退回',
  WAREHOUSE_CHECK: '核收确认', EXCHANGE_SHIP: '登记补发',
} as const
export type Action = keyof typeof actionLabels
export type SaleType = 'RETURN_REFUND' | 'EXCHANGE'
export const saleTypes = { RETURN_REFUND: '退货', EXCHANGE: '换货' }
export const saleStatuses: Record<string, string> = {
  PENDING_REVIEW: '待审核', APPROVED: '待退回', RETURNING: '退回中', INSPECTING: '查验中',
  DIFFERENCE: '差异待核实', RESEND: '待补发', DONE: '本仓已办理', COMPLETED: '已结案',
  REJECTED: '已驳回', CANCELLED: '已取消', UNKNOWN: '关联或权限待核实',
}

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
  return sale.progress && sale.progress !== 'WAITING' ? sale.progress : sale.status
}

export interface Goods {
  receiptId: string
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
  skuCode: string
  applied: number
  approved: number
  received: number
  progress: string
  allowedActions?: Action[]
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
