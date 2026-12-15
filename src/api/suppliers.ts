import { mutate, query, read } from './http.ts'
import type { Page } from './system.ts'

export type CooperationStatus = 'PENDING_REVIEW' | 'COOPERATING' | 'PAUSED' | 'TERMINATED'

export interface SupplierContact {
  id?: string
  contactName: string
  contactType: string
  phone: string
  email: string
  position: string
  isDefault: boolean
}

export interface SupplierBankAccount {
  id?: string
  accountName: string
  bankName: string
  accountNo: string
  branchName: string
  cnapsCode: string
  isDefault: boolean
}

export interface SupplierCertificate {
  id?: string
  certType: string
  certName: string
  certNo: string
  fileKey: string
  expiresOn: string
}

export interface SupplierOffer {
  id?: string
  skuId?: string | null
  skuCode?: string | null
  spuId: string
  productCode?: string | null
  productName?: string | null
  supplyPrice: number
  quoteUnit: string
  minOrderQty: number
  supplyCycleDays: number
  validFrom: string
  validTo: string
  remark: string
  enabled: boolean
}

export interface SupplierItem {
  id: string
  supplierCode: string
  name: string
  shortName: string | null
  supplierType: string | null
  supplierLevel: string | null
  industry: string | null
  mainCategoryCode: string | null
  mainCategoryName: string | null
  sourceChannel: string | null
  cooperationStatus: CooperationStatus
  enabled: boolean
  creditCode: string | null
  registeredAddress: string | null
  provinceCode: string | null
  cityCode: string | null
  detailAddress: string | null
  legalPerson: string | null
  legalPhone: string | null
  settlementMode: string | null
  settlementDays: number
  invoiceType: string | null
  taxRate: string | null
  deliveryMode: string | null
  leadTimeDays: number | null
  ndaSigned: boolean
  qaSigned: boolean
  remark: string | null
  offerCount: number
  version: number
  createdAt: string
  updatedAt: string
  creatorName: string | null
  updaterName: string | null
}

export interface SupplierDetail {
  supplier: SupplierItem
  contacts: SupplierContact[]
  bankAccounts: SupplierBankAccount[]
  certificates: SupplierCertificate[]
  offers: SupplierOffer[]
}

export interface SupplierSummary {
  total: number
  cooperating: number
  stopped: number
}

export interface SupplierOption {
  id: string
  supplierCode: string
  name: string
  shortName: string | null
}

export interface SupplierFilters {
  keyword?: string
  supplierType?: string
  cooperationStatus?: '' | CooperationStatus
  supplierLevel?: string
  mainCategoryName?: string
  mainCategoryCode?: string
  enabled?: '' | 'true' | 'false'
}

export interface SupplierDraft {
  supplierCode: string
  name: string
  shortName: string
  supplierType: string
  supplierLevel: string
  industry: string
  mainCategoryCode: string
  mainCategoryName: string
  sourceChannel: string
  cooperationStatus: CooperationStatus
  enabled: boolean
  creditCode: string
  registeredAddress: string
  detailAddress: string
  legalPerson: string
  legalPhone: string
  settlementMode: string
  settlementDays: number
  invoiceType: string
  taxRate: string
  deliveryMode: string
  leadTimeDays: number | null
  ndaSigned: boolean
  qaSigned: boolean
  remark: string
  contacts: SupplierContact[]
  bankAccounts: SupplierBankAccount[]
  certificates: SupplierCertificate[]
  offers: SupplierOffer[]
}

export const cooperationStatusLabels: Record<CooperationStatus, string> = {
  PENDING_REVIEW: '待审核',
  COOPERATING: '合作中',
  PAUSED: '暂停合作',
  TERMINATED: '停止合作',
}

export const supplierDictCodes = [
  'supplier_type',
  'supplier_level',
  'supplier_industry',
  'supplier_source',
  'supplier_contact_type',
  'settlement_mode',
  'invoice_type',
  'tax_rate',
  'delivery_mode',
  'product_unit',
] as const

const basePath = '/api/admin/v1/supply/suppliers'

export const listSuppliers = (filters: SupplierFilters, page = 1, size = 20) => {
  const qs = query({
    keyword: filters.keyword?.trim() || undefined,
    supplierType: filters.supplierType || undefined,
    cooperationStatus: filters.cooperationStatus || undefined,
    supplierLevel: filters.supplierLevel || undefined,
    mainCategoryName: filters.mainCategoryName || undefined,
    mainCategoryCode: filters.mainCategoryCode || undefined,
    enabled: filters.enabled === 'true' ? true : filters.enabled === 'false' ? false : undefined,
    page,
    size,
  })
  return read<Page<SupplierItem>>(basePath + (qs ? '?' + qs : ''))
}

export const supplierSummary = () => read<SupplierSummary>(basePath + '/summary')

export const supplierOptions = () => read<SupplierOption[]>(basePath + '/options')

export const getSupplierDetail = (id: string) =>
  read<SupplierDetail>(basePath + '/' + encodeURIComponent(id))

