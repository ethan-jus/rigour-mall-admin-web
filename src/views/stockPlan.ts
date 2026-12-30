import { RowError } from '../api/rowError.ts'
import { ApiError } from '../api/http.ts'
import {
  getPlan, listPlans, type Delivery, type Plan, type PlanDetail, type PlanItem, type PlanLine, type PlanView, type ReceiptLine,
} from '../api/stockPlans.ts'

export const statuses = { DRAFT: '草稿', PENDING_REVIEW: '待审批', APPROVED: '已批准', REJECTED: '已驳回', CLOSED: '已停止' }
export const progress = { WAITING: '待发货', SHIPPED: '待验收', PARTIAL: '部分到货', COMPLETED: '已到齐' }

// 采购进度仍按实收计算。订单由其他库存补齐时，区分“没有采购到货”和“还需要发货”。
export function arrivalLabel(plan: Plan) {
  if (plan.status === 'APPROVED' && plan.progress === 'WAITING' && plan.sourceOrderNo &&
      plan.sourceCancelled === false && plan.sourceShortageQty === 0 && plan.pendingQty === 0 && plan.remainingQty === 0) {
    return '原单已补齐，无需再发'
  }
  return progress[plan.progress]
}

// 查询按计划展示整单授权记录，办理沿用列表已生效的收货仓，审批和只读记录不裁剪。
export function limitHandling(detail: PlanDetail, warehouseId?: string): PlanDetail {
  if (!warehouseId) return detail
  const items = detail.items.map(item => {
    if (item.receivingWarehouseId === warehouseId) return item
    const actions = item.actions.filter(code => code !== 'arrivals.ship' && code !== 'arrivals.receive')
    return { ...item, actions }
  })
  const actions = detail.plan.actions.filter(code => {
    if (code === 'arrivals.ship') return items.some(item => item.remainingQty > 0 && item.actions.includes(code))
    if (code === 'arrivals.receive') return items.some(item => item.pendingQty > 0 && item.actions.includes(code))
    return true
  })
  return { ...detail, plan: { ...detail.plan, actions }, items }
}

export function purchaseAction(plan: Plan) {
  if (!plan.actions.includes('stockPlans.purchase')) return ''
  if (plan.remainingQty === 0) return '查看采购记录'
  return plan.actions.includes('arrivals.ship') ? '采购发货' : '查看采购明细'
}

export function sourcePlanViews(can: (permission: string) => boolean) {
  const views: PlanView[] = []
  if (can('stockPlans') && ['stockPlans.submit', 'stockPlans.review', 'stockPlans.purchase'].some(can)) {
    views.push('stock-plans')
  }
  if (can('arrivals')) views.push('arrivals')
  return views
}

// 入库来源只有计划编号，关键词还可能命中其他商品或运单。打开前核对详情中的原计划和实际收货仓。
export async function loadSourcePlan(warehouseId: string, planNo: string, views: PlanView[], signal: AbortSignal) {
  if (!warehouseId || !planNo?.trim()) throw new Error('缺少收货仓或来源计划编号')
  for (const view of views) {
    for (let page = 1; ; page++) {
      const result = await listPlans(view, { warehouseId, keyword: planNo, status: 'APPROVED', page, size: 20 }, signal)
      const match = result.items.find(row => row.planNo === planNo)
      if (match) {
        const detail = await getPlan(view, match.id, signal)
        const { plan, items } = detail
        if (plan.id !== match.id || plan.planNo !== planNo || plan.status !== 'APPROVED' ||
            !items.some(row => row.receivingWarehouseId === warehouseId)) {
          throw new Error('来源计划或收货仓与当前批次不匹配，请重新打开库存详情')
        }
        return { detail, arrivals: view === 'arrivals' }
      }
      if (!result.items.length || page * result.size >= result.total) break
    }
  }
  throw new Error('未查到本仓可见的来源备货计划，请核对单号和查看权限')
}

