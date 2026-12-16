import type { InvoiceStatus } from './orders.ts'
import { mutate, query, read } from './http.ts'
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
  coordCode: string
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

export async function saveClub(draft: ClubDraft, existing?: ClubItem): Promise<ClubDetail> {
  if (!draft.name.trim()) throw new Error('请填写俱乐部名称')
  const phones = new Set<string>()
  function checkPerson(name: string, phone: string, role: string) {
    if (!name.trim() || !/^1[3-9][0-9]{9}$/.test(phone.trim())) throw new Error(role + '须填写姓名和有效的 11 位手机号')
    if (phones.has(phone.trim())) throw new Error('负责人和店长的手机号不能重复')
    phones.add(phone.trim())
  }
  checkPerson(draft.ownerName, draft.ownerPhone, '负责人')
  const managers = draft.managers.filter((m, i) => {
    if (!existing && !m.memberName.trim() && !m.memberPhone.trim()) return false
    checkPerson(m.memberName, m.memberPhone, '第 ' + (i + 1) + ' 位店长')
    return true
  })
  if (!draft.provinceCode.trim() || !draft.cityCode.trim() || !draft.districtCode.trim()) {
    throw new Error('请选择完整的省、市、区县')
  }
  if (!draft.detailAddress.trim()) throw new Error('请填写俱乐部详细地址')
  if (draft.photos.length > 5) throw new Error('俱乐部门店照片最多上传 5 张')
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
    coordCode: draft.coordCode.trim() || null,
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
