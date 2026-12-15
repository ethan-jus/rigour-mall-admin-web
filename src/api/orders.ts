import { query, read } from './http.ts'
import type { Page } from './system.ts'

/** 商城后台查询订单的支付方式。 */
export type SettlementMode = 'CASH' | 'CREDIT'

/** 支付或账期授权阶段，用于订单列表页签。 */
export type PaymentStage = 'WAITING' | 'RELEASED'

/** 实际支付状态，与财务收款和履约状态独立。 */
export type OrderPaymentStatus = 'UNPAID' | 'PAID' | 'CANCELED'

/** 订单列表的原型筛选项。空值由调用方省略。 */
export interface OrderFilters {
  /** 订单号、下单俱乐部或采购用户。 */
  keyword?: string
  /** 现金或账期。 */
  settlementMode?: SettlementMode
  /** 当前后台展示状态。 */
  displayStatus?: string
  /** 北京时间自然日，格式为 YYYY-MM-DD。 */
  orderDate?: string
  /** 页签选定的支付或授权阶段。 */
  paymentStage?: PaymentStage
}

/** API 按当前筛选和授权范围计算的聚合统计。 */
interface OrderStats {
  /** 全部订单数。 */
  orderCount: number
  /** 折后应付金额，单位为人民币元。 */
  totalPayableAmount: number
  /** 待现金支付或待账期授权的订单数。 */
  pendingPaymentOrderCount: number
  /** 已现金支付或已完成账期授权的订单数。 */
  paidOrderCount: number
}

export interface OrderPage extends Page<OrderSummary> {
  stats: OrderStats
}

/** 订单列表中展示的受权成交快照。 */
export interface OrderSummary {
  orderNo: string
  /** 下单时点，RFC 3339 UTC。 */
  createdAt: string
  clubName?: string | null
  buyerName?: string | null
  goods: {
    productName?: string | null
    quantity: number
    categoryName?: string | null
    lineCount: number
  }
  goodsAmount: number | null
  settlementMode: SettlementMode
  paymentStatus: OrderPaymentStatus
  /** 成交倍率的基点。例如 8000 表示 8 折。 */
  discountRateBps: number | null
  discountSource?: string | null
  payableAmount: number | null
  warehouseNames: string[]
  displayStatus: string
  invoiceStatus?: string | null
  /** 待支付或授权、已放行。关闭或取消订单可为空。 */
  paymentStage?: PaymentStage | null
  /** 当前账号对单笔订单可执行的操作，以服务端判断为准。 */
  allowedActions: string[]
}

/** 后台订单状态或操作时间线上经过授权的单个节点。 */
interface OrderNode {
  title: string
  status: string
  occurredAt?: string | null
  summary?: string | null
  actorName?: string | null
}

/** 详情内按原型展示的订单 SKU 行。 */
interface OrderItem {
  orderItemId: string
  image?: OrderFileReference | null
  productName: string
  categoryName?: string | null
  productCode?: string | null
  skuCode?: string | null
  skuSpec?: string | null
  unitPrice: number | null
  quantity: number
  saleUnitName?: string | null
  discountRateBps?: number | null
  discountAmount: number | null
  subtotal: number | null
  supplierNames: string[]
  warehouseNames: string[]
  itemKind?: string | null
  itemStatus?: string | null
  afterSaleStatus?: string | null
}

interface OrderDeliveryLeg {
  legType: string
  fromName?: string | null
  toName?: string | null
  statusName?: string | null
  deliveryMethod?: string | null
  carrierName?: string | null
  trackingNo?: string | null
  outboundAt?: string | null
  arrivedAt?: string | null
  signedAt?: string | null
  shipmentNo?: string | null
}

interface OrderAfterSale {
  afterSaleNo: string
  goods?: string | null
  qty?: number | null
  requestedType?: string | null
  status: string
  stage?: string | null
  result?: string | null
  /** 已保存的售后退回运单号。 */
  logistics?: string | null
  taskNo?: string | null
}

/** 后端返回的已授权文件引用。未配置下载时 URL 为空。 */
interface OrderFileReference {
  file_key: string
  url: string | null
}

/** 单笔订单的只读详情。各模块只展示服务端已经返回的业务事实。 */
export interface OrderDetail {
  order: {
    orderNo: string
    createdAt: string
    sourceName?: string | null
    orderTypeName?: string | null
    displayStatus: string
    settlementMode: SettlementMode
    paymentStatus: OrderPaymentStatus
    closedAt?: string | null
  }
  statusNodes: {
    currentNodeName?: string | null
    orderSteps: OrderNode[]
    serviceSteps: OrderNode[]
  }
  buyerAndShipping: {
    buyerName?: string | null
    buyerPhone?: string | null
    clubName?: string | null
    receiverName?: string | null
    receiverPhone?: string | null
    buyerLevelName?: string | null
    buyerOrderCount?: number | null
    registrationSource?: string | null
    shippingAddress?: string | null
  }
  items: OrderItem[]
  amounts: {
    goodsAmount: number | null
    discountAmount: number | null
    freightAmount: number | null
    receivedAmount?: number | null
    payableAmount: number | null
    outstandingAmount?: number | null
  }
  logistics?: {
    routeName?: string | null
    flowNo?: string | null
    signStatus?: string | null
    signedAt?: string | null
    signatureNo?: string | null
    legs: OrderDeliveryLeg[]
    taskNo?: string | null
    warehouseNames: string[]
    handlerName?: string | null
    autoSignHours?: number | null
  } | null
  payment?: {
    paymentStatus: OrderPaymentStatus
    financialStatus?: string | null
    dueAt?: string | null
    refundStatus?: string | null
    refundNo?: string | null
  } | null
  /** 授权读取的账期合同文件。 */
  contractFile?: OrderFileReference | null
  invoice?: {
    status: string
    appliedAt?: string | null
    issuedAt?: string | null
    previewRef?: OrderFileReference | null
    downloadRef?: OrderFileReference | null
    blockedReason?: string | null
  } | null
  afterSales: OrderAfterSale[]
  logs: OrderNode[]
}

const ordersPath = '/api/admin/v1/trade/orders'

export function getOrders(filters: OrderFilters, page: number, size: number) {
  return read<OrderPage>(`${ordersPath}?${query({ ...filters, keyword: filters.keyword?.trim(), page, size })}`)
}

export function getOrder(orderNo: string) {
  return read<OrderDetail>(`${ordersPath}/${encodeURIComponent(orderNo)}`)
}
