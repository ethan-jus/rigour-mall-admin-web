import { read } from './http.ts'
import type { Link, Session } from './system.ts'

export interface DashboardWarehouse {
  id: string; unitId: string; name: string; type: string; enabled: boolean
}
export interface Pending {
  id: string; warehouseId: string; taskNo: string; orderNo: string; itemKind: 'SALE' | 'GIFT'
  code?: string; skuCode: string; name: string; category?: string; unit: string; boxQty?: number
  quantity: number; imageKey?: string; receiver?: string; phone?: string; club?: string
}
export interface Group { warehouse: DashboardWarehouse; rows: Pending[] }
export interface Stock { code: string; name: string; quantity: number }
export interface Overview {
  syncedAt: string
  orders?: { total: number; newThisMonth: number; payable: number }
  receipts?: { received: number; outstanding: number; terms?: string }
  clubs?: number; orderingClubs?: number; users?: number; products?: number; published?: number
  suppliers?: { total: number; cooperating: number }
  completedReturns?: number
  policy?: { hours?: number; categories?: string }
  shipments?: { shipped: number; signed: number }
  groups?: Group[]
  inventory?: Stock[]
}
export interface Movement {
  type: string; time: string; number: string; quantity: number; operator?: string
  lot?: string; inboundAt?: string; sourceType?: string; plan?: string
  delivery?: string; sourceLot?: string; transfer?: string
}
export interface GoodsDetail {
  warehouse: DashboardWarehouse
  row: Pending
  goods: {
    spec?: string; description?: string; cost?: number; price?: number; supplier?: string
    buyer?: string; buyerPhone?: string; address?: string; payMode?: string; paid?: boolean
    goodsAmount?: number; payable?: number; saleUnit?: string; saleQuantity?: number; verified: boolean
  }
  images: string[]
  receipts: { number: string; amount: number; received: number; status: string }[]
  invoices: { number: string; title: string; amount: number; status: string; invoiceNo?: string }[]
  history: Movement[]
  deliveries: { shipmentNo?: string; mode: string; carrier?: string; tracking?: string; shippedAt: string; acceptedAt?: string; state?: string; syncedAt?: string; deliveryPhotos?: string; acceptancePhotos?: string }[]
  afterSales: { number: string; type: string; quantity: number; status: string }[]
}

const base = '/api/admin/v1/overview'
const item = (row: Pending) => base + '/warehouses/' + encodeURIComponent(row.warehouseId) + '/pending/' + encodeURIComponent(row.id)
export const loadOverview = (signal?: AbortSignal) => read<Overview>(base, signal)
export const pendingDetail = (row: Pending) => read<GoodsDetail>(item(row))
export const checkPending = (row: Pending) => read<Pending>(item(row) + '/check')
export const lowStock = 5
export const pendingTotal = (groups?: Group[]) => groups?.reduce((n, g) => n + g.rows.length, 0)
// 会话刷新可能只改变对象引用或权限返回顺序，不能因此丢弃正在填写的出库资料。
export function overviewAccess(session: Session | null) {
  if (!session) return null
  const warehouses = session.menus.filter(m => m.permissionCode === 'warehouseDetail').map(m => m.resourceId).sort()
  return JSON.stringify([session.username, Object.entries(session.permissions).sort(), warehouses])
}

export const warehousePath = (menus: Link[], unitId: string) =>
  menus.find(m => m.permissionCode === 'warehouseDetail' && m.resourceId === unitId)?.path
export const box = (r: Pending) => r.boxQty && r.boxQty > 0 ? '1 箱 = ' + r.boxQty + ' ' + r.unit : ''
export const money = (v?: number | null) => v == null ? '—' : '¥' + Number(v).toLocaleString('zh-CN', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
})
export function flow(s?: Overview) {
  return [
    { label: '俱乐部客户下单', sub: '小程序选品 · 现金 / 账期', ico: '▧', tone: 'violet', num: s?.orders?.total, page: 'orders' },
    { label: '待出库商品', sub: '总部仓与各本地仓待出库', ico: '◫', tone: 'orange', num: pendingTotal(s?.groups), page: 'pending' },
    { label: '已出货列表', sub: '本地仓 / 总部仓发货', ico: '⇧', tone: 'cyan', num: s?.shipments?.shipped, page: 'fulfillment' },
    { label: '签收列表', sub: s?.policy?.hours ? '默认 ' + s.policy.hours + ' 小时自动签收' : '客户签收记录', ico: '✓', tone: 'green', num: s?.shipments?.signed, page: 'fulfillment' },
    { label: '售后退换货', sub: '退货成功 / 换货成功', ico: '↺', tone: 'red', num: s?.completedReturns, page: 'afterSales' },
  ]
}
export function cards(s?: Overview) {
  return [
    { label: '订单数', value: s?.orders?.total, unit: '单', tone: 'violet', ico: '▧', page: 'orders', foot: '本月新增 ' + (s?.orders?.newThisMonth ?? '—') + ' 单' },
    { label: '订单金额', value: money(s?.orders?.payable), tone: 'cyan', ico: '¥', page: 'orders', foot: '折后应付金额' },
    { label: '已收款', value: money(s?.receipts?.received), tone: 'green', ico: '✓', page: 'receivables', foot: '已确认到账' },
    { label: '未收款（账期）', value: money(s?.receipts?.outstanding), tone: 'orange', ico: '○', page: 'receivables', foot: '账期 ' + (s?.receipts?.terms || '—') + ' 天内回款' },
    { label: '俱乐部数', value: s?.clubs, unit: '家', tone: 'violet', ico: '◫', page: 'clubs', foot: (s?.orderingClubs ?? '—') + ' 家有下单' },
    { label: '用户数', value: s?.users, unit: '人', tone: 'cyan', ico: '◉', page: 'users', foot: '小程序自动同步' },
    { label: '商品数', value: s?.products, unit: '个', tone: 'green', ico: '▣', page: 'products', foot: (s?.published ?? '—') + ' 个已上架' },
    { label: '供应商数', value: s?.suppliers?.total, unit: '家', tone: 'orange', ico: '◈', page: 'suppliers', foot: (s?.suppliers?.cooperating ?? '—') + ' 家合作中' },
  ]
}
