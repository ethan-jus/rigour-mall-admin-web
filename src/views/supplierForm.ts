import { choices, dictLabel, type DictMap } from '../api/dicts.ts'
import { when } from '../api/system.ts'
import type { SimpleProductOption } from '../api/products.ts'
import { unchangedOffer, type CooperationStatus, type SupplierDetail, type SupplierDraft, type SupplierItem, type SupplierOffer } from '../api/suppliers.ts'

export const tabs = ['基础信息', '法人信息', '可供应商品信息', '联系人', '银行账户', '合作结算信息', '资质证照', '协议与备注', '系统自动生成字段', '平台关联商品']
export const offerNote = '录入该供应商可供应的商品及供货明细；选择商品名称后自动带出编码。到期时间须晚于当前日期。'
export const headers = {
  offers: ['商品名称', '商品编码', '供货周期（天）', '到期时间', '供货单价（元）', '备注', '供货状态'],
  contacts: ['联系人姓名', '联系人类型', '手机号', '邮箱', '是否默认联系人'],
  bankAccounts: ['账户名称', '开户行', '银行账号', '联行号', '是否默认结算账户'],
  certificates: ['资质名称', '证件编号', '有效期', '附件上传'],
}
export const statusLabels: Record<CooperationStatus, string> = {
  COOPERATING: '合作中', PENDING_REVIEW: '待审核', PAUSED: '停止合作', TERMINATED: '停止合作',
}

export function systemFields(s?: SupplierItem) {
  return [
    ['供应商编码', s?.supplierCode || '系统自动生成'],
    ['创建人', s?.creatorName], ['创建时间', s && when(s.createdAt)],
    ['更新人', s?.updaterName], ['更新时间', s && when(s.updatedAt)],
    ['审核人', s?.auditorName], ['审核时间', s?.auditedAt && when(s.auditedAt)], ['审核状态', s?.auditStatus],
  ].map(([name, value]) => [name, value || (s ? '—' : '系统自动写入')])
}

export function detailFields(tab: string, s: SupplierItem, dicts: DictMap) {
  const label = (type: string, code?: string | null) => dictLabel(dicts, type, code)
  switch (tab) {
    case '基础信息': return [
      ['供应商全称', s.name], ['供应商简称', s.shortName], ['统一社会信用代码', s.creditCode],
      ['供应商类型', label('supplier_type', s.supplierType)], ['注册地址', s.registeredAddress],
      ['实际经营地址', s.detailAddress], ['所属行业', label('supplier_industry', s.industry)],
      ['主营供货品类', s.mainCategoryName], ['供应商来源', label('supplier_source', s.sourceChannel)],
      ['供应商等级', label('supplier_level', s.supplierLevel)], ['供应商状态', statusLabels[s.cooperationStatus]],
    ]
    case '法人信息': return [['法人姓名', s.legalPerson], ['法人联系电话', s.legalPhone]]
    case '合作结算信息': return [
      ['结算方式', label('settlement_mode', s.settlementMode)], ['账期天数', String(s.settlementDays)],
      ['开票类型', label('invoice_type', s.invoiceType)], ['税率', label('tax_rate', s.taxRate)],
      ['交付方式', label('delivery_mode', s.deliveryMode)], ['预估交期', s.leadTimeDays == null ? '' : s.leadTimeDays + ' 天'],
    ]
    case '协议与备注': return [
      ['是否签署保密协议', s.ndaSigned ? '已签署' : '未签署'],
      ['是否签署质量协议', s.qaSigned ? '已签署' : '未签署'], ['备注', s.remark],
    ]
    case '系统自动生成字段': return systemFields(s)
    default: return []
  }
}

export function certificateType(dicts: DictMap, name: string) {
  const types = choices(dicts, 'supplier_cert_type')
  return types.find(t => t.label === name.trim())?.code ?? types.find(t => t.code === 'OTHER')?.code ?? ''
}

export function newOffer(): SupplierOffer {
  const expiry = new Date(new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }) + 'T00:00:00Z')
  expiry.setUTCDate(expiry.getUTCDate() + 400)
  return {
    spuId: '', productCode: '', productName: '', supplyPrice: null, quoteUnit: '', minOrderQty: 1,
    supplyCycleDays: 7, validFrom: '', validTo: expiry.toISOString().slice(0, 10), remark: '', enabled: true,
  }
}

// 同名商品需要同时匹配编码，不用名称猜测主档 ID。
export function matchProduct(o: SupplierOffer, products: SimpleProductOption[], byCode = false) {
  if (o.skuId) return
  const matches = products.filter(p => p.name === o.productName?.trim())
  const found = byCode || matches.length > 1 ? matches.find(p => p.code === o.productCode?.trim()) : matches[0]
  o.spuId = found?.id ?? ''
  o.quoteUnit = found?.unitName ?? ''
  if (!byCode) o.productCode = found?.code ?? ''
}

export function supplierIssues(d: SupplierDraft, previous?: SupplierDetail) {
  const errors: { id: string; message: string }[] = []
  const add = (id: string, message: string) => errors.push({ id, message })
  if (!d.name.trim()) add('name', '请填写「供应商全称」')
  if (!d.shortName.trim()) add('shortName', '请填写「供应商简称」')
  if (!d.creditCode.trim()) add('creditCode', '请填写「统一社会信用代码」')
  else if (!/^[0-9A-Za-z]{18}$/.test(d.creditCode)) add('creditCode', '统一社会信用代码应为 18 位字母或数字')
  if (!d.offers.length) add('add-offers', '请至少添加 1 条「可供应商品」')
  const codes = new Set<string>()
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
  d.offers.forEach((o, i) => {
    const row = (key: string, msg: string) => add(key + i, '第 ' + (i + 1) + ' 行' + msg)
    const code = o.productCode?.trim()
    if (!o.productName?.trim()) row('goods', '「商品名称」不能为空')
    if (!code) row('code', '「商品编码」不能为空')
    else if (!o.spuId) row('code', '商品名称与商品编码不匹配')
    else if (!o.skuId && codes.has(code)) row('code', '「商品编码」重复：' + code)
    else if (!o.skuId) codes.add(code)
    if (unchangedOffer(o, previous)) return
    if (!Number.isInteger(o.supplyCycleDays) || o.supplyCycleDays < 1 || o.supplyCycleDays > 365)
      row('cycle', '「供货周期」需为 1~365 的整数')
    if (!o.validTo || o.validTo <= today) row('expire', '「到期时间」必须晚于当前日期')
    if (o.supplyPrice == null || o.supplyPrice < 0.01) row('price', '「供货单价」不能小于 0.01')
  })
  return errors
}
