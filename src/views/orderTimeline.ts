import { formatCatalogTime } from '../api/catalogTime.ts'
import { afterSaleLines, paymentModeLabel, statusText, type OrderLabels } from '../api/orderDisplay.ts'
import type { OrderDetail } from '../api/orders.ts'

interface Step {
  title: string
  status: 'DONE' | 'CURRENT' | 'PROCESSING' | 'WAITING' | 'REJECTED' | 'BLOCKED'
  summary: string
  badge?: string
}

const summary = (...parts: (string | undefined | null)[]) => parts.filter(p => p && p !== '—').join(' · ') || '—'

/** 顶部固定四步使用交易事实，详细状态变动仍按日志展示。签约不等于回款，调拨不等于客户发运。 */
export function orderTimelineGroups(detail: OrderDetail, labels: OrderLabels, focusNo?: string) {
  const { order, logistics, invoice, afterSales = [] } = detail
  const paid = order.paymentStatus === 'PAID'
  const canceled = order.paymentStatus === 'CANCELED' || !!order.closedAt
  const credit = order.settlementMode === 'CREDIT'
  const shipments = (logistics?.legs ?? []).filter(leg => leg.legType === 'CUSTOMER_DELIVERY' && leg.outboundAt)
  const delivery = shipments.map(leg => summary(
    statusText(labels.deliveryMethod, leg.deliveryMethod), leg.carrierName, leg.trackingNo, formatCatalogTime(leg.outboundAt),
  ))
  const partial = order.displayStatus === 'PARTIAL_OUTBOUND'
  const received = logistics?.signStatus === 'SIGNED' || order.displayStatus === 'COMPLETED'
  const shipped = received || order.displayStatus === 'PENDING_SIGN'
  const steps: Step[] = [
    { title: '已下单', status: 'DONE', summary: formatCatalogTime(order.createdAt) },
    { title: '支付状态', status: paid ? 'DONE' : canceled ? 'REJECTED' : 'WAITING',
      summary: summary(paymentModeLabel(labels, order.settlementMode, order.termCode, order.creditDays),
        statusText(labels.paymentStatus, order.paymentStatus), paid ? formatCatalogTime(detail.payment?.paidAt) : null, order.paymentWarning) },
    { title: '商品出库', status: shipped ? 'DONE' : partial || delivery.length ? 'PROCESSING' : 'WAITING',
      summary: summary(partial ? statusText(labels.orderStatus, order.displayStatus) : null,
        delivery.join('；') || (shipped ? '未留存出库时间' : canceled ? '—' : !paid && !credit ? '支付后出库' : '待出库')) },
    { title: '签收时间', status: received ? 'DONE' : 'WAITING',
      summary: logistics?.signedAt ? formatCatalogTime(logistics.signedAt) : received ? '未留存签收时间' : canceled ? '—' : '等待签收回传' },
  ]
  if (!canceled) {
    const current = steps.find(step => step.status === 'WAITING' || step.status === 'PROCESSING')
    if (current?.status === 'WAITING') {
      current.status = 'CURRENT'
      current.badge = '当前节点'
    }
  }

  const services: Step[] = []
  const pending = afterSales.find(row => row.stage === 'PENDING')
  const sale = afterSales.find(row => row.afterSaleNo === focusNo) ?? pending ?? afterSales[0]
  if (sale) {
    const rejected = ['REJECTED', 'CANCELLED'].includes(sale.status)
    const done = sale.status === 'COMPLETED' || sale.stage === 'DONE'
    services.push({ title: '售后状态', status: rejected ? 'REJECTED' : done ? 'DONE' : 'PROCESSING',
      badge: statusText(labels.afterSaleStatus, sale.status),
      summary: summary(statusText(labels.afterSaleStage, sale.stage), statusText(labels.afterSaleResult, sale.result),
        sale.lines?.length || sale.goods ? afterSaleLines(sale).join('；') : sale.afterSaleNo,
        afterSales.length > 1 ? '共 ' + afterSales.length + ' 笔' : null) })
  }
  const issued = invoice?.status === 'ISSUED'
  const applying = invoice?.status === 'PENDING'
  const blockedReason = !issued && invoice?.blockedReason?.trim()
  const blocked = !!blockedReason
  if (issued || applying || (received && pending && blocked)) {
    services.push({ title: '开票状态', status: issued ? 'DONE' : blocked ? 'BLOCKED' : applying ? 'PROCESSING' : 'WAITING',
      badge: blocked ? '暂缓' : statusText(labels.invoiceStatus, invoice?.status),
      summary: blockedReason || summary(issued ? formatCatalogTime(invoice?.issuedAt)
        : applying ? formatCatalogTime(invoice?.appliedAt) : null, invoice?.requestNo, statusText(labels.invoiceStatus, invoice?.status)) })
  }
  return [
    { label: '订单状态', steps, service: false },
    { label: sale ? services.length > 1 ? '售后与发票' : '售后处理' : '发票服务', steps: services, service: true },
  ].filter(group => group.steps.length)
}
