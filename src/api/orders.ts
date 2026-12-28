import { resolveListPage, type PageTurn } from './listPage.ts'
import { query, read, request, saveDownload } from './http.ts'
import type { Action as AfterSaleAction } from './afterSale.ts'
import type { PlanView } from './stockPlans.ts'
import type { Page } from './system.ts'

/** 商城后台查询订单的支付方式。 */
export type SettlementMode = 'CASH' | 'CREDIT'

/** 订单与会员记录共用的开票展示状态，依次为未申请、待开票、已开票。 */
export type InvoiceStatus = 'NOT_APPLIED' | 'PENDING' | 'ISSUED'

/** 历史支付或账期放行阶段，仅兼容旧调用方。 */
export type PaymentStage = 'WAITING' | 'RELEASED'

/** 实际支付状态，与财务收款和履约状态独立。 */
export type OrderPaymentStatus = 'UNPAID' | 'PAID' | 'CANCELED'

/** 订单履约进度依次为待出库、部分出库、待签收、已完成。 */
export type OrderDisplayStatus = 'PENDING_OUTBOUND' | 'PARTIAL_OUTBOUND' | 'PENDING_SIGN' | 'COMPLETED'

/** 明细独立状态依次为待出库、待签收、已签收、待售后、已售后。 */
export type OrderItemStatus = 'PENDING_OUTBOUND' | 'PENDING_SIGN' | 'SIGNED' | 'PENDING_AFTER_SALE' | 'AFTER_SALE_COMPLETED'

/** 订单列表的原型筛选项。空值由调用方省略。 */
export interface OrderFilters {
  /** 订单号、下单俱乐部或采购用户。 */
  keyword?: string
  /** 现金或账期。 */
  settlementMode?: SettlementMode
  /** 实际支付状态，独立于账期放行阶段。 */
  paymentStatus?: OrderPaymentStatus
  /** 订单履约状态，仅接受订单状态字典中的四种编码。 */
  displayStatus?: OrderDisplayStatus
  /** 北京时间自然日，格式为 YYYY-MM-DD。 */
  orderDate?: string
  /** 仅查询当前存在待审核售后单的销售订单。 */
  afterSalePendingReview?: true
  /** 仅供旧调用方按支付或授权阶段查询，后台新页面使用 paymentStatus。 */
  paymentStage?: PaymentStage
}

/** API 按当前筛选和授权范围计算的聚合统计。 */
interface OrderStats {
  /** 全部订单数。 */
  orderCount: number
  /** 折后应付金额，单位为人民币元。 */
  totalPayableAmount: number
  /** 实际待支付订单数，不含已取消。 */
  pendingPaymentOrderCount: number
  /** 实际已支付订单数，账期放行不代表支付。 */
  paidOrderCount: number
  /** 待支付的现金订单数。 */
  waitingCashOrderCount?: number
  /** 待支付的账期订单数。 */
  waitingCreditOrderCount?: number
  /** 已支付的现金订单数。 */
  releasedCashOrderCount?: number
  /** 已支付的账期订单数。 */
  releasedCreditOrderCount?: number
  /** 当前筛选范围内待审核售后单数及去重后的销售订单数。无权或旧服务不返回。 */
  pendingReviewCount?: number | null
  pendingReviewOrderCount?: number | null
}

export interface OrderPage extends Page<OrderSummary> {
  /** 与订单分页使用同一筛选口径的聚合统计。 */
  stats: OrderStats
}

