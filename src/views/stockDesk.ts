import type { ArrivalBatch, Plan, PlanDetail, PlanItem, PlanView } from '../api/stockPlans.ts'
import { batchDetails, limitHandling, progress, statuses, timestamp } from './stockPlan.ts'

export interface DeskQuery {
  keyword: string
  warehouseId: string
  filter: string
  source: string
}

export function listParams(view: PlanView, { keyword, warehouseId, filter, source }: DeskQuery): Record<string, string> {
  if (view === 'arrivals') return { keyword, warehouseId, state: filter }
  const base = { keyword, warehouseId, source }
  if (filter === 'SHIP') return { ...base, remainingOnly: 'true' }
  if (filter === 'RECEIVE') return { ...base, pendingOnly: 'true' }
  return { ...base, status: filter }
}

export function inspectionResult(qualified: number, rejected: number) {
  if (rejected > 0) return qualified > 0 ? { status: '验完 · 有拒收', tone: 'warn' } : { status: '全部拒收', tone: 'danger' }
  return qualified > 0 ? { status: '全部合格', tone: 'success' } : { status: '已验完', tone: 'muted' }
}

export function submissionLabel(plan: Plan) {
  if (plan.status === 'DRAFT') return '尚未提报'
  return plan.submittedAt ? '提报时间 ' + timestamp(plan.submittedAt) : '提报时间未记录'
}

export function deskRow(row: Plan | ArrivalBatch, warehouseId = '') {
  if ('deliveryId' in row) {
    return {
      id: row.deliveryId, number: row.deliveryNo, planId: row.planId, planNo: row.planNo, title: row.trackingNo || row.deliveryNo,
      subtitle: row.productName + (row.itemCount > 1 ? ' 等 ' + row.itemCount + ' 项' : '') + ' · ' + row.receivingWarehouseName,
      batchInfo: [row.trackingNo ? '批次 ' + row.deliveryNo : '', row.shippedOn ? row.shippedOn + ' 发出' : '']
        .filter(Boolean).join(' · '),
      ...(row.pendingQty ? { status: '待验 ' + row.pendingQty + ' 件', tone: 'info' }
        : inspectionResult(row.qualifiedQty, row.rejectedQty)),
    }
  }
  const perWarehouse = !!warehouseId && row.warehouseCount > 1
  const approved = row.status === 'APPROVED'
  const status = approved && row.sourceShortageQty === 0 && !row.pendingQty ? '缺口已补齐'
    : approved ? progress[row.progress] : statuses[row.status]
  return {
    id: row.id, number: row.planNo, planId: row.id, planNo: row.planNo, plan: row,
    submitted: submissionLabel(row),
    status: perWarehouse && approved ? '整单' + status : status,
    tone: status === '已到齐' || status === '缺口已补齐' ? 'success' : 'info',
    title: row.productName + (!perWarehouse && row.itemCount > 1 ? ' 等 ' + row.itemCount + ' 项' : ''),
    subtitle: (row.receivingWarehouseName || '未记录收货仓') +
      (!warehouseId && row.warehouseCount > 1 ? ' 等 ' + row.warehouseCount + ' 仓' : ''),
    amounts: approved && !perWarehouse ? [
      row.pendingQty ? '待验 ' + row.pendingQty + ' 件' : '',
      row.remainingQty ? '可发 ' + row.remainingQty + ' 件' : '',
    ].filter(Boolean).join(' · ') : '',
  }
}

export type DeskRow = ReturnType<typeof deskRow>

// 关键字可能命中别的运单或商品，跨菜单跳转时绝不能默认打开首个近似结果。
export function linkedRow(rows: DeskRow[], target: { id: string; keyword: string }) {
  return rows.find(r => r.id === target.id && r.number === target.keyword)
}

