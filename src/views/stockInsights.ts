import { inspected, pendingLines, stockTime, type Entry, type Inventory, type StockRow, type Transfer } from '../api/inventory.ts'

export const sections = ['占用明细', '在途记录', '入库批次', '库存流水'] as const
export type InsightTarget = { skuId: string; tab: typeof sections[number]; lotId?: string }

export function reservations(rows: StockRow[], skuId: string) {
  return rows.flatMap(({ activity, exchangeReserved }) => {
    if (!activity || activity.skuId !== skuId) return []
    const qty = activity.status === 'PENDING' ? activity.taskLine?.reservedQty : exchangeReserved
    return qty && qty > 0 ? [{ activity, qty }] : []
  })
}

export interface TransitRow {
  kind: 'PURCHASE' | 'TRANSFER'
  no: string
  planNo?: string
  target?: { transfer: Transfer; itemId: string }
  lotId?: string
  carrierName: string | null
  trackingNo: string | null
  sent: string
  shipped: number
  checked: number
  pending: number
}

export function transitRows(data: Inventory, warehouseId: string, skuId: string) {
  const rows: TransitRow[] = []
  for (const item of data.purchaseTransit ?? []) {
    if (item.skuId !== skuId || item.shippedQty <= item.inspectedQty) continue
    rows.push({
      kind: 'PURCHASE', no: item.deliveryNo, planNo: item.planNo,
      carrierName: item.carrierName, trackingNo: item.trackingNo, sent: item.shippedOn || '—',
      shipped: item.shippedQty, checked: item.inspectedQty, pending: item.shippedQty - item.inspectedQty,
    })
  }
  for (const { transfer, item } of pendingLines(data.transfers, warehouseId)) {
    if (item.skuId !== skuId) continue
    const checked = inspected(item)
    rows.push({
      kind: 'TRANSFER', no: transfer.transferNo,
      target: { transfer, itemId: item.id }, lotId: item.lotId,
      carrierName: transfer.carrierName, trackingNo: transfer.trackingNo, sent: stockTime(transfer.dispatchedAt),
      shipped: item.shippedQty, checked, pending: item.shippedQty - checked,
    })
  }
  return rows
}

export function filterLedger(rows: Entry[], type: string, from: string, to: string) {
  return rows.filter(row => {
    if (type && type !== row.bizType) return false
    if (!from && !to) return true
    const day = stockTime(row.occurredAt).slice(0, 10)
    return (!from || day >= from) && (!to || day <= to)
  })
}