/** 订单列表中展示的受权成交快照。 */
export interface OrderSummary {
  /** 订单业务编号，以字符串交互。 */
  orderNo: string
  /** 本订单待审核的售后单数。 */
  pendingReviewCount?: number | null
  /** 当前订单版本，删除及改价使用该值校验并发变更。 */
  version: number
  /** 下单时点，RFC 3339 UTC。 */
  createdAt: string
  /** 当前俱乐部名称，个人采购为空。 */
  clubName?: string | null
  /** 采购会员当前显示名称。 */
  buyerName?: string | null
  /** 订单首个实购 SKU 和其余实购商品的汇总。 */
  goods: {
    /** 首个实购 SKU 的成交商品名称。 */
    productName?: string | null
    /** 订单实购商品基础件数合计。 */
    quantity: number
    /** 单行使用商品主单位，多行使用汇总件数单位。 */
    unitName?: string | null
    /** 首个实购 SKU 的品类名称。 */
    categoryName?: string | null
    /** 不同实购明细的行数。 */
    lineCount: number
  }
  /** 折前商品金额，单位为人民币元。 */
  goodsAmount: number | null
  /** 下单选择的现金或账期方式。 */
  settlementMode: SettlementMode
  /** 订单已支付、待支付或已取消的状态。 */
  paymentStatus: OrderPaymentStatus
  /** 原单支付状态以外的回款、退款或合同核查提示。 */
  paymentWarning?: string | null
  /** 成交倍率的基点。例如 8000 表示 8 折。 */
  discountRateBps: number | null
  /** 当前订单折扣来源。 */
  discountSource?: string | null
  /** 折后应付金额，单位为人民币元。 */
  payableAmount: number | null
  /** 订单各明细的发货仓名称，包含下单时确定的默认仓。 */
  warehouseNames: string[]
  /** 订单履约状态，尚未放行或已取消时为空。 */
  displayStatus: OrderDisplayStatus | null
  /** 订单开票状态，无有效申请时为未申请。 */
  invoiceStatus?: InvoiceStatus | null
  /** 待支付或授权、已放行。关闭或取消订单可为空。 */
  paymentStage?: PaymentStage | null
  /** 成交时锁定的账期档位。 */
  termCode?: string | null
  /** 成交时锁定的账期天数。 */
  creditDays?: number | null
  /** 账款或合同上的实际到期业务日期，北京时间 YYYY-MM-DD。 */
  dueDate?: string | null
  /** 当前账号对单笔订单可执行的操作，以服务端判断为准。 */
  allowedActions: string[]
}

/** 后台订单状态或操作时间线上经过授权的单个节点。 */
interface OrderNode {
  /** 状态节点或业务操作名称。 */
  title: string
  /** 节点展示用状态编码。 */
  status: string
  /** 实际业务时间，使用 UTC。 */
  occurredAt?: string | null
  /** 业务记录提供的节点摘要。 */
  summary?: string | null
  /** 有记录时显示操作人员名称。 */
  actorName?: string | null
}

/** 详情内按原型展示的订单 SKU 行。 */
interface OrderItem {
  /** 订单实购行或赠品明细 ID，以字符串交互。 */
  orderItemId: string
  /** 可追溯到该明细的图片。 */
  image?: OrderFileReference | null
  /** 下单时冻结的商品名称。 */
  productName: string
  /** 可追溯的商品品类名称。 */
  categoryName?: string | null
  /** 成交商品主档业务编码。 */
  productCode?: string | null
  /** 成交 SKU 业务编码。 */
  skuCode?: string | null
  /** 成交时记录的规格。 */
  skuSpec?: string | null
  /** 交易快照中的每基础单位价格，单位为人民币元。 */
  unitPrice: number | null
  /** 实购或计划赠送的基础单位数量。 */
  quantity: number
  /** 按本行累计，核收完成的退货基础件数。未核实时为空。 */
  returnedQty?: number | null
  /** 已核对换货补发签收的基础件数，缺依据时为空。 */
  exchangedQty?: number | null
  /** 当前可追溯的商品计量单位名称。 */
  saleUnitName?: string | null
  /** 仅完整的实购、赠品成交快照提供，数量与单价同属对应的成交单位。 */
  sale?: {
    unit: 'SINGLE' | 'CASE'
    unitName: string | null
    quantity: number
    unitPrice: number
    packQty?: number
  } | null
  /** 适用的折扣基点，9500 表示 9.5 折。 */
  discountRateBps?: number | null
  /** 该行分摊的优惠金额，单位为人民币元。 */
  discountAmount: number | null
  /** 该行实际应付小计，单位为人民币元。 */
  subtotal: number | null
  /** 可追溯的供应商名称。 */
  supplierNames: string[]
  /** 明细的发货仓名称，未发运时展示下单默认仓。 */
  warehouseNames: string[]
  /** 实购商品 SALE 或随单赠品 GIFT。 */
  itemKind?: string | null
  /** 商品明细的履约或售后状态，无对应状态时为空。 */
  itemStatus?: OrderItemStatus | null
  /** 该商品行相关的售后状态。 */
  afterSaleStatus?: string | null
  /** 唯一关联或本次查询定位的售后单号。 */
  afterSaleNo?: string | null
}

