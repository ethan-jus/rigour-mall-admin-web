import { RowError } from '../api/rowError.ts'
import { downloadCsv, downloadFile, mutate, query, read, request } from './http.ts'
import type { Sku } from './supply.ts'
import type { Page } from './system.ts'
import { warehouses } from './warehouses.ts'

export interface Balance {
  skuId: string
  availableQty: number
  reservedQty: number
  inTransitQty: number
  safetyStockQty: number
  version: number
}

export interface ReceiptLine {
  skuId: string
  inputUnit: 'PIECE' | 'BOX'
  inputQty: number
  packQty: number
}

export interface Lot extends ReceiptLine {
  id: string
  sourceItemId: string | null
  sourceType: string
  sourceNo: string
  receivedAt: string
  originalQty: number
  remainingQty: number
  version: number
}

export interface LotSource {
  sourceNo: string
  sourceType: string
  planNo?: string | null
  deliveryNo?: string | null
  receiptNo?: string | null
  transferNo?: string | null
  sourceLotId?: string | null
  fromName?: string | null
  toName?: string | null
  address?: string | null
  carrierName?: string | null
  trackingNo?: string | null
  dispatchedAt?: string | null
  shippedOn?: string | null
  receivedAt?: string | null
  operatorName?: string | null
  reason?: string | null
  photoKeys: string[]
}

export interface Entry {
  sourcePlanNo?: string | null
  operatorName: string | null
  skuId: string
  lotId: string | null
  bizType: string
  bizNo: string
  deltaAvailable: number
  deltaReserved: number
  deltaInTransit: number
  afterAvailable: number
  afterReserved: number | null
  afterInTransit: number | null
  occurredAt: string
  reason: string | null
}

interface Count {
  qualifiedQty: number
  damagedQty: number
  rejectedQty: number
  shortQty: number
}
export interface Inspection extends Count {
  itemId: string
  reason: string
}
export interface TransferItem extends Count {
  id: string
  lotId: string
  skuId: string
  shippedQty: number
  packQty: number | null
}

export interface Dispatch {
  phoneTail?: string
  targetWarehouseId: string
  carrierName: string
  trackingNo: string
  photoKeys: string[]
  items: { lotId: string; version: number; qty: number }[]
}

export interface Transfer {
  id: string
  transferNo: string
  fromWarehouseId: string
  fromName: string
  toWarehouseId: string
  toName: string
  address: string
  carrierName: string
  trackingNo: string
  dispatchedAt: string
  status: 'IN_TRANSIT' | 'PARTIAL_RECEIVED' | 'RECEIVED'
  version: number
  photoKeys: string[]
  items: TransferItem[]
  receipts: { receiptNo: string; receivedAt: string; photoKeys: string[]; items: Inspection[] }[]
}

export interface PurchaseTransit {
  skuId: string
  planNo: string
  deliveryNo: string
  carrierName: string | null
  trackingNo: string | null
  shippedOn: string | null
  shippedQty: number
  inspectedQty: number
}

export interface Inventory {
  purchaseTransit?: PurchaseTransit[]
  skus: Sku[]
  balances: Balance[]
  lots: Lot[]
  ledger: Entry[]
  transfers: Transfer[]
  activities: StockActivity[]
}

export const activityStatus = {
  PENDING: '待出库', SHIPPED: '已出库待签收', UNVERIFIED: '待核实', SIGNED: '待核实',
  INVOICE: '申请发票', AFTERSALE: '待售后', RETURNED: '已售后',
} as const

export interface StockActivity {
  afterSale?: import('./afterSale.ts').StockSale | null
  applicableQty?: number | null
  signedQty?: number | null
  orderNo?: string | null
  lineId?: string | null
  itemKind?: 'SALE' | 'GIFT' | null
  taskLine?: {
    skuCode: string
    productName: string
    quantity: number
    reservedQty: number
    shortageQty: number
    shippedQty: number
    taskAvailable: boolean
  } | null
  carrierName?: string | null
  shippedAt?: string | null
  status: keyof typeof activityStatus
  no: string
  skuId: string | null
  qty: number | null
  trackingNo: string | null
  occurredAt: string | null
}

// 旧接口的 SIGNED 也可能由物流状态推断，只有对应行的有效签收数量才是依据。
export function hasReceipt(activity: StockActivity) {
  return ['SIGNED', 'UNVERIFIED', 'SHIPPED'].includes(activity.status) &&
    activity.signedQty != null && Number.isInteger(activity.signedQty) && activity.signedQty > 0 &&
    (activity.qty == null || activity.signedQty <= activity.qty)
}