export function deskDetail(view: PlanView, row: DeskRow, source: PlanDetail, warehouseId: string) {
  const detail = limitHandling(source, warehouseId)
  if (detail.plan.id !== row.planId || detail.plan.planNo !== row.planNo) throw new Error('计划已变更，请刷新后核对')
  const items = detail.items.filter(i => !warehouseId || i.receivingWarehouseId === warehouseId)
  if (!items.length) throw new Error('当前收货仓没有可见商品，请刷新后核对')
  if (view === 'stock-plans') {
    // 清单项数按整单可见行统计。范围变化后，即使商品同名也不能沿用原命中结果。
    const matchedLine = row.plan?.itemCount === detail.items.length ? row.plan : undefined
    return { detail, items, batch: undefined, matchedLine }
  }
  const delivery = detail.deliveries.find(d => d.id === row.id)
  if (!delivery || delivery.deliveryNo !== row.number || detail.plan.status !== 'APPROVED') throw new Error('批次已变更，请刷新后核对')
  const batch = batchDetails(detail, delivery)
  if (!batch.lines.length || batch.lines.some(l => !l.item || !items.includes(l.item)) ||
    new Set(batch.lines.map(l => l.item?.receivingWarehouseId)).size !== 1) {
    throw new Error('批次的收货仓与明细不一致，请在原版核对计划')
  }
  return { detail, items, batch }
}

export type DeskDetail = ReturnType<typeof deskDetail>

// 关键词也可能命中计划号或运单号。多商品时无法唯一定位，就由采购明确选择。
export function initialShipment({ items, detail, matchedLine }: DeskDetail, allowed: PlanItem[], keyword: string) {
  const term = keyword.trim().toLowerCase()
  if (!term) return allowed.length === 1 ? allowed[0] : undefined
  if (!matchedLine) return
  const matches = (field?: string | null) => field?.toLowerCase().includes(term)
  const { plan, deliveries } = detail
  const matchesDocument = [plan.planNo, plan.sourceOrderNo, plan.applicantName].some(matches) ||
    deliveries.some(d => matches(d.deliveryNo) || matches(d.trackingNo))
  const hits = matchesDocument ? items : items.filter(item =>
    [item.productName, item.productCode, item.skuCode, item.categoryName].some(matches))
  if (hits.length !== 1) return
  const [item] = hits
  if (allowed.includes(item) && item.productName === matchedLine.productName &&
    item.categoryName === matchedLine.categoryName && item.receivingWarehouseName === matchedLine.receivingWarehouseName &&
    item.receivingAddress === matchedLine.receivingAddress) return item
}

export function canDispatch(plan: Plan, item: PlanItem) {
  return plan.status === 'APPROVED' && item.remainingQty > 0 &&
    ['stockPlans.purchase', 'arrivals.ship'].every(code => plan.actions.includes(code) && item.actions.includes(code))
}

export function canInspect({ detail, batch }: DeskDetail) {
  return !!batch && detail.plan.status === 'APPROVED' && detail.plan.actions.includes('arrivals.receive') &&
    batch.lines.some(l => l.pendingQty > 0 && l.item?.actions.includes('arrivals.receive'))
}

// 按实际收货仓选出发货批次。历史混仓记录只提示核对，不给出整批办理入口。
export function planBatches(record: DeskDetail) {
  const { detail, items } = record
  return detail.deliveries.flatMap(delivery => {
    const batch = batchDetails(detail, delivery)
    const visible = batch.lines.filter(line => line.item && items.includes(line.item))
    if (!visible.length) return []
    const warehouse = visible[0].item!
    const consistent = batch.lines.every(line => line.item?.receivingWarehouseId === warehouse.receivingWarehouseId)
    const trackable = consistent && detail.plan.actions.includes('arrivals') &&
      visible.every(line => line.item?.actions.includes('arrivals'))
    return [{
      delivery,
      batch: consistent ? batch : undefined,
      warehouse: consistent ? warehouse.receivingWarehouseName : '收货仓待核对',
      pending: visible.reduce((sum, line) => sum + line.pendingQty, 0),
      trackable,
      receivable: trackable && canInspect({ detail, items, batch }),
    }]
  })
}

export function quantities({ items, batch }: DeskDetail) {
  const lines = batch?.lines ?? items
  return {
    total: batch ? batch.lines.reduce((n, l) => n + l.shippedQty, 0) : items.reduce((n, i) => n + i.approvedQty, 0),
    qualified: lines.reduce((n, l) => n + l.qualifiedQty, 0),
    pending: lines.reduce((n, l) => n + l.pendingQty, 0),
    rejected: lines.reduce((n, l) => n + l.rejectedQty, 0),
    remaining: items.reduce((n, i) => n + i.remainingQty, 0),
  }
}