interface OrderDeliveryLeg {
  /** 订单履约节点的配送或运输类型。 */
  legType: string
  /** 有事实记录时提供起点名称。 */
  fromName?: string | null
  /** 有事实记录时提供终点名称。 */
  toName?: string | null
  /** 该配送段的状态名称。 */
  statusName?: string | null
  /** 配送状态字典编码。 */
  status?: string | null
  /** 配送方式编码。 */
  deliveryMethod?: string | null
  /** 承运方名称。 */
  carrierName?: string | null
  /** 配送段对应的运单号码。 */
  trackingNo?: string | null
  /** 记录的发货时点，使用 UTC。 */
  outboundAt?: string | null
  /** 有物流送达事实时提供的时点。 */
  arrivedAt?: string | null
  /** 该批次有效签收的实际时点。 */
  signedAt?: string | null
  /** 配送批次业务编号。 */
  shipmentNo?: string | null
  /** 该批有效签收回执编号，未签收或历史缺号时为空。 */
  acceptanceNo?: string | null
}

export interface OrderAfterSale {
  /** 售后流程原始状态，和订单商品履约状态分开。 */
  workflowStatus?: string | null
  /** 仅来自当前订单和售后单的交接记录。 */
  shipping?: {
    eventType: 'RETURN_SHIP' | 'EXCHANGE_SHIP' | 'EXCHANGE_RECEIPT'
    itemKind?: string | null
    orderItemId?: string | null
    mode?: string | null
    carrier?: string | null
    trackingNo?: string | null
    occurredAt?: string | null
  }[]
  /** 同一张申请按原成交行展示，所有数量均为基础件数。 */
  lines?: {
    itemKind: string
    orderItemId: string
    productName?: string | null
    skuCode?: string | null
    skuSpec?: string | null
    appliedQty?: number | null
    differenceReceivedQty?: number | null
    returnedQty?: number | null
    exchangedQty?: number | null
  }[]
  /** 缺失时仅展示已有摘要，不推断办理权限。 */
  allowedActions?: AfterSaleAction[]
  /** 售后业务编号。 */
  afterSaleNo: string
  /** 申请退换的商品名称。 */
  goods?: string | null
  /** 原售后申请的商品件数。 */
  qty?: number | null
  /** 原售后申请类型。 */
  requestedType?: string | null
  /** 售后单当前主状态。 */
  status: string
  /** 有记录时展示处理阶段。 */
  stage?: string | null
  /** 有记录时展示处理结果。 */
  result?: string | null
  /** 已保存的售后退回运单号。 */
  logistics?: string | null
  /** 可追溯到的关联任务编号。 */
  taskNo?: string | null
}

/** 后端返回的已授权文件引用。未配置下载时 URL 为空。 */
export interface OrderFileReference {
  /** 业务记录关联的对象存储键。 */
  file_key: string
  /** 已授权的可用链接，无法生成时为空。 */
  url: string | null
}

/** 按当前订单和现金规则算出的一个可选销售折扣。 */
export interface SalesDiscountOption {
  /** 折扣基点，9500 表示 9.5 折。 */
  rateBps: number
  /** 当前命中的现金折扣规则编号。 */
  ruleId: string
  /** 现金折扣规则业务编号。 */
  ruleCode: string
  /** 授权规则名称。 */
  ruleName: string
  /** 规则要求的最低折前商品金额，单位为元。 */
  minOrderAmount: number
  /** 按本规则替换当前优惠后的应付金额，单位为元。 */
  previewPayableAmount: number
}

/** 已保存的一次订单销售设置变更，时间按最近优先返回。 */
export interface SalesDiscountHistory {
  /** 当前操作的员工显示名。 */
  operator: string | null
  /** SALES_ADJUST 表示设置销售折扣，SALES_RESTORE 表示恢复原优惠。 */
  action: 'SALES_ADJUST' | 'SALES_RESTORE'
  /** 本次设置时间。 */
  occurredAt: string
  /** 设置前的成交倍率基点。 */
  beforeRateBps: number | null
  /** 设置后的成交倍率基点。 */
  afterRateBps: number | null
  /** 设置前的应付金额，单位为元。 */
  beforePayableAmount: number | null
  /** 设置后的应付金额，单位为元。 */
  afterPayableAmount: number
}