export function needsVerification(activity: StockActivity) {
  return !hasReceipt(activity) && (activity.status === 'UNVERIFIED' || activity.status === 'SIGNED')
}

export function activityLabel(activity: StockActivity) {
  return hasReceipt(activity) ? '已签收' : activityStatus[activity.status]
}

export function applicable(activity: StockActivity) {
  return hasReceipt(activity) && !!activity.orderNo && !!activity.no && !!activity.lineId &&
    Number.isInteger(activity.applicableQty) && (activity.applicableQty ?? 0) > 0 &&
    (activity.applicableQty ?? 0) <= (activity.signedQty ?? 0)
}

export function quantityLabel(activity: StockActivity) {
  switch (activity.status) {
    case 'PENDING': return '需求'
    case 'SHIPPED':
    case 'UNVERIFIED':
    case 'SIGNED': return '实发'
    case 'AFTERSALE': return '申请数量'
    case 'RETURNED': return '已回仓'
    case 'INVOICE': return ''
  }
}

export function currentPrice(sku?: Sku) {
  if (sku?.salePrice == null) return '—'
  const price = '¥' + sku.salePrice
  if (sku.saleUnitMode === 'SINGLE') return price + '/件'
  if (sku.saleUnitMode === 'CASE') return price + '/箱' + (sku.saleUnitQty ? '（' + sku.saleUnitQty + ' 件）' : '')
  return price
}

export type StockRow = {
  status: string
  skuId: string | null
  qty: number | null
  lot?: Lot
  activity?: StockActivity
  exchangeReserved?: number
}

const compareId = new Intl.Collator('en', { numeric: true }).compare

function newestFirst(a: StockRow, b: StockRow) {
  const left = a.lot?.receivedAt ?? a.activity?.occurredAt
  const right = b.lot?.receivedAt ?? b.activity?.occurredAt
  if (!left || !right) return Number(!!right) - Number(!!left)
  const delta = Date.parse(right) - Date.parse(left)
  if (delta) return delta
  // Date.parse 只保留毫秒，数据库时间精确到微秒。
  const fraction = (stamp: string) => Number(stamp.match(/\.\d+/)?.[0] ?? 0)
  const precision = fraction(right) - fraction(left)
  if (precision) return precision
  return compareId(b.lot?.id ?? b.activity?.lineId ?? '', a.lot?.id ?? a.activity?.lineId ?? '')
}

export function inventoryRows(data: Inventory): StockRow[] {
  const lots = data.lots.map((lot) => ({
    status: lot.remainingQty ? '在库' : '已出清', skuId: lot.skuId, qty: lot.remainingQty, lot,
  }))
  // 同一售后单可能分行、分批次预占。只展示当前仓实际的换货流水净额，不能从待补发状态推断。
  const exchanges = new Map<string, number>()
  for (const entry of data.ledger ?? []) {
    if (entry.bizType !== 'EXCHANGE_RESERVE' && entry.bizType !== 'EXCHANGE_DEDUCT') continue
    const key = entry.skuId + ':' + entry.bizNo
    exchanges.set(key, (exchanges.get(key) ?? 0) + entry.deltaReserved)
  }
  // 发票按申请单展示，不计入仓库的任何明细和徽标。
  const activities = data.activities.filter(row => row.status !== 'INVOICE').map((activity) => ({
    status: (activity.status === 'SHIPPED' || needsVerification(activity)) && !hasReceipt(activity) ? '待签收' : activityLabel(activity),
    skuId: activity.skuId, qty: activity.taskLine?.quantity ?? activity.qty, activity,
    exchangeReserved: activity.status === 'AFTERSALE' && activity.skuId && activity.lineId
      ? exchanges.get(activity.skuId + ':' + activity.no + '-' + activity.lineId) : undefined,
  }))
  return [...lots, ...activities].sort(newestFirst)
}

export function visibleStock(rows: StockRow[], phase: string) {
  if (phase === 'unverified') return rows.filter(row => row.activity && needsVerification(row.activity))
  if (phase === 'shortage' || phase === 'reserved') {
    const key = phase === 'shortage' ? 'shortageQty' : 'reservedQty'
    return rows.filter(row => row.activity?.status === 'PENDING' && (row.activity.taskLine?.[key] ?? 0) > 0 ||
      phase === 'reserved' && (row.exchangeReserved ?? 0) > 0)
  }
  return rows.filter(row => row.status !== '已出清' &&
    (!phase || row.activity?.status === phase && !(phase === 'SHIPPED' && hasReceipt(row.activity))))
}

