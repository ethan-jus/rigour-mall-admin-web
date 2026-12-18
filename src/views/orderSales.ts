import type { OrderDetail, OrderPriceAdjustment, SalesDiscountOption } from '../api/orders.ts'

export type OrderMode = 'view' | 'edit' | 'discount'

/** 列表和详情分别以各自接口返回的操作集为准，不能用编辑授权代替销售折扣授权。 */
export function canOpenOrder(mode: OrderMode, actions: string[], can: (permission: string) => boolean) {
  if (!can('orders') || !actions.includes('VIEW_ORDER')) return false
  if (mode === 'view') return true
  return can('orders.priceAdjust') && actions.includes(mode === 'edit' ? 'EDIT_ORDER' : 'SET_SALES_DISCOUNT')
}

/** 打印与明细导出共享同一权限和单据授权。 */
export function canOutputOrder(actions: string[], can: (permission: string) => boolean) {
  return canOpenOrder('view', actions, can) && can('orders.export') && actions.includes('EXPORT_ORDER')
}

function validAmount(value?: number | null): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

export function rateKey(option: SalesDiscountOption) {
  return option.ruleId + ':' + option.rateBps
}

/** 仅展示订单接口匹配的有效规则。运费、舍入和原优惠还原金额都以服务端报价为准。 */
export function salesChoices(detail: OrderDetail) {
  const discount = detail.salesDiscount
  const goods = detail.amounts.goodsAmount
  const cash = detail.order.settlementMode === 'CASH' && detail.order.paymentStatus === 'UNPAID' && !detail.order.closedAt
  const options = cash && discount?.eligible ? discount.options.filter(option =>
    option.ruleId && Number.isInteger(option.rateBps) && option.rateBps >= 1000 && option.rateBps <= 10000 && option.rateBps % 100 === 0 &&
    validAmount(option.previewPayableAmount) && validAmount(goods) &&
    (option.minOrderAmount == null || (validAmount(option.minOrderAmount) && goods >= option.minOrderAmount)),
  ) : []
  const rules = [...new Map(options.map(option => [option.ruleId, option])).values()]
  const canRestore = cash && !!discount?.canRestore && validAmount(discount.originalPayableAmount)
  return { options, rules, canRestore }
}

/** 仅列出通过规则筛选的实际档位，多条规则的授权可能不连续。 */
export function salesRateText(options: SalesDiscountOption[]) {
  const rates = [...new Set(options.map(option => option.rateBps))].sort((a, b) => a - b)
  const ranges: string[] = []
  for (let i = 0; i < rates.length; i++) {
    const start = i
    while (rates[i + 1] === rates[i] + 100) i++
    if (i - start >= 2) ranges.push(rates[start] / 1000 + '～' + rates[i] / 1000)
    else ranges.push(...rates.slice(start, i + 1).map(rate => String(rate / 1000)))
  }
  return ranges.length ? ranges.join('、') + ' 折' : '—'
}

/** 保留当前报价时不产生改价记录，撤销时只提交 RESTORE，不回传旧规则或客户金额。 */
export function salesChange(detail: OrderDetail, selection: string, reason: string) {
  const { options, canRestore } = salesChoices(detail)
  const order = detail.order
  const discount = detail.salesDiscount
  let body: OrderPriceAdjustment | undefined
  let payable = detail.amounts.payableAmount
  if (selection === 'restore' && canRestore && discount?.originalPayableAmount != null) {
    payable = discount.originalPayableAmount
    body = { version: order.version, action: 'RESTORE' }
  } else {
    const option = options.find(item => rateKey(item) === selection)
    if (option) {
      payable = option.previewPayableAmount
      const unchanged = discount?.savedRuleCode && discount.savedRuleCode === option.ruleCode &&
        discount.currentRateBps === option.rateBps && payable === detail.amounts.payableAmount
      if (!unchanged) {
        body = { version: order.version, action: 'APPLY', ruleId: option.ruleId, rateBps: option.rateBps }
      }
    }
  }
  if (body && reason.trim()) body.reason = reason.trim()
  return { body, payable }
}
