import type { Action } from '../api/afterSale.ts'
import type { OrderDetail } from '../api/orders.ts'

type Permission = (code: string) => boolean
const operations = ['DETAIL', 'REVIEW', 'RETURN_SHIP', 'WAREHOUSE_CHECK', 'RESERVE', 'EXCHANGE_SHIP',
  'EXCHANGE_RECEIPT', 'SETTLE', 'CLOSE'] as const

/** 销售动作要求全局授权。仓库权限允许限定范围，具体仓和明细仍以服务端逐笔授权为准。 */
export function permittedOperations(can: Permission, inScope: Permission, fromWarehouse = false): Action[] {
  const sales = can('orders') && can('orders.afterSale')
  const warehouse = inScope('warehouseDetail') && inScope('warehouseDetail.afterSale')
  if (fromWarehouse && !warehouse) return []
  if (!fromWarehouse && !sales) return can('orders') ? ['DETAIL'] : []
  const ship = warehouse && inScope('warehouseDetail.afterSaleShip')
  const close = sales && can('orders.afterSaleClose')
  const granted = {
    DETAIL: true,
    REVIEW: sales && can('orders.afterSaleReview'),
    RETURN_SHIP: sales && can('orders.afterSaleReturn'),
    WAREHOUSE_CHECK: warehouse && inScope('warehouseDetail.afterSaleCheck'),
    RESERVE: ship,
    EXCHANGE_SHIP: ship,
    EXCHANGE_RECEIPT: close,
    SETTLE: close,
    CLOSE: close,
  }
  return operations.filter(action => granted[action])
}

export function orderSaleActions(rows: OrderDetail['afterSales'], can: Permission, inScope: Permission) {
  const result = new Map<string, Action[]>()
  const permitted = permittedOperations(can, inScope)
  if (!permitted.length) return result
  for (const { afterSaleNo, allowedActions } of rows) {
    if (!afterSaleNo?.trim()) continue
    // 旧摘要、重复单号或未知操作只保留原有展示，不能按状态或商品猜测动作。
    result.set(afterSaleNo, result.has(afterSaleNo) || !Array.isArray(allowedActions) ? []
      : permitted.filter(action => allowedActions.includes(action)))
  }
  return result
}