export function pendingTaskCount(rows: StockRow[]) {
  const numbers = rows.flatMap(({ activity }) => activity?.status === 'PENDING' ? [activity.no] : [])
  return new Set(numbers).size
}

export function receiptSummary(activities: StockActivity[]) {
  let verified = 0
  let unverified = 0
  for (const row of activities) {
    if (hasReceipt(row)) verified += row.signedQty ?? 0
    else if (needsVerification(row)) unverified++
  }
  return { verified, unverified }
}

// 售后、发票与签收可能关联同一件商品。总件数只统计在库实物和已发出的商品。
export function inventoryTotals(data: Inventory, receipts = receiptSummary(data.activities)) {
  const stored = data.balances.reduce((n, b) => n + b.availableQty + b.reservedQty, 0)
  function sum(...statuses: StockActivity['status'][]) {
    let count = 0
    for (const row of data.activities) {
      if (!statuses.includes(row.status)) continue
      if (row.qty == null) return undefined
      count += row.qty
    }
    return count
  }
  const sold = receipts.unverified ? undefined : receipts.verified
  const shipped = sum('SHIPPED', 'UNVERIFIED', 'SIGNED')
  return { stored, sold, returned: sum('RETURNED'), total: shipped == null ? undefined : stored + shipped }
}

const path = (id: string) => warehouses + '/' + encodeURIComponent(id)
const transferPath = (id: string) => warehouses + '/transfers/' + encodeURIComponent(id)
export const getInventory = (id: string) => read<Inventory>(path(id) + '/inventory')

export interface FulfillmentTask {
  taskNo: string
  orderNo: string
  version: number
  stage: 'WAITING_STOCK' | 'READY_TO_SHIP' | 'SHIPPED'
  canShip: boolean
  blockedReason: string | null
  canAccept: boolean
  acceptanceBlockedReason: string | null
  tradeReceiptStatus?: 'ACCEPTED' | 'EXCEPTION' | null
  acceptanceNo: string | null
  acceptedAt: string | null
  proofKeys: string[]
  shipmentNo: string | null
  carrierName: string | null
  trackingNo: string | null
  shippedAt: string | null
  lines: {
    itemKind: 'SALE' | 'GIFT'
    lineId: string
    skuCode: string
    productName: string
    quantity: number
    reservedQty: number
    shortageQty: number
    shippedQty: number
    batchShippedQty?: number | null
    acceptedQty: number | null
    rejectedQty: number | null
    urgentPlanNo: string | null
  }[]
}

const taskPath = (id: string) => path(id) + '/fulfillment-tasks'
export type TaskTarget = { taskNo?: string; shipmentNo?: string }

export function taskTarget(row: StockActivity): TaskTarget | undefined {
  if (!row.no) return
  if (row.status === 'PENDING' && (row.taskLine?.taskAvailable || !row.orderNo)) return { taskNo: row.no }
  if (row.status === 'SHIPPED' || hasReceipt(row) || needsVerification(row)) return { shipmentNo: row.no }
}

// 接口的 shippedQty 是任务累计。已出库的列表、登记、回执统一使用所选批次的实发，保留原任务行需求和缺口。
function forShipment(task: FulfillmentTask): FulfillmentTask {
  if (task.stage !== 'SHIPPED') return task
  const lines: FulfillmentTask['lines'] = []
  for (const line of task.lines) {
    const qty = line.batchShippedQty
    if (qty == null || !Number.isSafeInteger(qty) || qty < 0 || qty > line.shippedQty) {
      lines.length = 0
      break
    }
    if (qty > 0) lines.push({ ...line, shippedQty: qty })
  }
  if (!lines.length) {
    return { ...task, lines, canAccept: false, acceptanceBlockedReason: '本批实发数量待核实，请刷新后核对配送明细' }
  }
  return { ...task, lines }
}