/** 折扣资格由服务端同时核验订单流转状态、匹配规则和员工权限。 */
export interface OrderSalesDiscount {
  /** 当前订单的成交折扣基点。 */
  currentRateBps: number | null
  /** 已保存销售折扣的授权规则编号，恢复原优惠后为空。 */
  savedRuleCode: string | null
  /** 保存当时的规则名称。 */
  savedRuleName: string | null
  /** 最近一次设置时的员工显示名。 */
  savedBy: string | null
  /** 当前折扣设置时间。 */
  savedAt: string | null
  /** 最新五次调整和恢复记录。 */
  history: SalesDiscountHistory[]
  /** 当前可选用规则重新计算应付。 */
  eligible: boolean
  /** 当前可恢复原始报价。 */
  canRestore: boolean
  /** 该订单暂时不能设置折扣的提示。 */
  reason?: string | null
  /** 当前有效且符合订单的候选。 */
  options: SalesDiscountOption[]
  /** 恢复初始报价后的应付预览，接口未提供时为空。 */
  originalPayableAmount?: number | null
}

/** 保存一笔订单的销售特权折扣设置。 */
export interface OrderPriceAdjustment {
  /** 编辑时读取的订单版本。 */
  version: number
  /** 应用规则或恢复最初成交报价。 */
  action: 'APPLY' | 'RESTORE'
  /** 应用折扣时选定的有效规则编号。 */
  ruleId?: string
  /** 应用折扣时选定的折扣基点。 */
  rateBps?: number
  /** 写入订单改价历史的业务说明。 */
  reason?: string
}

/** 保存销售折扣后的价格版本与稳定业务回执。 */
export interface OrderPriceAdjustmentResult {
  /** 本次调整记录的业务 ID。 */
  adjustmentId: string
  /** 当前已生效价格版本。 */
  pricingVersion: number
  /** 更新后的应付金额，单位为元。 */
  payableAmount: number
  /** 更新后的优惠金额，单位为元。 */
  discountAmount: number
  /** 提交后新的订单版本。 */
  version: number
  /** 生效折扣基点，无折扣或缺少历史值时为空。 */
  discountRateBps: number | null
  /** 当前折扣来源，由服务端认定。 */
  discountSource: string
}

/** 仓库按订单返回的备货、缺货与出库进度。 */
export interface OrderFulfillment {
  /** 依次为未接单、等待备货、待出库、部分出库、已出库、已撤销。 */
  stage: 'NOT_STARTED' | 'WAITING_STOCK' | 'READY_TO_SHIP' | 'PARTIAL_SHIPPED' | 'SHIPPED' | 'CANCELLED'
  /** 服务端从 trade_fulfillment_stage 字典解析的名称。 */
  stageLabel: string
  /** 订单商品与随单赠品的仓库任务，数量均按基础件计算。 */
  lines: {
    /** SALE 为实购商品，GIFT 为随单赠品。 */
    itemKind: 'SALE' | 'GIFT'
    /** 对应类型的订单明细标识。 */
    lineId: string
    /** 下单时的商品名称。 */
    productName: string
    /** 商品规格编码。 */
    skuCode: string
    /** 仓库履约任务编号。 */
    taskNo: string
    /** 承接任务的仓库编码。 */
    warehouseCode: string
    /** 承接任务的仓库名称。 */
    warehouseName: string | null
    /** 应发数量。 */
    quantity: number
    /** 当前仍在预占的数量。 */
    reservedQty: number
    /** 当前缺货数量。 */
    shortageQty: number
    /** 累计已发数量。 */
    shippedQty: number
    /** 加急备货单号，未关联或无备货权限时为空。 */
    urgentPlanNo: string | null
    /** 有目标详情权限时才提供计划标识及入口，旧版仅返回编号。 */
    urgentPlanId?: string | null
    urgentPlanView?: PlanView | null
  }[]
}

