import { formatCatalogTime } from '../api/catalogTime.ts'
import { formatOrderAmount, formatOrderDiscount, statusText, type OrderLabels } from '../api/orderDisplay.ts'
import type { OrderDetail } from '../api/orders.ts'

/** 只选取已保存的订单字段。签名链接、会话信息、编辑草稿和其它订单都不进入打印页。 */
export function printFields({ order, buyerAndShipping: buyer, items, amounts }: OrderDetail, labels: OrderLabels) {
  const money = formatOrderAmount
  return {
    title: '销售订单 · ' + order.orderNo,
    facts: [
      ['下单时间', formatCatalogTime(order.createdAt)],
      ['订单状态', statusText(labels.orderStatus, order.displayStatus)],
      ['支付方式', statusText(labels.payMode, order.settlementMode)],
      ['支付状态', statusText(labels.paymentStatus, order.paymentStatus)],
      ['下单用户', buyer?.buyerName], ['俱乐部', buyer?.clubName],
      ['收货人', buyer?.receiverName], ['收货电话', buyer?.receiverPhone], ['收货地址', buyer?.shippingAddress],
    ],
    headers: ['商品名称', 'SKU 编码 / 规格', '商品状态', '单价', '数量', '折扣', '小计'],
    rows: items.map(item => [
      (item.itemKind === 'GIFT' ? statusText(labels.itemKind, item.itemKind) + ' · ' : '') + item.productName,
      [item.skuCode, item.skuSpec].filter(Boolean).join(' / '),
      statusText(labels.itemStatus, item.itemStatus),
      money(item.unitPrice), String(item.quantity) + (item.saleUnitName ?? ''),
      formatOrderDiscount(item.discountRateBps), money(item.subtotal),
    ]),
    totals: [
      ['商品总额', money(amounts.goodsAmount)], ['优惠金额', money(amounts.discountAmount)],
      ['运费', money(amounts.freightAmount)], ['应付金额', money(amounts.payableAmount)],
    ],
  }
}

/** 独立空白框架只渲染文本节点，避免页面内容被解析成 HTML 或带上后台导航和列表。 */
export function printOrder(detail: OrderDetail, labels: OrderLabels) {
  const fields = printFields(detail, labels)
  const frame = document.createElement('iframe')
  frame.title = '订单打印预览'
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0'
  document.body.append(frame)
  try {
    const doc = frame.contentDocument
    const win = frame.contentWindow
    if (!doc || !win) throw new Error('浏览器无法打开订单打印预览')
    doc.title = fields.title
    doc.documentElement.lang = 'zh-CN'
    function add(parent: HTMLElement, tag: string, text = '') {
      const node = parent.ownerDocument.createElement(tag)
      node.textContent = text
      parent.append(node)
      return node
    }
    add(doc.head, 'style', `
      @page { size: A4; margin: 14mm }
      body { font: 13px/1.65 sans-serif; overflow-wrap:anywhere }
      h1 { font-size: 19px }
      dl { display:grid; grid-template-columns: 1fr 1fr; gap:6px }
      dl div { display:flex; gap:10px }
      dt { color:#555; flex-shrink:0 }
      dd { margin:0 }
      table { width:100%; border-collapse:collapse; table-layout:fixed }
      tr, dl div { break-inside:avoid }
      th, td { border:1px solid #aaa; padding:6px; text-align:left; font-size:12px }
      th:first-child,th:nth-child(2) { width:22% }
      dl:last-child { font-weight:bold }
    `)
    const facts = (list: typeof fields.facts) => {
      const dl = add(doc.body, 'dl')
      for (const [label, value] of list) {
        const entry = add(dl, 'div')
        add(entry, 'dt', label ?? '')
        add(entry, 'dd', value || '—')
      }
    }
    add(doc.body, 'h1', fields.title)
    facts(fields.facts)
    const table = add(doc.body, 'table')
    const header = add(add(table, 'thead'), 'tr')
    for (const name of fields.headers) add(header, 'th', name)
    const body = add(table, 'tbody')
    for (const cells of fields.rows) {
      const row = add(body, 'tr')
      for (const text of cells) add(row, 'td', text || '—')
    }
    facts(fields.totals)
    win.print()
  } finally {
    frame.remove()
  }
}