export async function listFulfillmentTasks(
  id: string, page: number, keyword: string, options: TaskTarget & { stage?: string; size?: number } = {},
) {
  const { size = 20, stage, taskNo, shipmentNo } = options
  const params = query({ page, size, keyword, stage, taskNo, shipmentNo })
  const result = await read<Page<FulfillmentTask>>(taskPath(id) + '?' + params)
  // 旧服务可能忽略精确参数。不能将相似或无关单据当作当前任务办理。
  if (taskNo || shipmentNo) {
    const { items, total } = result
    const split = taskNo && !shipmentNo && total > 1
    const invalid = split
      ? items.some(row => row.stage !== 'SHIPPED' || !row.shipmentNo) ||
        new Set(items.map(row => row.shipmentNo)).size !== items.length ||
        items.length !== Math.max(0, Math.min(result.size, total - (page - 1) * result.size))
      : total > 1 || items.length !== total
    if (invalid || items.some(row => (taskNo && row.taskNo !== taskNo) || (shipmentNo && row.shipmentNo !== shipmentNo))) {
      throw new Error('无法精确定位本仓任务，请刷新或重置后核对单号')
    }
  }
  return { ...result, items: result.items.map(forShipment) }
}

// 任务按仓整批出库，订单、明细、数量、操作人均由服务端核定。
export async function shipTask(
  id: string, task: FulfillmentTask, requestKey: string, carrierName: string, trackingNo: string, phoneTail?: string,
): Promise<{ shipmentNo: string }> {
  if (!task.canShip || task.stage !== 'READY_TO_SHIP') throw new Error('任务不可出库，请刷新后核对')
  if (!carrierName.trim() || !trackingNo.trim()) throw new Error('请填写承运商和运单号')
  const response = await mutate(taskPath(id) + '/' + encodeURIComponent(task.taskNo) + '/shipments', 'POST', {
    requestKey, version: task.version, carrierName: carrierName.trim(), trackingNo: trackingNo.trim(), phoneTail,
  })
  const result = await response.json()
  if (typeof result?.shipmentNo !== 'string' || !result.shipmentNo.trim()) throw new Error('出库响应缺少配送批次号')
  return result
}

export interface CustomerAcceptance {
  requestKey: string
  version: number
  shipmentNo: string
  acceptedAt: string
  proofKeys: string[]
  lines: { itemKind: 'SALE' | 'GIFT'; lineId: string; acceptedQty: number; rejectedQty: number }[]
}

export async function acceptTask(id: string, taskNo: string, body: CustomerAcceptance): Promise<{ acceptanceNo: string }> {
  const response = await mutate(taskPath(id) + '/' + encodeURIComponent(taskNo) + '/acceptances', 'POST', body)
  const result = await response.json()
  if (typeof result?.acceptanceNo !== 'string' || !result.acceptanceNo.trim()) throw new Error('签收响应缺少登记单号')
  return result
}

export const getLotSource = (warehouseId: string, lotId: string) =>
  read<LotSource>(path(warehouseId) + '/lots/' + encodeURIComponent(lotId) + '/source')
export const exportInventory = (id: string) => downloadCsv(path(id) + '/export', '库存台账.csv')
export const exportLedger = (id: string, filters: Record<string, string | boolean>) =>
  downloadCsv(path(id) + '/ledger/export?' + query(filters), '库存流水.csv')
const checklistPath = (warehouseId: string, transfer?: Transfer) => transfer
  ? transferPath(transfer.id) + '/export?' + query({ warehouseId })
  : path(warehouseId) + '/checklist/export'
export const exportPending = (id: string) =>
  downloadCsv(checklistPath(id), '本仓全部待收核货清单.csv')
export const exportChecklist = (warehouseId: string, transfer: Transfer) =>
  downloadCsv(checklistPath(warehouseId, transfer), '核货清单-' + transfer.transferNo + '.csv')

export const downloadReceiptTemplate = (id: string) =>
  downloadFile(path(id) + '/receipts/template', '入库商品模板.xlsx')

export type ReceiptPreview = Pick<ReceiptLine, 'inputUnit' | 'inputQty'> & { sku: Sku }
// 仅比较本次预览的行。相同 SKU 不同单位或数量仍可分别入库。
export function duplicateReceiptRows(rows: ReceiptPreview[]) {
  const seen = new Set<string>()
  const duplicates = new Set<number>()
  rows.forEach(({ sku, inputUnit, inputQty }, i) => {
    const key = [sku.id, inputUnit, inputQty].join('/')
    if (seen.has(key)) duplicates.add(i)
    else seen.add(key)
  })
  return duplicates
}

export async function previewReceipt(id: string, file: File): Promise<ReceiptPreview[]> {
  if (!/\.(xlsx?|csv)$/i.test(file.name)) throw new Error('请选择 XLSX、XLS 或 CSV 文件')
  if (!file.size || file.size > 1024 * 1024) throw new Error('文件不能为空或超过 1 MB')
  const body = new FormData()
  body.append('file', file)
  return (await request(path(id) + '/receipts/preview', { method: 'POST', body })).json()
}