/** 单笔订单的授权详情及目前可执行操作。 */
export interface OrderDetail {
  /** 订单基础信息、展示状态及操作权限。 */
  order: {
    /** 订单业务编号，以字符串交互。 */
    orderNo: string
    /** 用于保存销售设置的当前订单版本。 */
    version: number
    /** 本次读取时授权且满足状态约束的单笔操作。 */
    allowedActions: string[]
    /** 下单时点，使用 UTC。 */
    createdAt: string
    /** 有来源事实时展示的渠道名称。 */
    sourceName?: string | null
    /** 个人采购或俱乐部采购的显示名称。 */
    orderTypeName?: string | null
    /** 下单主体类型编码。 */
    orderType?: string | null
    /** 订单履约状态，尚未放行或已取消时为空。 */
    displayStatus: OrderDisplayStatus | null
    /** 下单选择的现金或账期方式。 */
    settlementMode: SettlementMode
    /** 下单时的档位编码。 */
    termCode?: string | null
    /** 下单时的账期天数。 */
    creditDays?: number | null
    /** 实际支付状态，与履约阶段分开。 */
    paymentStatus: OrderPaymentStatus
    /** 原单支付状态以外的回款、退款或合同核查提示。 */
    paymentWarning?: string | null
    /** 实际取消或关闭时点，使用 UTC。 */
    closedAt?: string | null
  }
  /** 订单流程与服务节点。 */
  statusNodes: {
    /** 当前交易进度的节点名称。 */
    currentNodeName?: string | null
    /** 下单、放行、配送和签收等实际交易节点。 */
    orderSteps: OrderNode[]
    /** 售后、财务、发票等实际业务节点。 */
    serviceSteps: OrderNode[]
  }
  /** 下单人与成交时的收货信息。 */
  buyerAndShipping: {
    /** 采购会员的显示名。 */
    buyerName?: string | null
    /** 可查时返回脱敏后的下单手机号。 */
    buyerPhone?: string | null
    /** 俱乐部名称，个人采购为空。 */
    clubName?: string | null
    /** 该订单冻结的收货人。 */
    receiverName?: string | null
    /** 该订单冻结的收货号码，以脱敏形式返回。 */
    receiverPhone?: string | null
    /** 有对应记录时显示的会员或采购主体等级。 */
    buyerLevelName?: string | null
    /** 当前采购用户的订单数。 */
    buyerOrderCount?: number | null
    /** 有记录时提供注册来源。 */
    registrationSource?: string | null
    /** 该订单冻结的详细收货地址。 */
    shippingAddress?: string | null
  }
  /** 成交实购物品与随单赠品。 */
  items: OrderItem[]
  /** 订单交易金额与真实款项，单位为人民币元。 */
  amounts: {
    /** 订单商品折前原额。 */
    goodsAmount: number | null
    /** 本单实际优惠金额。 */
    discountAmount: number | null
    /** 独立运费，历史无记录时为空。 */
    freightAmount: number | null
    /** 已核销金额或已证实的现金款项。 */
    receivedAmount?: number | null
    /** 当前订单应付金额。 */
    payableAmount: number | null
    /** 有数据支撑的剩余待收金额。 */
    outstandingAmount?: number | null
  }
  /** 当前订单销售折扣资格和可用选项。 */
  salesDiscount?: OrderSalesDiscount | null
  /** 财务已经登记的应收账款，无关联记录时为空。 */
  receivable?: {
    /** 财务应收业务编号。 */
    receivableNo: string
    /** 当前记录的业务状态编码。 */
    status: string
    /** 初始应收金额，单位为人民币元。 */
    receivableAmount: number
    /** 已核销金额或已证实的现金款项。 */
    receivedAmount: number
    /** 本账款已确认的冲减，不属于现金退款。 */
    adjustedAmount?: number | null
    /** 有数据支撑的剩余待收金额。 */
    outstandingAmount: number
    /** 应收日期或付款期限，以 UTC 时点传递。 */
    dueAt?: string | null
  } | null
  /** 仓库履约进度，未放行或仓库未返回数据时可为空。 */
  fulfillment?: OrderFulfillment | null
  /** 当前可追溯的仓配和签收事实。 */
  logistics?: {
    /** 有对应记录时展示的物流路径名称。 */
    routeName?: string | null
    /** 有对应记录时展示的业务流转单号。 */
    flowNo?: string | null
    /** 签收展示状态。 */
    signStatus?: string | null
    /** 实际签收时点。 */
    signedAt?: string | null
    /** 有对应记录时展示的签收凭证编号。 */
    signatureNo?: string | null
    /** 实际配送批次与其物流、签收节点。 */
    legs: OrderDeliveryLeg[]
    /** 有对应记录时展示的履约任务编号。 */
    taskNo?: string | null
    /** 订单发货仓，未发运时展示下单默认仓。 */
    warehouseNames: string[]
    /** 有对应记录时展示的经办人。 */
    handlerName?: string | null
    /** 有对应规则时展示自动签收等待小时数。 */
    autoSignHours?: number | null
  } | null
  /** 支付、财务确认及退款展示事实。 */
  payment?: {
    /** 核实的实际收款时间，未发生收款或历史记录缺失时为空。 */
    paidAt?: string | null
    /** 实际支付状态，与履约阶段分开。 */
    paymentStatus: OrderPaymentStatus
    /** 读取到的财务确认状态。 */
    financialStatus?: string | null
    /** 应收日期或付款期限，以 UTC 时点传递。 */
    dueAt?: string | null
    /** 已有关联退款的处理状态。 */
    refundStatus?: string | null
    /** 关联退款业务编号。 */
    refundNo?: string | null
    /** 由财务流水核实，未知金额不补零，退款中不扣减净实收。 */
    refundedAmount?: number | null
    refundingAmount?: number | null
    refundAmountUnverified?: boolean
    netReceivedAmount?: number | null
    /** 本单退款记录，最新在前。旧版本可能仅提供最新退款单号和状态。 */
    refunds?: {
      refundNo: string
      afterSaleNo?: string | null
      amount: number
      currency: string
      status: 'SUCCESS' | 'PROCESSING' | 'FAILED' | null
      refundedAt?: string | null
    }[] | null
  } | null
  /** 授权读取的账期合同文件。 */
  contractFile?: OrderFileReference | null
  /** 发票申请和开具展示事实。 */
  invoice?: {
    /** 有效开票申请编号，供有发票原件权限的人员按次读取。 */
    requestNo?: string | null
    /** 当前已开票记录是否存在原件。 */
    hasFile?: boolean
    /** 原票全冲，尚未转入重开申请。 */
    fullyReversed?: boolean
    /** 经财务核实净额为零。 */
    noReissueNeeded?: boolean
    /** 无有效申请为未申请，有效申请待开票，已开有效蓝票为已开票。 */
    status?: InvoiceStatus | null
    /** 订单下有效发票对应的业务来源。 */
    businessType?: 'MERCHANT_ORDER' | null
    /** 开票申请中的销项发票类型。 */
    invoiceType?: string | null
    /** 有效发票的票据方向。 */
    documentType?: string | null
    /** 已有开票申请的申请时点。 */
    appliedAt?: string | null
    /** 对应票据的开具时点。 */
    issuedAt?: string | null
    /** 授权读取的发票预览引用。 */
    previewRef?: OrderFileReference | null
    /** 授权读取的发票下载引用。 */
    downloadRef?: OrderFileReference | null
    /** 有明确依据时提供原因。 */
    blockedReason?: string | null
  } | null
  /** 仅售后查看权限可见，每条对应一条原赠品明细。数量为基础件，缺凭据时为空。 */
  giftReviews?: {
    skuCode: string
    productName: string
    toRecover: number | null
    recovered: number | null
  }[]
  /** 订单已有的售后业务记录。 */
  afterSales: OrderAfterSale[]
  /** 真实订单状态或操作历史。 */
  logs: OrderNode[]
}

