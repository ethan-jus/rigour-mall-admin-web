import type { InvoiceStatus } from './orders.ts'
import { mutate, query, read, request } from './http.ts'
import type { Page } from './system.ts'

export type UserStatus = 'ACTIVE' | 'FROZEN'

export interface UserItem {
  id: string
  userNo: string
  displayName: string | null
  verifiedPhone: string | null
  status: UserStatus
  primaryClubId: string | null
  clubId: string | null
  clubName: string | null
  sourceChannel: string | null
  remark: string | null
  browseCount: number
  orderGoodsCount: number
  paidAmount: number
  paidOrderCount: number
  accountOrderCount: number
  contractCount: number
  accountUnpaidAmount: number
  afterSaleCount: number
  invoiceCount: number
  lastLoginAt: string | null
  version: number
  createdAt: string
  updatedAt: string
}

export interface UserSummary {
  totalUsers: number
  activeLast30Days: number
  accountUnpaidAmount: number
  pendingAfterSales: number
}

export interface UserBrowseLogItem {
  id: string
  sourcePage: string | null
  productName: string
  browsedAt: string
  durationSeconds: number | null
}

export interface UserOrderItem {
  orderNo: string
  goodsSummary: string
  payableAmount: number
  paid: boolean
  lastAcceptedAt: string | null
  fullyAccepted: boolean | null
  hasContract: boolean
  payMode: string
  status: string
  completedAt: string | null
  createdAt: string
}

export interface UserAfterSaleItem {
  aftersaleNo: string
  orderNo: string
  aftersaleType: string
  status: string
  reasonDetail: string | null
  goodsSummary: string | null
  returnTrackingNo: string | null
  refundAmount: number
  createdAt: string
}

export interface UserInvoiceItem {
  orderNos: string | null
  requestNo: string
  title: string
  totalAmount: number
  /** 销项发票类型编码，使用 finance_invoice_type 字典。 */
  invoiceType: string
  /** 公共开票状态，未申请、待开票或已开票。 */
  status: InvoiceStatus | null
  createdAt: string
}

export interface UserDetail {
  user: UserItem
  browseLogs: UserBrowseLogItem[]
  paidOrders: UserOrderItem[]
  accountOrders: UserOrderItem[]
  afterSales: UserAfterSaleItem[]
  invoices: UserInvoiceItem[]
}

export interface UserFilters {
  keyword?: string
  clubId?: string
  status?: '' | UserStatus
  regStart?: string
  regEnd?: string
}

export interface UserDraft {
  displayName: string
  primaryClubId: string
  status: UserStatus
  remark: string
}

export const userDictCodes = ['user_status'] as const

const basePath = '/api/admin/v1/identity/users'

function checkDates(filters: UserFilters) {
  if (filters.regStart && filters.regEnd && filters.regStart > filters.regEnd)
    throw new Error('注册开始时间不能晚于结束时间')
}

export const listUsers = (filters: UserFilters, page = 1, size = 20) => {
  checkDates(filters)
  const qs = query({
    keyword: filters.keyword?.trim() || undefined,
    clubId: filters.clubId || undefined,
    status: filters.status || undefined,
    regStart: filters.regStart || undefined,
    regEnd: filters.regEnd || undefined,
    page,
    size,
  })
  return read<Page<UserItem>>(basePath + (qs ? '?' + qs : ''))
}

export const userSummary = () => read<UserSummary>(basePath + '/summary')

export const getUserDetail = (id: string, page = 1) =>
  read<UserDetail>(basePath + '/' + encodeURIComponent(id) + (page > 1 ? '?page=' + page : ''))

export async function updateUser(draft: UserDraft, existing: UserItem): Promise<UserDetail> {
  const payload = {
    version: existing.version,
    displayName: draft.displayName.trim() || null,
    primaryClubId: draft.primaryClubId || null,
    status: draft.status === existing.status ? undefined : draft.status,
    remark: draft.remark.trim() || null,
  }
  const res = await mutate(basePath + '/' + encodeURIComponent(existing.id), 'PUT', payload)
  return res.json()
}

export async function updateUserStatus(item: UserItem, status: UserStatus): Promise<UserItem> {
  const res = await mutate(basePath + '/' + encodeURIComponent(item.id) + '/status', 'PUT', {
    version: item.version,
    status,
  })
  return res.json()
}

export async function exportUsersCsv(filters: UserFilters): Promise<void> {
  checkDates(filters)
  const qs = query({
    keyword: filters.keyword?.trim() || undefined,
    clubId: filters.clubId || undefined,
    status: filters.status || undefined,
    regStart: filters.regStart || undefined,
    regEnd: filters.regEnd || undefined,
  })
  const res = await request(basePath + '/export' + (qs ? '?' + qs : ''))
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = '用户列表.csv'
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