export const receiveStock = (id: string, requestKey: string, items: ReceiptLine[], reason: string) =>
  mutate(path(id) + '/receipts', 'POST', { requestKey, items, reason })

export const adjustLot = (id: string, requestKey: string, lot: Lot, deltaQty: number, reason: string) =>
  mutate(path(id) + '/adjustments', 'POST', { requestKey, lotId: lot.id, version: lot.version, deltaQty, reason })

export const sendTransfer = (id: string, requestKey: string, transfer: Dispatch) =>
  mutate(path(id) + '/transfers', 'POST', { requestKey, ...transfer })

export const inspected = (row: Count) =>
  Number(row.qualifiedQty) + Number(row.damagedQty) + Number(row.rejectedQty) + Number(row.shortQty)
export const pending = (row: TransferItem) => row.shippedQty - inspected(row)
export const pendingTotal = (transfer: Transfer) => transfer.items.reduce((sum, item) => sum + pending(item), 0)

export function pendingLines(transfers: Transfer[], warehouseId: string) {
  return transfers.filter((t) => t.toWarehouseId === warehouseId)
    .flatMap((transfer) => transfer.items.filter((item) => pending(item) > 0).map((item) => ({ transfer, item })))
}

// 按服务端 CsvExport 的全引号格式读取。字段可含换行、逗号和成对双引号。
function checklistRows(csv: string) {
  const text = csv.trim()
  const cell = /"((?:""|[^"])*)"(,|\r?\n|$)/gy
  const rows: string[][] = []
  let row: string[] = []
  while (cell.lastIndex < text.length) {
    const match = cell.exec(text)
    if (!match) throw new Error('核货清单格式有误，请重新下载')
    row.push(match[1].replaceAll('""', '"'))
    if (match[2] !== ',') {
      rows.push(row)
      row = []
    }
  }
  const [header, ...data] = rows
  if (row.length || header?.[0] !== '调拨单' || header[12] !== '待核' || data.some((r) => r.length !== header.length)) {
    throw new Error('核货清单格式有误，请重新下载')
  }
  if (!data.length) throw new Error('已无待收商品，请刷新列表')
  return data
}

export async function printableChecklist(warehouseId: string, transfer?: Transfer) {
  const csv = await (await request(checklistPath(warehouseId, transfer))).text()
  const rows = checklistRows(csv)
  const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const content = rows.map((row, index) => {
    const [no, from, to, address, carrier, tracking, lot, code, name, spec, pack, shipped, pendingQty] = row.map(escape)
    return '<tr><td>' + (index + 1) + '</td><td><b>' + no + '</b><br>' + from + ' → ' + to + '<br>' + address +
      '<br>' + carrier + ' · ' + tracking + '</td><td><b>' + name + '</b><br>' + code + ' · ' + spec + '<br>来源批次 ' +
      lot + '</td><td>' + (pack ? pack + ' 件/箱' : '—') + '<br>发出 ' + shipped + ' 件</td><td><b>' + pendingQty +
      '</b></td><td></td><td></td><td></td><td>□ 完好<br>□ 异常</td><td></td></tr>'
  }).join('')
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>调拨核货清单</title><style>' +
    '@page{size:A4 landscape;margin:10mm}body{font:13px/1.6 sans-serif;color:#23324b}table{width:100%;border-collapse:collapse}' +
    'th,td{border:1px solid #8996aa;padding:5px;font-size:11px;overflow-wrap:anywhere}th{white-space:nowrap;background:#f2f5fa}' +
    'td{height:72px;min-width:34px}td:nth-child(2),td:nth-child(3){width:22%}td:last-child{width:16%}' +
    'tr,footer{break-inside:avoid}footer{margin-top:25px}@media print{button{display:none}}</style>' +
    '<body><button onclick="window.print()">打印 / 保存为 PDF</button><h1>调拨核货清单</h1>' +
    '<p>' + escape(rows[0][2]) + '　' + (transfer ? '当前单据' : '本仓全部待入库') + ' · ' + rows.length + ' 项　' +
    stockTime(new Date().toISOString()) + '</p><p>按件核对，差异为实收减待核。打印不办理签收，核对后请在系统中登记。</p>' +
    '<table><thead><tr><th>序号</th><th>调拨与物流</th><th>商品与批次</th><th>包装参考</th><th>待核</th><th>实收</th>' +
    '<th>合格</th><th>差异</th><th>包装核对</th><th>差异说明</th></tr></thead><tbody>' + content + '</tbody></table>' +
    '<footer>核对人 __________________　　核对日期 __________________　　仓库签名 __________________</footer></body></html>'
}

