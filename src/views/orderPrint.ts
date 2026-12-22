import { formatCatalogTime } from '../api/catalogTime.ts'
import { formatDiscountAmount, formatOrderAmount, formatOrderDiscount, itemPricing, itemSale, paymentModeLabel, shippingWarehouses, statusText, type OrderLabels } from '../api/orderDisplay.ts'
import type { OrderDetail } from '../api/orders.ts'

/** 只选取已保存的订单字段。签名链接、会话信息、编辑草稿和其它订单都不进入打印页。 */
export function printFields({ order, buyerAndShipping: buyer, items, amounts, logistics }: OrderDetail, labels: OrderLabels) {
  const money = formatOrderAmount
  return {
    title: '销售订单 · ' + order.orderNo,
    facts: [
      ['下单时间', formatCatalogTime(order.createdAt)],
      ['订单状态', statusText(labels.orderStatus, order.displayStatus)],
      ['支付方式', paymentModeLabel(labels, order.settlementMode, order.termCode, order.creditDays)],
      ['支付状态', statusText(labels.paymentStatus, order.paymentStatus)],
      ['下单用户', buyer?.buyerName], ['俱乐部', buyer?.clubName],
      ['收货人', buyer?.receiverName], ['收货电话', buyer?.receiverPhone],
      ['收货地址', buyer?.shippingAddress], ['发货仓', shippingWarehouses(logistics?.warehouseNames).join('、')],
    ],
    headers: ['商品名称', 'SKU 编码 / 规格', '商品状态', '单价', '数量', '折扣', '小计', '发货仓'],
    rows: items.map(item => {
      // 单价与数量必须成对取自同一成交快照。整箱再列基础件数和单价，赠品、旧单不推算箱规。
      const pricing = itemPricing(item)
      const sale = itemSale(item)
      const unitPrice = money(pricing.unitPrice)
      const quantity = sale ? [pricing.quantity, pricing.note].filter(Boolean).join('\n') : String(item.quantity) + (item.saleUnitName ?? '')
      return [
        (item.itemKind === 'GIFT' ? statusText(labels.itemKind, item.itemKind) + ' · ' : '') + item.productName,
        [item.skuCode, item.skuSpec].filter(Boolean).join(' / '),
        statusText(labels.itemStatus, item.itemStatus),
        !sale ? unitPrice + '\n基础单价' : sale.unit === 'CASE' ? unitPrice + '\n基础 ' + money(item.unitPrice) : unitPrice,
        quantity,
        formatOrderDiscount(item.discountRateBps, labels.discountSource), money(item.subtotal),
        shippingWarehouses(item.warehouseNames).join('、'),
      ]
    }),
    totals: [
      ['商品总额', money(amounts.goodsAmount)], ['优惠金额', formatDiscountAmount(amounts.discountAmount)],
      ['运费', money(amounts.freightAmount)], ['应付金额', money(amounts.payableAmount)],
    ],
  }
}
