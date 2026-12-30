import { formatCatalogTime } from '../api/catalogTime.ts'
import type { OrderContract } from '../api/orderSettings'
import type { OrderDetail } from '../api/orders'

function money(value?: number | null) {
  return typeof value === 'number' && Number.isFinite(value) ? '¥' + value.toFixed(2) : undefined
}

function phone(value?: string | null) {
  if (value && /^\d{11}$/.test(value)) return value.slice(0, 3) + '****' + value.slice(-4)
  return value?.includes('*') ? value : undefined
}

/** 仅预览。不得用当前客户资料、授信或提醒配置还原历史值，签署原文和副本不经此函数。 */
export function previewText(body: string, variables: readonly string[] = [], context: {
  days?: number
  remindDays?: number
  orderNo?: string
  archive?: OrderContract
  detail?: OrderDetail
}) {
  const { orderNo, archive, detail, remindDays } = context
  const order = orderNo && detail?.order?.orderNo === orderNo ? detail : undefined
  const signed = orderNo && archive?.orderNo === orderNo ? archive : undefined
  const days = signed?.creditDays ?? order?.order.creditDays ?? context.days
  const buyer = order?.buyerAndShipping
  const items = order?.items?.filter(item => item.itemKind === 'SALE') ?? []
  const quantities = items.length && items.every(i => Number.isSafeInteger(i.quantity) && i.quantity > 0)
  const values = new Map<string, string | null | undefined>([
    ['账期天数', days != null && Number.isInteger(days) && days > 0 ? String(days) : undefined],
    ['提醒天数', !orderNo && !archive && !detail && remindDays != null && Number.isInteger(remindDays)
      && remindDays >= 0 && remindDays <= 30 ? String(remindDays) : undefined],
    ['订单编号', orderNo],
    ['合同编号', signed?.contractNo],
    ['用户姓名', signed?.signerName],
    ['账期到期日', signed?.dueDate],
    ['俱乐部名称', buyer?.clubName],
    ['联系电话', phone(buyer?.receiverPhone)],
    ['收货地址', buyer?.shippingAddress],
    ['订单金额', money(order?.amounts?.goodsAmount)],
    ['应付金额', money(signed?.amount ?? order?.amounts?.payableAmount)],
    ['已收金额', money(order?.amounts?.receivedAmount)],
    ['未付金额', money(order?.amounts?.outstandingAmount)],
    ['商品数量', quantities ? String(items.reduce((sum, i) => sum + i.quantity, 0)) : undefined],
    ['商品明细', quantities && items.every(i => i.productName?.trim())
      ? items.map(i => i.productName + ' × ' + i.quantity).join('；') : undefined],
    ['品类', items.every(i => i.categoryName?.trim()) ? [...new Set(items.map(i => i.categoryName))].join('、') : undefined],
    ['签署时间', signed?.signedAt ? formatCatalogTime(signed.signedAt) : undefined],
    ['签收时间', order?.logistics?.signedAt ? formatCatalogTime(order.logistics.signedAt) : undefined],
    ['自动签收小时', order?.logistics?.autoSignHours != null ? String(order.logistics.autoSignHours) : undefined],
  ])
  const allowed = new Set(variables)
  return body.replace(/\{\{([^{}]+)\}\}/g, (original, key: string) => {
    if (!allowed.has(key)) return original
    return values.get(key)?.trim() || '【' + key + (orderNo ? '暂无可用信息' : '待确认') + '】'
  })
}