export function signTransfer(transfer: Transfer, requestKey: string, items: Inspection[], photoKeys: string[]) {
  const lines = items.filter((line, index) => {
    if ([line.qualifiedQty, line.damagedQty, line.rejectedQty, line.shortQty]
      .some(value => !Number.isInteger(value) || value < 0)) throw new RowError(index, '验收件数必须为非负整数')
    if (!inspected(line)) return false
    const original = transfer.items.find(item => item.id === line.itemId)
    if (!original || inspected(line) > pending(original)) throw new RowError(index, '办理数量不能超过该行待收件数')
    if (line.shortQty + line.rejectedQty + line.damagedQty > 0 && !line.reason.trim()) {
      throw new RowError(index, '破损、拒收或确认短少时，请填写该行原因')
    }
    return true
  })
  if (!lines.length) throw new Error('至少填写一行数量')
  return mutate(transferPath(transfer.id) + '/receipts', 'POST', {
    version: transfer.version, requestKey, items: lines, photoKeys,
  })
}

export const receiptQty = (row: ReceiptPreview) => row.inputQty * (row.inputUnit === 'BOX' ? row.sku.packQty : 1)
export function receiptLines(rows: ReceiptPreview[]): ReceiptLine[] {
  if (!rows.length || rows.length > 500) throw new Error('每次请填写 1 至 500 行商品')
  return rows.map(({ sku, inputUnit, inputQty }, i) => {
    const count = receiptQty(rows[i])
    if (!Number.isInteger(inputQty) || inputQty < 1 || count < 1 || count > 2147483647 || !Number.isInteger(count)) {
      throw new RowError(i, '请检查入库数量和箱规')
    }
    return { skuId: sku.id, inputUnit, inputQty, packQty: sku.packQty }
  })
}

const formatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  dateStyle: 'short',
  timeStyle: 'short',
})
export const stockTime = (stamp: string) => stamp ? formatter.format(new Date(stamp)) : '—'
export const sourceNames: Record<string, string> = {
  PURCHASE_SHIP: '备货发货',
  PURCHASE_IN: '备货验收',
  MANUAL_IN: '手工入库',
  ADJUST: '库存更正',
  TRANSFER_OUT: '调拨转出',
  TRANSFER_IN: '调拨入库',
  TRANSFER_TRANSIT: '调拨在途',
  ORDER_RESERVE: '订单占用',
  ORDER_DEDUCT: '订单出库',
  ORDER_RELEASE: '释放占用',
  AFTERSALE_IN: '售后入库',
  EXCHANGE_RESERVE: '换货预占',
  EXCHANGE_DEDUCT: '换货出库',
}
export function ledgerLabel(entry: Entry) {
  if (entry.bizType === 'TRANSFER_IN' && -entry.deltaInTransit > entry.deltaAvailable) {
    return entry.deltaAvailable ? '调拨入库含差异' : '调拨差异'
  }
  return sourceNames[entry.bizType] || entry.bizType
}

export function transferDifference(entry: Entry, transfer?: Transfer) {
  const difference = -entry.deltaInTransit - entry.deltaAvailable
  if (entry.bizType !== 'TRANSFER_IN' || difference <= 0) return ''
  const receipt = transfer?.receipts.find(row => row.receiptNo === entry.bizNo)
  const lines = receipt?.items.filter(line =>
    transfer?.items.some(item => item.id === line.itemId && item.skuId === entry.skuId))
  // 流水没有验收行 ID。同一单内同规格多行时只说明本行差额，避免猜测成因。
  if (lines?.length !== 1 || lines[0].qualifiedQty !== entry.deltaAvailable ||
      inspected(lines[0]) !== -entry.deltaInTransit) return '差异 ' + difference + ' 件'
  const [line] = lines
  return [
    line.damagedQty && '破损 ' + line.damagedQty + ' 件',
    line.rejectedQty && '拒收 ' + line.rejectedQty + ' 件',
    line.shortQty && '短少 ' + line.shortQty + ' 件',
  ].filter(Boolean).join(' · ')
}

export const transferStatus: Record<Transfer['status'], string> = {
  IN_TRANSIT: '在途',
  PARTIAL_RECEIVED: '部分签收',
  RECEIVED: '已结清',
}