export function orderSource(plan: Plan) {
  if (!plan.sourceOrderNo) return ''
  if (!plan.sourceLineId || !['SALE', 'GIFT'].includes(plan.sourceItemKind ?? '')) return plan.sourceOrderNo
  const kind = plan.sourceItemKind === 'GIFT' ? '赠品行' : '实购行'
  return plan.sourceOrderNo + ' · ' + kind + ' ' + plan.sourceLineId
}

// 调拨也能补占订单缺口，不能用本计划的批准数减去验收数推算。
export function shortageLabel(plan: Plan) {
  if (plan.sourceCancelled) return '原单履约已撤销'
  if (plan.sourceShortageQty == null) return plan.sourceOrderNo ? '缺口暂无法获取' : ''
  return plan.sourceShortageQty === 0 ? '订单行已补齐' : '订单行还缺 ' + plan.sourceShortageQty + ' 件'
}

export type PlanMode = 'view' | 'items' | 'review' | 'purchase' | 'arrival'
export const modeTitles = {
  view: '备货计划详情', items: '备货计划明细', review: '审批备货计划', purchase: '按商品采购发货', arrival: '分批到货与验收',
}
export function detailView(mode: PlanMode | 'edit', source: PlanView): PlanView {
  if (mode === 'view' || mode === 'items') return source
  return mode === 'arrival' ? 'arrivals' : 'stock-plans'
}

const businessTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium',
})
export const timestamp = (value: string | null) => value ? businessTime.format(new Date(value)) : '—'
export const today = () => businessTime.format(new Date()).slice(0, 10)

// 版本冲突或授权失效时退出旧弹窗。校验、网络等可重试错误交还原表单，保留请求键。
export async function saveIfCurrent(change: Promise<Response>, invalidate: (message: string) => void) {
  try {
    await change
    return true
  } catch (error) {
    if (!(error instanceof ApiError) || ![403, 404, 409].includes(error.status)) throw error
    invalidate(error.message)
    return false
  }
}

export function pieces(line: Pick<PlanLine, 'unitMode' | 'inputQty' | 'packQty'>) {
  const quantity = line.unitMode === 'BOX' ? line.inputQty * line.packQty : line.inputQty
  return Number.isInteger(line.inputQty) && line.inputQty > 0 && Number.isInteger(line.packQty) &&
    line.packQty > 0 && quantity <= 2147483647 ? quantity : null
}
export function completion(qualified: number, approved: number) {
  if (!approved) return undefined
  // 最后一件合格入库之前不能因四舍五入显示已到齐。
  return Math.floor(qualified * 1000 / approved) / 10
}
export function boxSummary(quantity: number, packQty: number) {
  if (packQty <= 1 || !Number.isInteger(quantity) || quantity < 0) return ''
  const loose = quantity % packQty
  return Math.floor(quantity / packQty) + ' 箱' + (loose ? ' + ' + loose + ' 件' : '') + ' · 1箱=' + packQty + '件'
}
export function purchaseRows(detail: PlanDetail) {
  const items = detail.items.filter(row => row.actions.includes('stockPlans.purchase'))
  const itemIds = new Set(items.map(row => row.id))
  const deliveries = new Set(detail.deliveryItems.filter(line => itemIds.has(line.planItemId)).map(line => line.deliveryId))
  return {
    items,
    deliveries: detail.deliveries.filter(batch => deliveries.has(batch.id)),
    requestedQty: items.reduce((sum, row) => sum + row.requestedQty, 0),
    approvedQty: items.reduce((sum, row) => sum + row.approvedQty, 0),
    qualifiedQty: items.reduce((sum, row) => sum + row.qualifiedQty, 0),
  }
}