const ordersPath = '/api/admin/v1/trade/orders'

export function getOrders(filters: OrderFilters, page: number, size: number, signal?: AbortSignal) {
  return read<OrderPage>(`${ordersPath}?${query({ ...filters, keyword: filters.keyword?.trim(), page, size })}`, signal)
}

/** 计数来自同一次授权查询。缺字段与确实为零须区分，不能用本页行数代替。 */
export function pendingReviews(stats?: OrderStats) {
  const orders = stats?.pendingReviewOrderCount
  const cases = stats?.pendingReviewCount
  if (orders == null || cases == null || !Number.isSafeInteger(orders) || !Number.isSafeInteger(cases)
    || orders < 0 || cases < orders || (orders === 0 && cases !== 0)) return
  return { orders, cases }
}

/** 支付三态互斥。只从同一份授权统计计算，缺项或矛盾时不展示猜测的计数。 */
export function canceledOrderCount(stats?: OrderStats) {
  if (!stats) return
  const { orderCount, pendingPaymentOrderCount, paidOrderCount } = stats
  if (![orderCount, pendingPaymentOrderCount, paidOrderCount].every(n => Number.isSafeInteger(n) && n >= 0)) return
  const canceled = orderCount - pendingPaymentOrderCount - paidOrderCount
  return canceled >= 0 ? canceled : undefined
}

type PaymentTab = { mode?: SettlementMode; paymentStatus?: OrderPaymentStatus }

/** 基础筛选与支付页签取交集。冲突页签不可选，不能静默覆盖已查询的支付条件。 */
export function orderTabMatches(filters: OrderFilters, tab: PaymentTab) {
  return (!tab.mode || !filters.settlementMode || tab.mode === filters.settlementMode)
    && (!tab.paymentStatus || !filters.paymentStatus || tab.paymentStatus === filters.paymentStatus)
}

