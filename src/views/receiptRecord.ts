import type { FulfillmentTask } from '../api/inventory.ts'

export function acceptanceTotals(lines: FulfillmentTask['lines']) {
  const shipped = lines.reduce((sum, line) => sum + line.shippedQty, 0)
  const complete = lines.length > 0 && lines.every(({ shippedQty, acceptedQty, rejectedQty }) =>
    shippedQty > 0 && acceptedQty != null && rejectedQty != null &&
    Number.isInteger(acceptedQty) && Number.isInteger(rejectedQty) &&
    acceptedQty >= 0 && rejectedQty >= 0 && acceptedQty + rejectedQty === shippedQty)
  if (!complete) return { shipped, accepted: null, rejected: null, label: '本批数量待核实' }
  const rejected = lines.reduce((sum, line) => sum + line.rejectedQty!, 0)
  return { shipped, accepted: shipped - rejected, rejected, label: rejected ? '本批有拒收' : '本批全部签收' }
}
