import { checkChoice, type DictMap } from './dicts.ts'
import { mutate, query, read, request } from './http.ts'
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
  supplyPrice: number | null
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
  auditorName?: string | null
  auditedAt?: string | null
  auditStatus?: string | null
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

export const supplierDictCodes = [
  'supplier_type',
  'supplier_level',
  'supplier_industry',
  'supplier_source',
  'supplier_contact_type',
  'supplier_status',
  'supplier_cert_type',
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

export function unchangedOffer(o: SupplierOffer, detail?: SupplierDetail) {
  const old = o.id && detail?.offers.find(row => row.id === o.id)
  return !!old && old.spuId === o.spuId && old.skuId === o.skuId && old.minOrderQty === o.minOrderQty &&
    Number(old.supplyPrice) === o.supplyPrice && old.quoteUnit === o.quoteUnit && old.supplyCycleDays === o.supplyCycleDays &&
    (old.validFrom || '') === o.validFrom && (old.validTo || '') === o.validTo &&
    (old.remark || '') === o.remark && old.enabled === o.enabled
}

export async function saveSupplier(
  draft: SupplierDraft,
  existing?: SupplierItem,
  dicts?: DictMap,
  detail?: SupplierDetail,
): Promise<SupplierDetail> {
  if (!draft.name.trim()) throw new Error('请填写供应商全称')
  const cooperating = draft.cooperationStatus === 'COOPERATING'
  if (cooperating && !draft.shortName.trim()) throw new Error('正式合作前请填写供应商简称')
  if ((cooperating || draft.creditCode.trim()) && !/^[A-Za-z0-9]{18}$/.test(draft.creditCode.trim()))
    throw new Error('统一社会信用代码须为 18 位字母或数字')
  if (draft.legalPhone && (!/^[+0-9() -]{6,24}$/.test(draft.legalPhone) || draft.legalPhone.replace(/[^0-9]/g, '').length < 6))
    throw new Error('请填写有效的法人联系电话')
  if (draft.leadTimeDays != null && String(draft.leadTimeDays) !== '' &&
      (!Number.isInteger(draft.leadTimeDays) || draft.leadTimeDays < 0 || draft.leadTimeDays > 365))
    throw new Error('预估交期须为 0 至 365 天')
  if (draft.mainCategoryName && !draft.mainCategoryCode &&
      (existing?.mainCategoryCode || existing?.mainCategoryName !== draft.mainCategoryName))
    throw new Error('请从品类档案中选择主营供货品类')
  if (!Number.isInteger(draft.settlementDays) || draft.settlementDays < 0 || draft.settlementDays > 3650)
    throw new Error('账期天数须为 0 至 3650 的整数')
  if (dicts) {
    for (const [field, type, label] of [
      ['supplierType','supplier_type','供应商类型'], ['supplierLevel','supplier_level','供应商等级'],
      ['industry','supplier_industry','所属行业'], ['sourceChannel','supplier_source','供应商来源'],
      ['invoiceType','invoice_type','开票类型'], ['taxRate','tax_rate','税率'],
      ['deliveryMode','delivery_mode','交付方式'], ['settlementMode','settlement_mode','结算方式'],
    ] as const) checkChoice(dicts, type, label, draft[field], existing?.[field])
    const mode = dicts.settlement_mode?.find(o => o.code === draft.settlementMode)
    if ((draft.settlementMode !== (existing?.settlementMode ?? '') || draft.settlementDays !== (existing?.settlementDays ?? 0))
        && draft.settlementDays !== (mode?.days ?? 0)) throw new Error('账期天数与结算方式不符，请重新选择')
  }
  const contacts = draft.contacts
  if (contacts.filter(c => c.isDefault).length > 1) throw new Error('仅可设置一个默认联系人')
  if (draft.bankAccounts.filter(b => b.isDefault).length > 1) throw new Error('仅可设置一个默认结算账户')
  contacts.forEach((c, i) => {
    if (!c.contactName.trim() || !/^1[3-9][0-9]{9}$/.test(c.phone.trim())) throw new Error(`联系人第 ${i + 1} 行请填全姓名和有效的 11 位手机号`)
    if (c.email && !/^[^ @]+@[^ @.]+(?:[.][^ @.]+)+$/.test(c.email)) throw new Error(`联系人第 ${i + 1} 行邮箱格式不正确`)
    if (dicts) checkChoice(dicts, 'supplier_contact_type', '联系人类型', c.contactType, detail?.contacts.find(old => old.id === c.id)?.contactType)
  })
  draft.bankAccounts.forEach((b, i) => {
    if (!b.accountName.trim() || !b.bankName.trim() || !/^[0-9]{6,64}$/.test(b.accountNo.trim()))
      throw new Error(`银行账户第 ${i + 1} 行请填写户名、开户行和 6 至 64 位数字账号`)
    if (b.cnapsCode && !/^[0-9]{12}$/.test(b.cnapsCode)) throw new Error('联行号须为 12 位数字')
  })
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
  const seen = new Set<string>()
  draft.offers.forEach((o, i) => {
    const key = o.spuId + '/' + (o.skuId ?? '')
    if (seen.has(key)) throw new Error('同一商品规格不能重复报价')
    seen.add(key)
    if (unchangedOffer(o, detail)) return
    if (!o.spuId || !o.quoteUnit || o.supplyPrice == null || o.supplyPrice < 0.01 || !/^[0-9]{1,16}(?:[.][0-9]{1,2})?$/.test(String(o.supplyPrice))
        || !Number.isInteger(o.supplyCycleDays) || o.supplyCycleDays < 1 || o.supplyCycleDays > 365)
      throw new Error(`可供应商品第 ${i + 1} 行请选择商品，填写有效单价和 1 至 365 天的供货周期`)
    if (!o.validTo || o.validTo <= today || (o.validFrom && o.validTo < o.validFrom))
      throw new Error(`可供应商品第 ${i + 1} 行到期日须晚于今天且不早于生效日`)
  })
  if (cooperating && !draft.offers.some(o => o.enabled && (!o.validFrom || o.validFrom <= today) && (!o.validTo || o.validTo >= today)))
    throw new Error('正式合作前请至少维护一条有效报价')
  draft.certificates.forEach((c, i) => {
    if (!c.certName?.trim()) throw new Error(`资质第 ${i + 1} 行请填写资质名称`)
    if (!c.certType) throw new Error(`资质第 ${i + 1} 行没有可用的证照类型，请检查字典`)
    if (dicts) checkChoice(dicts, 'supplier_cert_type', '证照类型', c.certType, detail?.certificates.find(old => old.id === c.id)?.certType)
  })
  if (!draft.shortName.trim()) throw new Error('请填写供应商简称')
  if (!draft.creditCode.trim()) throw new Error('请填写统一社会信用代码')
  if (!draft.offers.length) throw new Error('请至少添加 1 条可供应商品')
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
      draft.leadTimeDays === null || String(draft.leadTimeDays) === ''
        ? null
        : Math.max(0, Math.trunc(draft.leadTimeDays)),
    ndaSigned: draft.ndaSigned,
    qaSigned: draft.qaSigned,
    remark: draft.remark.trim() || null,
    contacts: contacts
      .map((c) => ({
        id: c.id,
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
        id: detail?.certificates.find(c => c.id === cert.id)?.id,
        certType: cert.certType,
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
        quoteUnit: o.quoteUnit,
        minOrderQty: Number.isFinite(o.minOrderQty) && o.minOrderQty > 0 ? Math.trunc(o.minOrderQty) : 1,
        supplyCycleDays:
          o.supplyCycleDays,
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
): Promise<SupplierItem> {
  if (enabled && item.cooperationStatus === 'COOPERATING' && (!item.shortName?.trim() || !/^[A-Za-z0-9]{18}$/.test(item.creditCode ?? '') || !(item.offerCount > 0)))
    throw new Error('请先编辑供应商，补齐简称、18 位统一社会信用代码及有效报价，再启用')
  const res = await mutate(basePath + '/' + encodeURIComponent(item.id) + '/status', 'PUT', {
    version: item.version,
    enabled,
  })
  return res.json()
}

export async function deleteSupplier(item: SupplierItem): Promise<void> {
  await mutate(basePath + '/' + encodeURIComponent(item.id) + '?version=' + item.version, 'DELETE')
}

export async function importSuppliers(file: File, mode: 'CREATE' | 'UPSERT', duplicate: 'SKIP' | 'OVERWRITE') {
  if (!/\.(xlsx|xls|csv)$/i.test(file.name) || !file.size || file.size > 2 * 1024 * 1024)
    throw new Error('请选择不超过 2 MB 的非空 .xlsx / .xls / .csv 文件')
  const body = new FormData()
  body.append('file', file)
  const response = await request('/api/admin/v1/master-data/suppliers/import?' + query({ mode, duplicate }), { method: 'POST', body })
  const { created, updated, skipped } = await response.json()
  if (![created, updated, skipped].every(n => Number.isSafeInteger(n) && n >= 0)) throw new Error('导入结果异常，请先核对列表')
  return { created, updated, skipped }
}