/** 底部页码只影响明细。六个页签共用未叠加当前分组的统计，不按标签逐个请求。 */
export async function getOrderList(filters: OrderFilters, tab: PaymentTab, page: number, signal?: AbortSignal, turn?: PageTurn) {
  if (!orderTabMatches(filters, tab)) throw new Error('当前筛选条件与支付分组不一致，请重新查询。')
  const size = 10
  const query = { ...filters, settlementMode: tab.mode ?? filters.settlementMode, paymentStatus: tab.paymentStatus ?? filters.paymentStatus }
  const narrowed = query.settlementMode !== filters.settlementMode || query.paymentStatus !== filters.paymentStatus
  const [result, initialBase] = await Promise.all([getOrders(query, page, size, signal), narrowed ? getOrders(filters, 1, 1, signal) : null])
  signal?.throwIfAborted()
  // 触发变化的那一页可能与补查首页条数再次不同。重查时舍弃先前并行读到的分组计数。
  const restarted = !!turn && result.total !== turn.total
  const [current, base] = await Promise.all([
    resolveListPage(page, result, target => getOrders(query, target, size, signal), turn),
    restarted && narrowed ? getOrders(filters, 1, 1, signal) : initialBase,
  ])
  if (query.afterSalePendingReview && [current, base].some(page => page && (
    pendingReviews(page.stats)?.orders !== page.total ||
    page.items.some(row => !Number.isSafeInteger(row.pendingReviewCount) || (row.pendingReviewCount ?? 0) <= 0)
  ))) {
    throw new Error('暂时无法核对售后待审核范围，请重试或重置筛选。')
  }
  return { result: current, query, tabStats: base?.stats ?? current.stats, restarted }
}

/** 顶部为授权范围全量，页签按基础条件，列表再叠加支付分组。仅同一查询的稳定翻页复用顶部。 */
export async function getOrderView(
  filters: OrderFilters, tab: PaymentTab, page: number, signal: AbortSignal,
  turn?: PageTurn, previous?: OrderStats | null,
) {
  const filtered = Object.values(filters).some(Boolean)
  const cached = filtered && turn ? previous : null
  const [view, full] = await Promise.all([
    getOrderList(filters, tab, page, signal, turn),
    filtered && !cached ? getOrders({}, 1, 1, signal) : null,
  ])
  signal.throwIfAborted()
  // 翻页时发现增删，等原条件首页恢复后再查全量。失败时整次查询报错，重试不沿用旧统计。
  const overview = cached && view.restarted
    ? (await getOrders({}, 1, 1, signal)).stats
    : full?.stats ?? cached ?? view.tabStats
  return { ...view, overview }
}

export function getOrder(orderNo: string, signal?: AbortSignal, focusAfterSaleNo?: string) {
  const params = query({ focusAfterSaleNo })
  return read<OrderDetail>(`${ordersPath}/${encodeURIComponent(orderNo)}${params ? `?${params}` : ''}`, signal)
}

export async function exportOrders(filters: OrderFilters = {}, orderNo?: string) {
  const params = query({ ...filters, keyword: filters.keyword?.trim(), orderNo })
  const response = await request(`${ordersPath}/export${params ? `?${params}` : ''}`)
  const type = response.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase()
  const file = await response.blob()
  // 订单工作簿为 XLSX（ZIP），避免把空响应或网关错误内容保存为 Excel。
  if (type !== 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      || await file.slice(0, 4).text() !== 'PK\x03\x04') {
    throw new Error('未收到有效的订单 Excel 文件，请重新导出。')
  }
  saveDownload(file, orderNo ? `订单明细-${orderNo}.xlsx` : '订单列表.xlsx')
}

export async function saveOrderPrice(orderNo: string, body: OrderPriceAdjustment, key: string) {
  const response = await request(`${ordersPath}/${encodeURIComponent(orderNo)}/price-adjustments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(body),
  })
  return response.json() as Promise<OrderPriceAdjustmentResult>
}

export function deleteOrder(orderNo: string, version: number, key: string) {
  return request(`${ordersPath}/${encodeURIComponent(orderNo)}?${query({ version })}`, {
    method: 'DELETE',
    headers: { 'Idempotency-Key': key },
  })
}
