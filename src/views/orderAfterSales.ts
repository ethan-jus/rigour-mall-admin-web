import type { Action } from '../api/afterSale.ts'
import type { OrderDetail } from '../api/orders.ts'

type Permission = (code: string) => boolean
const operations = ['DETAIL', 'REVIEW', 'RETURN_SHIP', 'WAREHOUSE_CHECK', 'EXCHANGE_SHIP'] as const

/** 销售动作要求全局授权。仓库权限允许限定范围，具体仓和明细仍以服务端逐笔授权为准。 */
export function orderSaleActions(rows: OrderDetail['afterSales'], can: Permission, inScope: Permission) {
  const result = new Map<string, Action[]>()
  if (!can('orders') || !can('orders.afterSale')) return result
  const warehouse = inScope('warehouseDetail') && inScope('warehouseDetail.afterSale')
  const granted = {
    DETAIL: true,
    REVIEW: can('orders.afterSaleReview'),
    RETURN_SHIP: can('orders.afterSaleReturn'),
    WAREHOUSE_CHECK: warehouse && inScope('warehouseDetail.afterSaleCheck'),
    EXCHANGE_SHIP: warehouse && inScope('warehouseDetail.afterSaleShip'),
  }
  for (const { afterSaleNo, allowedActions } of rows) {
    if (!afterSaleNo?.trim()) continue
    // 旧摘要、重复单号或未知操作只保留原有展示，不能按状态或商品猜测动作。
    result.set(afterSaleNo, result.has(afterSaleNo) || !Array.isArray(allowedActions) ? []
      : operations.filter(action => granted[action] && allowedActions.includes(action)))
  }
  return result
}