export function batchDetails(detail: PlanDetail, batch: Delivery) {
  const lines = detail.deliveryItems.filter(line => line.deliveryId === batch.id).map(line => ({
    ...line, item: detail.items.find(row => row.id === line.planItemId),
  }))
  const history = detail.receipts.filter(r => r.deliveryId === batch.id).map(receipt => ({
    ...receipt,
    items: detail.receiptItems.filter(r => r.receiptId === receipt.id).map(row => ({
      ...row, item: lines.find(line => line.id === row.deliveryItemId)?.item,
    })),
  }))
  return { batch, lines, history }
}
export type BatchDetails = ReturnType<typeof batchDetails>
export function shipmentOptions(primary: PlanItem, items: PlanItem[]) {
  if (!primary.categoryName?.trim()) return []
  return items.filter(row =>
    row.id !== primary.id && row.receivingWarehouseId === primary.receivingWarehouseId &&
    row.categoryName === primary.categoryName && row.remainingQty > 0 && row.actions.includes('arrivals.ship'),
  ).map(item => ({ item, selected: false, shippedQty: item.remainingQty }))
}
export function checkShipment(item: PlanItem, quantity: number) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > item.remainingQty)
    throw new Error(item.skuCode + ' 的发货件数须为 1 至 ' + item.remainingQty + ' 的整数')
}
export function receiptRows(lines: BatchDetails['lines']) {
  return lines.map(line => {
    const enabled = line.pendingQty > 0 && line.item?.actions.includes('arrivals.receive')
    return { line, enabled, deliveryItemId: line.id, pendingQty: line.pendingQty,
      qualifiedQty: enabled ? line.pendingQty : 0, rejectedQty: 0 }
  })
}
// 显式填 0 代表本次未到，拒收先填的行也不能被批量覆盖。
export function uncountedReceipts<T extends { enabled?: boolean; actual: number | ''; rejectedQty: number }>(rows: T[]) {
  return rows.filter(row => row.enabled && row.actual === '' && row.rejectedQty === 0)
}

// 新版按实到数清点，未到的件数不计入拒收。原版仍直接填写合格数。
export function countedReceipt<T extends ReceiptLine>(row: T, actual: number | '') {
  const qty = actual === '' ? 0 : actual
  return { ...row, actualQty: qty, qualifiedQty: qty - row.rejectedQty }
}
type PendingLine = ReceiptLine & { pendingQty: number; actualQty?: number }

function receiptError({ qualifiedQty, rejectedQty, pendingQty, actualQty }: PendingLine) {
  if (actualQty != null) {
    if (!Number.isInteger(actualQty) || actualQty < 0 || actualQty > pendingQty) return '本次实际到货须为不超过待验数的非负整数'
    if (rejectedQty > actualQty) return '拒收件数不能超过本次实际到货数'
  }
  if (![qualifiedQty, rejectedQty].every(qty => Number.isInteger(qty) && qty >= 0)) return '合格和拒收件数须为非负整数'
  if (qualifiedQty + rejectedQty > pendingQty) return '合格与拒收合计不能超过本批待验件数'
}

export function receiptSummary(rows: ReturnType<typeof receiptRows>) {
  let qualified = 0
  let refused = 0
  let pending = 0
  for (const row of rows) {
    if (!row.enabled) continue
    const error = receiptError(row)
    if (error) return error
    qualified += row.qualifiedQty
    refused += row.rejectedQty
    pending += row.pendingQty
  }
  return `本次合格 ${qualified} 件，拒收 ${refused} 件，余下待验 ${pending - qualified - refused} 件`
}

export function receiptLines(rows: PendingLine[], remark: string): ReceiptLine[] {
  const lines: ReceiptLine[] = []
  for (const [index, row] of rows.entries()) {
    const error = receiptError(row)
    if (error) throw new RowError(index, error)
    const { deliveryItemId, qualifiedQty, rejectedQty } = row
    if (rejectedQty && !remark.trim()) throw new Error('有拒收商品时请填写拒收原因')
    if (qualifiedQty + rejectedQty > 0) lines.push({ deliveryItemId, qualifiedQty, rejectedQty })
  }
  if (!lines.length) throw new Error('请至少验收 1 件商品')
  return lines
}
