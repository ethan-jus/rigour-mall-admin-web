import type { InvoiceStatus } from './orders.ts'
import { mutate, query, read, request } from './http.ts'
import type { Page } from './system.ts'

export type ClubStatus = 'ENABLED' | 'DISABLED'

export interface SystemRegion {
  code: string
  parentCode: string | null
  name: string
  level: number
}

export interface ClubManager {
  id?: string
  roleType?: string
  memberName: string
  memberPhone: string
  status?: string
}

export interface ClubAttachment {
  id?: string
  category: 'LICENSE' | 'PHOTO' | 'CONTRACT' | 'OTHER' | string
  fileName: string
  fileKey: string
}

export interface ClubOrderItem {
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

export interface ClubAfterSaleItem {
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

export interface ClubInvoiceItem {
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

export interface ClubLevelRule {
  id?: string
  ruleVersion?: string
  levelCode: string
  levelName: string
  minCompletedAmount: number
  discountRate: number
  status?: string
  version?: number
}

export interface ClubItem {
  id: string
  clubCode: string
  coordCode: string | null
  name: string
  status: ClubStatus
  levelCode: string
  totalCompletedAmount: number
  provinceCode: string | null
  provinceName: string | null
  cityCode: string | null
  cityName: string | null
  districtCode: string | null
  districtName: string | null
  detailAddress: string | null
  ownerName: string | null
  ownerPhone: string | null
  invoiceTitle: string | null
  taxNo: string | null
  remark: string | null
  goodsCount: number
  paidAmount: number
  paidOrderCount: number
  accountOrderCount: number
  contractCount: number
  accountUnpaidAmount: number
  afterSaleCount: number
  invoiceCount: number
  version: number
  createdAt: string
  updatedAt: string
}

export interface ClubDetail {
  club: ClubItem
  managers: ClubManager[]
  attachments: ClubAttachment[]
  paidOrders: ClubOrderItem[]
  accountOrders: ClubOrderItem[]
  afterSales: ClubAfterSaleItem[]
  invoices: ClubInvoiceItem[]
}

export interface ClubSummary {
  totalClubs: number
  orderedClubs: number
  unorderedClubs: number
}

export interface ClubOption {
  id: string
  clubCode: string
  name: string
  levelCode: string
}

export interface ClubFilters {
  keyword?: string
  levelCode?: string
  ordered?: '' | 'true' | 'false'
  cityCode?: string
  status?: '' | ClubStatus
}

export interface ClubDraft {
  clubCode: string
  name: string
  status: ClubStatus
  levelCode: string
  provinceCode: string
  cityCode: string
  districtCode: string
  detailAddress: string
  ownerName: string
  ownerPhone: string
  invoiceTitle: string
  taxNo: string
  remark: string
  managers: ClubManager[]
  licenseFileName: string
  licenseFileKey: string
  photos: { fileName: string; fileKey: string }[]
}

export const clubDictCodes = ['club_tier'] as const

const basePath = '/api/admin/v1/customer/clubs'

export function coordinateText(code?: string | null) {
  return code?.replace(/@(tianditu|amap)$/, '') || ''
}

type Address = Pick<ClubDraft, 'provinceCode' | 'cityCode' | 'districtCode' | 'detailAddress'>
export async function previewClubCoordinate(address: Address, signal?: AbortSignal) {
  const { provinceCode, cityCode, districtCode, detailAddress } = address
  const response = await request(basePath + '/coordinate', {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provinceCode, cityCode, districtCode, detailAddress: detailAddress.trim() }),
  })
  return await response.json() as { coordCode: string | null; message: string }
}

export const listSystemRegions = () => read<SystemRegion[]>('/api/admin/v1/system/regions')

export const listClubs = (filters: ClubFilters, page = 1, size = 20) => {
  const qs = query({
    keyword: filters.keyword?.trim() || undefined,
    levelCode: filters.levelCode || undefined,
    ordered: filters.ordered === 'true' ? true : filters.ordered === 'false' ? false : undefined,
    cityCode: filters.cityCode || undefined,
    status: filters.status || undefined,
    page,
    size,
  })
  return read<Page<ClubItem>>(basePath + (qs ? '?' + qs : ''))
}

export const clubSummary = () => read<ClubSummary>(basePath + '/summary')

export const clubOptions = () => read<ClubOption[]>(basePath + '/options')

export const getClubDetail = (id: string, page = 1) =>
  read<ClubDetail>(basePath + '/' + encodeURIComponent(id) + (page > 1 ? '?page=' + page : ''))

export function clubIssues(draft: ClubDraft) {
  const issues: { id: string; message: string }[] = []
  const add = (id: string, message: string) => issues.push({ id: 'club-' + id, message })
  if (!draft.name.trim()) add('name', '请填写俱乐部名称')
  if (!draft.ownerName.trim()) add('owner', '请填写俱乐部负责人')
  const phones = new Set<string>()
  function checkPhone(id: string, phone: string, role: string) {
    if (!/^1[3-9][0-9]{9}$/.test(phone)) add(id, role + '电话应为 11 位手机号')
    else if (phones.has(phone)) add(id, '负责人和店长的手机号不能重复')
    else phones.add(phone)
  }
  checkPhone('phone', draft.ownerPhone.trim(), '负责人')
  let count = 0
  draft.managers.forEach((m, i) => {
    const role = '店长第 ' + (i + 1) + ' 行'
    if (!m.memberName.trim() && !m.memberPhone.trim() && !m.id) return
    count++
    if (!m.memberName.trim()) add('manager-' + i, role + '缺少店长姓名')
    checkPhone('tel-' + i, m.memberPhone.trim(), role)
  })
  if (!count) add(draft.managers.length ? 'manager-0' : 'add-manager', '请至少填写一位店长的姓名与电话')
  const missing = !draft.provinceCode?.trim() ? 'province' : !draft.cityCode?.trim() ? 'city' : !draft.districtCode?.trim() ? 'district' : ''
  if (missing) add(missing, '请选择完整的省、市、区县')
  if (!draft.detailAddress?.trim()) add('address', '请填写俱乐部详细地址')
  if (draft.photos?.length > 5) add('photos', '俱乐部门店照片最多上传 5 张')
  return issues
}

export async function saveClub(draft: ClubDraft, existing?: ClubItem): Promise<ClubDetail> {
  const issues = clubIssues(draft)
  if (issues.length) throw new Error(issues[0].message)
  const managers = draft.managers.filter(m => m.memberName.trim() || m.memberPhone.trim())
  const attachments: ClubAttachment[] = []
  if (draft.licenseFileKey.trim()) {
    attachments.push({
      category: 'LICENSE',
      fileName: draft.licenseFileName.trim() || '营业执照',
      fileKey: draft.licenseFileKey.trim(),
    })
  }
  for (const photo of draft.photos) {
    if (photo.fileKey.trim()) {
      attachments.push({
        category: 'PHOTO',
        fileName: photo.fileName.trim() || '门店照片',
        fileKey: photo.fileKey.trim(),
      })
    }
  }
  const payload = {
    ...(existing ? { version: existing.version } : { clubCode: draft.clubCode.trim() || undefined }),
    name: draft.name.trim(),
    status: draft.status,
    levelCode: draft.levelCode || 'NORMAL',
    provinceCode: draft.provinceCode.trim(),
    cityCode: draft.cityCode.trim(),
    districtCode: draft.districtCode.trim(),
    detailAddress: draft.detailAddress.trim(),
    ownerName: draft.ownerName.trim(),
    ownerPhone: draft.ownerPhone.trim(),
    invoiceTitle: draft.invoiceTitle.trim() || null,
    taxNo: draft.taxNo.trim() || null,
    remark: draft.remark.trim() || null,
    managers: managers.map((m) => ({
      memberName: m.memberName.trim(),
      memberPhone: m.memberPhone.trim(),
    })),
    attachments,
  }
  const res = await mutate(
    existing ? basePath + '/' + encodeURIComponent(existing.id) : basePath,
    existing ? 'PUT' : 'POST',
    payload,
  )
  return res.json()
}

export async function updateClubStatus(item: ClubItem, status: ClubStatus): Promise<ClubItem> {
  const res = await mutate(basePath + '/' + encodeURIComponent(item.id) + '/status', 'PUT', {
    version: item.version,
    status,
  })
  return res.json()
}

export async function deleteClub(item: ClubItem): Promise<void> {
  await mutate(basePath + '/' + encodeURIComponent(item.id) + '?version=' + item.version, 'DELETE')
}

export const getClubLevelRules = () => read<ClubLevelRule[]>(basePath + '/level-rules')

export async function saveClubLevelRules(rules: ClubLevelRule[]): Promise<ClubLevelRule[]> {
  const res = await mutate(basePath + '/level-rules', 'PUT', {
    rules: rules.map((r) => ({
      levelCode: r.levelCode,
      levelName: r.levelName.trim() || `${r.levelCode} 级俱乐部`,
      minCompletedAmount: Number(r.minCompletedAmount),
      discountRate: Number(r.discountRate),
    })),
  })
  return res.json()
}

export async function importClubs(file: File) {
  if (!/\.(xlsx|xls|csv)$/i.test(file.name) || !file.size || file.size > 2 * 1024 * 1024)
    throw new Error('请选择不超过 2 MB 的非空 .xlsx / .xls / .csv 文件')
  const body = new FormData()
  body.append('file', file)
  const response = await request('/api/admin/v1/master-data/clubs/import', { method: 'POST', body })
  const { created } = await response.json()
  if (!Number.isSafeInteger(created) || created < 0) throw new Error('导入结果异常，请先核对列表')
  return created as number
}