export async function saveSupplier(
  draft: SupplierDraft,
  existing?: SupplierItem,
): Promise<SupplierDetail> {
  const contacts = draft.contacts.filter(c => c.id || c.contactName.trim() || c.phone.trim() || c.email.trim() || c.position.trim())
  contacts.forEach((c, i) => {
    if (!c.contactName.trim() || !c.phone.trim()) throw new Error(`联系人第 ${i + 1} 行请填全姓名和手机号，或移除该行`)
  })
  draft.bankAccounts.forEach((b, i) => {
    if (!b.accountName.trim() || !b.bankName.trim() || !b.accountNo.trim())
      throw new Error(`银行账户第 ${i + 1} 行请填全户名、开户行和账号，或移除该行`)
  })
  draft.offers.forEach((o, i) => {
    if (!o.spuId || !o.supplyPrice || !o.supplyCycleDays || (!o.id && !o.validTo))
      throw new Error(`可供应商品第 ${i + 1} 行请填写商品、价格、供货周期和到期日`)
  })
  draft.certificates.forEach((c, i) => {
    if (!c.certName.trim()) throw new Error(`资质第 ${i + 1} 行请填写名称，或移除该行`)
  })
  const payload = {
    ...(existing ? { version: existing.version } : { supplierCode: draft.supplierCode.trim() || undefined }),
    name: draft.name.trim(),
    shortName: draft.shortName.trim() || null,
    supplierType: draft.supplierType || null,
    supplierLevel: draft.supplierLevel || null,
    industry: draft.industry.trim() || null,
    mainCategoryCode: draft.mainCategoryCode || null,
    mainCategoryName: draft.mainCategoryName.trim() || null,
    provinceCode: existing?.provinceCode,
    cityCode: existing?.cityCode,
    sourceChannel: draft.sourceChannel.trim() || null,
    cooperationStatus: draft.cooperationStatus,
    enabled: draft.enabled,
    creditCode: draft.creditCode.trim() || null,
    registeredAddress: draft.registeredAddress.trim() || null,
    detailAddress: draft.detailAddress.trim() || null,
    legalPerson: draft.legalPerson.trim() || null,
    legalPhone: draft.legalPhone.trim() || null,
    settlementMode: draft.settlementMode || null,
    settlementDays: Number.isFinite(draft.settlementDays) ? Math.max(0, Math.trunc(draft.settlementDays)) : 0,
    invoiceType: draft.invoiceType || null,
    taxRate: draft.taxRate || null,
    deliveryMode: draft.deliveryMode || null,
    leadTimeDays:
      draft.leadTimeDays === null || Number.isNaN(draft.leadTimeDays)
        ? null
        : Math.max(0, Math.trunc(draft.leadTimeDays)),
    ndaSigned: draft.ndaSigned,
    qaSigned: draft.qaSigned,
    remark: draft.remark.trim() || null,
    contacts: contacts
      .map((c) => ({
        contactName: c.contactName.trim(),
        contactType: c.contactType || null,
        phone: c.phone.trim(),
        email: c.email.trim() || null,
        position: c.position.trim() || null,
        isDefault: c.isDefault,
      })),
    bankAccounts: draft.bankAccounts
      .map((b) => ({
        accountName: b.accountName.trim(),
        bankName: b.bankName.trim(),
        accountNo: b.accountNo.trim(),
        branchName: b.branchName.trim() || null,
        cnapsCode: b.cnapsCode.trim() || null,
        isDefault: b.isDefault,
      })),
    certificates: draft.certificates
      .map((cert) => ({
        certType: cert.certType || 'LICENSE',
        certName: cert.certName.trim() || null,
        certNo: cert.certNo.trim() || null,
        fileKey: cert.fileKey.trim() || null,
        expiresOn: cert.expiresOn || null,
      })),
    offers: draft.offers
      .map((o) => ({
        id: o.id,
        skuId: o.skuId ?? null,
        spuId: o.spuId,
        supplyPrice: Number.isFinite(o.supplyPrice) ? o.supplyPrice : 0,
        quoteUnit: o.quoteUnit || '件',
        minOrderQty: Number.isFinite(o.minOrderQty) && o.minOrderQty > 0 ? Math.trunc(o.minOrderQty) : 1,
        supplyCycleDays:
          Number.isFinite(o.supplyCycleDays) && o.supplyCycleDays > 0 ? Math.trunc(o.supplyCycleDays) : 7,
        validFrom: o.validFrom || null,
        validTo: o.validTo || null,
        remark: o.remark.trim() || null,
        enabled: o.enabled,
      })),
  }
  const res = await mutate(
    existing ? basePath + '/' + encodeURIComponent(existing.id) : basePath,
    existing ? 'PUT' : 'POST',
    payload,
  )
  return res.json()
}

export async function updateSupplierStatus(
  item: SupplierItem,
  enabled: boolean,
  cooperationStatus?: CooperationStatus,
): Promise<SupplierItem> {
  const res = await mutate(basePath + '/' + encodeURIComponent(item.id) + '/status', 'PUT', {
    version: item.version,
    enabled,
    cooperationStatus: cooperationStatus ?? item.cooperationStatus,
  })
  return res.json()
}

export async function deleteSupplier(item: SupplierItem): Promise<void> {
  await mutate(basePath + '/' + encodeURIComponent(item.id) + '?version=' + item.version, 'DELETE')
}
