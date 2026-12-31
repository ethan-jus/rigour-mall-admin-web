import { positiveCents, readFinance, type FinanceMoney } from './financeMoney.ts'
import { dictLabels, loadDicts, type DictMap } from './dicts.ts'
import { downloadFile, newRequestKey, query, request } from './http.ts'
import type { Page } from './system.ts'
import type { InvoiceStatus } from './orders.ts'

/** 商户按申请、供应商按应付单进入发票台账。 */
export type InvoiceStage = Exclude<InvoiceStatus, 'NOT_APPLIED'>

/** 发票台账筛选条件，业务类型与票种分别使用独立字典。 */
export interface InvoiceFilters {
  /** 抬头、申请单号或关联业务单号。 */
  keyword?: string
  /** 商户订单或供应商账款。 */
  businessType?: string
  /** 增值税普通发票或专用发票。 */
  invoiceType?: string
}

const codes = ['finance_invoice_status', 'finance_invoice_type', 'finance_invoice_business_type', 'finance_invoice_document_type', 'tax_rate']

/** 按财务菜单授权读取开票相关字典，不依赖订单列表权限。 */
export function invoiceLabels(data: DictMap) {
  return {
    status: dictLabels(data, 'finance_invoice_status'),
    type: dictLabels(data, 'finance_invoice_type'),
    business: dictLabels(data, 'finance_invoice_business_type'),
    document: dictLabels(data, 'finance_invoice_document_type'),
    // 历史税率只用于已存单据回显，编辑表单仅允许选择启用项。
    taxHistory: Object.fromEntries((data.tax_rate ?? []).map(item => [item.code, item.label])),
    tax: dictLabels(data, 'tax_rate'),
  }
}

export type InvoiceLabels = ReturnType<typeof invoiceLabels>

export async function loadInvoiceLabels() {
  const labels = invoiceLabels(await loadDicts(codes, true))
  if (Object.values(labels).some(group => !Object.keys(group).length)) throw new Error('发票字典不完整，请检查系统字典配置。')
  return labels
}

/** 待开票申请允许调整的资料。金额和关联单据由服务端核定。 */
export interface InvoiceEdit {
  /** 开票抬头。 */
  title: string
  /** 纳税人识别号。 */
  taxNo: string | null
  /** 电子发票接收邮箱。 */
  receiveEmail: string | null
  /** 增值税票种编码。 */
  invoiceType: string | null
  /** 公共税率字典编码。 */
  taxRate: string | null
  /** 操作时校验的申请版本。 */
  version: number
}

/** 发票台账记录，进项待开票不生成虚拟开票申请。 */
export interface Invoice extends InvoiceEdit {
  /** 台账查询键，商户使用申请编号，供应商使用应付单号。 */
  requestNo: string
  /** 申请或登记时间，尚未登记的进项为空。 */
  createdAt: string | null
  /** 商户订单为销项、供应商账款为进项。 */
  businessType: 'MERCHANT_ORDER' | 'SUPPLIER_PAYABLE'
  /** 申请企业、个人或供应商名称。 */
  applicant: string | null
  /** 商户发票只关联一笔订单。数组保留历史异常记录的原始关联。 */
  orderNos: string[]
  /** 进项发票关联的供应商账款编号。 */
  payableNo: string | null
  /** 含税开票金额，单位元。 */
  totalAmount: FinanceMoney
  /** 发票台账记录的状态。 */
  status: InvoiceStage
  /** 发票原件上的号码，未登记时为空。 */
  invoiceNo: string | null
  /** 实际开票日期。 */
  issuedAt: string | null
  /** 是否已登记当前原件。 */
  hasFile: boolean
  /** 服务端按授权和单据状态给出的可用操作码。 */
  actions: string[]
}

export interface InvoicePage extends Page<Invoice> {
  /** 分类计数不受业务类型选择影响，金额和税率按已生效的全部条件汇总。 */
  stats: {
    /** 商户订单发票数。 */
    orderCount: number
    /** 供应商进项发票数。 */
    supplierCount: number
    /** 累计含税金额，单位元。 */
    totalAmount: FinanceMoney
    /** 税率编码及对应发票张数。 */
    taxRates: { taxRate: string | null; count: number }[]
  }
}

/** 原型的顶部卡片按开票阶段汇总，筛选条件只改变下方清单及其导出。 */
export function invoiceSummaryQuery(filters: InvoiceFilters) {
  return !!(filters.businessType || filters.invoiceType || filters.keyword?.trim())
}

/** 只处理发票只读字段，空白和通用格式化器返回的长横线均显示半角短横线。 */
export function invoiceText(value?: string | number | null) {
  const text = value == null ? '' : String(value).trim()
  return text && text !== '—' ? text : '-'
}

/** 旧版分布使用破折号表示空税率。财务只在展示时按 0% 处理，原编码留给编辑和保存。 */
function taxKey(code?: string | null) {
  const key = code?.trim()
  return key === '—' ? '' : key
}

/** 发票与供应商账款共用历史税率。未识别的编码和免税均与零税率区分。 */
export function invoiceTaxLabel(labels: InvoiceLabels['taxHistory'] | DictMap['tax_rate'] | null | undefined, code?: string | null) {
  const key = taxKey(code)
  if (!key || key === '0%') return '0%'
  if (!labels) return '未识别'
  const label = Array.isArray(labels) ? labels.find(item => item.code === key)?.label
    : Object.hasOwn(labels, key) ? labels[key] : undefined
  return label || '未识别'
}

export function invoiceTaxOptions(labels: InvoiceLabels, current: string | null) {
  const missing = !taxKey(current)
  const options = [{ code: missing ? current : null, label: '未填写（按 0% 展示）', disabled: false }]
  if (current && !missing && !Object.hasOwn(labels.tax, current)) {
    options.push({ code: current, label: invoiceTaxLabel(labels.taxHistory, current) + '（原值）', disabled: true })
  }
  for (const [code, label] of Object.entries(labels.tax)) options.push({ code, label, disabled: false })
  return options
}

export function invoiceTaxSummary(labels: InvoiceLabels['taxHistory'], rates: InvoicePage['stats']['taxRates'] = []) {
  const counts = new Map<string, number>()
  for (const { taxRate, count } of rates) {
    if (count <= 0) continue
    const label = invoiceTaxLabel(labels, taxRate)
    counts.set(label, (counts.get(label) ?? 0) + count)
  }
  const known = [...counts.keys()].filter(label => label !== '未识别')
  known.sort((a, b) => b.localeCompare(a, 'zh-CN', { numeric: true }))
  const all = counts.has('未识别') ? [...known, '未识别'] : known
  const detail = all.map(label => label + ' ' + counts.get(label) + ' 张').join(' · ')
  return {
    value: known.join(' / ') || (counts.size ? '未识别' : '-'),
    foot: detail || '按商品与供应商',
    detail,
  }
}

export interface InvoiceFile {
  /** 当前发票记录的原件版本序号。 */
  versionNo: number
  /** 原始文件名。 */
  fileName: string
  /** 该版本原件上的发票号码，未登记时为空。 */
  invoiceNo: string | null
  /** 该版本的票面开具时间，未登记时为空。 */
  issuedAt: string | null
  /** 本次读取的私桶临时链接，不持久化。 */
  url: string | null
  /** 原件登记时间。 */
  uploadedAt: string
  /** 该版本上传人姓名，历史缺失时不使用付款人或当前登录人代替。 */
  uploadedByName: string | null
  /** 是否为当前生效的原件。 */
  current: boolean
}

export interface InvoiceDetail extends Invoice {
  /** 当前原件与历史替换记录。 */
  files: InvoiceFile[]
}

const base = '/api/admin/v1/finance/invoices'
const invoicePath = (no: string) => base + '/' + encodeURIComponent(no)

function params(status: InvoiceStage, filters: InvoiceFilters, page?: number, size = 10) {
  return query({ status, keyword: filters.keyword?.trim(), businessType: filters.businessType,
    invoiceType: filters.invoiceType, page, size: page ? size : undefined })
}

export function getInvoices(status: InvoiceStage, filters: InvoiceFilters, page: number, size = 10) {
  return readFinance<InvoicePage>(base + '?' + params(status, filters, page, size))
}

export function exportInvoices(status: InvoiceStage, filters: InvoiceFilters) {
  return downloadFile(base + '/export?' + params(status, filters), '发票台账.xlsx')
}

export async function getInvoice(no: string) {
  const result = await readFinance<InvoiceDetail>(invoicePath(no))
  if (result.requestNo !== no) throw new Error('发票记录编号不匹配，请刷新列表。')
  return result
}

/** 通过受控接口读取特定版本原件，不把后台令牌发给对象存储。 */
export async function getInvoiceFile(no: string, versionNo: number) {
  const response = await request(invoicePath(no) + '/files/' + versionNo)
  const body = await response.blob()
  if (!body.size) throw new Error('未取到发票原件，请稍后重试。')
  return body
}

function validBusinessNo(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(value)
}

/** 先校验原始关联数，不通过去重、过滤或截取首项把异常申请当作单笔申请。 */
export function validInvoiceOrders(numbers: unknown): numbers is [string] {
  return Array.isArray(numbers) && numbers.length === 1 && validBusinessNo(numbers[0])
}

/** 管理端只检查关联结构，订单归属、可开金额与最终资格由服务端复核。 */
export function invoiceOrderNo(row: Invoice) {
  return row.businessType === 'MERCHANT_ORDER' && !row.payableNo && validInvoiceOrders(row.orderNos)
    ? row.orderNos[0] : undefined
}

/** 进项票的查询键须等于唯一的应付单号，不能同时关联商户订单。 */
export function invoicePayableNo(row: Invoice) {
  const no = row.payableNo
  if (row.businessType !== 'SUPPLIER_PAYABLE' || typeof no !== 'string' || !no.trim() || no !== no.trim()) return
  if (row.requestNo !== no || !Array.isArray(row.orderNos) || row.orderNos.length) return
  return no
}

/** 审计展示保留原顺序和重复项，异常值仅作为文本，不能触发跳转。 */
export function invoiceOrderText(numbers: unknown) {
  const text = (no: unknown) => typeof no === 'string' ? invoiceText(no) : '-'
  return Array.isArray(numbers) ? numbers.map(text).join('、') || '-' : text(numbers)
}

export function canOperateInvoice(row: Invoice, code: string, can: (permission: string) => boolean) {
  const page = row.status === 'ISSUED' ? 'invoiceDone' : row.status === 'PENDING' ? 'invoicePending' : null
  if (!page || !code.startsWith(page + '.') || !can(page) || !can(code) ||
      !Array.isArray(row.actions) || !row.actions.includes(code)) return false
  if (row.businessType === 'SUPPLIER_PAYABLE' && !invoicePayableNo(row)) return false
  switch (code) {
    case 'invoicePending.edit': return !!invoiceOrderNo(row)
    case 'invoicePending.issue':
      return row.businessType === 'SUPPLIER_PAYABLE' ? !row.hasFile : !!invoiceOrderNo(row)
    case 'invoiceDone.replace': return row.businessType === 'SUPPLIER_PAYABLE' || !!invoiceOrderNo(row)
    case 'invoicePending.delete': return row.businessType === 'MERCHANT_ORDER'
    case 'invoiceDone.reverse': return row.businessType === 'MERCHANT_ORDER' && !!invoiceOrderNo(row)
      && row.hasFile && !!row.invoiceNo?.trim() && !!row.issuedAt
    case 'invoiceDone.preview': return true
    default: return false
  }
}

/** 同一表单完全相同的失败请求沿用原防重键，变更登记信息或重选文件时另取新键。 */
export function invoiceWriter() {
  let last: { signature: string; file?: File; key: string } | undefined

  async function send(path: string, method: string, data?: object, file?: File) {
    const signature = JSON.stringify([path, method, data])
    if (!last || signature !== last.signature || file !== last.file) last = { signature, file, key: newRequestKey() }
    const headers = new Headers({ 'Idempotency-Key': last.key })
    let body: BodyInit | undefined
    if (file) {
      const form = new FormData()
      form.set('file', file)
      for (const [name, value] of Object.entries(data ?? {})) {
        // 换件时空串表示主动清空票面字段，省略才会沿用旧值。
        if (value != null) form.set(name, String(value))
      }
      body = form
    } else if (data) {
      headers.set('Content-Type', 'application/json')
      body = JSON.stringify(data)
    }
    const response = await request(path, { method, headers, body })
    return response.json() as Promise<{ requestNo: string }>
  }

  return {
    reverse: (row: Invoice, file: File, invoiceNo: string, issuedAt: string, amount: string, reason: string) =>
      send(invoicePath(row.requestNo) + '/reversals', 'POST', { version: row.version, printedNo: row.invoiceNo,
        invoiceNo: invoiceNo.trim(), issuedAt, amount, reason: reason.trim() }, file),
    reopen: (record: ReversalRecord) => {
      const path = invoiceReopenPath(record)
      if (!path) throw new Error('重开申请信息已变更，请刷新红冲记录后核对')
      return send(path, 'POST')
    },
    edit: (no: string, data: InvoiceEdit) => send(invoicePath(no), 'PUT', data),
    remove: (no: string, version: number) => send(invoicePath(no) + '?' + query({ version }), 'DELETE'),
    issue: (no: string, version: number, file: File, invoiceNo: string, issuedAt: string) =>
      send(invoicePath(no) + '/issue', 'POST', { version, invoiceNo: invoiceNo.trim(), issuedAt }, file),
    replace: (no: string, version: number, file: File, invoiceNo: string, issuedAt: string) =>
      send(invoicePath(no) + '/file', 'POST', { version, invoiceNo: invoiceNo.trim(), issuedAt }, file),
    supplier: (no: string, version: number, file: File, invoiceNo: string, issuedAt: string) =>
      send(base + '/supplier/' + encodeURIComponent(no), 'POST', { version, invoiceNo: invoiceNo.trim(), issuedAt }, file),
  }
}

/** 供应商账款反查原件时，校验归属、预览授权和版本。缺少直接后继时不推算替换人。 */
export function supplierInvoiceVersions(detail: InvoiceDetail, payableNo: string) {
  if (detail.status !== 'ISSUED' || !payableNo || invoicePayableNo(detail) !== payableNo) {
    throw new Error('发票与供应商账款不匹配，请刷新账款。')
  }
  if (!Array.isArray(detail.actions) || !detail.actions.includes('invoiceDone.preview')) {
    throw new Error('当前不可查看供应商发票原件。')
  }
  const files = Array.isArray(detail.files) ? detail.files : []
  const current = files.filter(item => item.current)
  if (!detail.hasFile && !files.length) return
  const versions = new Map(files.map(item => [item.versionNo, item]))
  if (!detail.hasFile || current.length !== 1 || versions.size !== files.length ||
      files.some(item => !Number.isSafeInteger(item.versionNo) || item.versionNo < 1 || item.versionNo > current[0]!.versionNo)) {
    throw new Error('供应商发票原件版本异常，请刷新账款核对。')
  }
  const history = files.filter(item => !item.current).sort((a, b) => b.versionNo - a.versionNo)
    .map(file => ({ file, successor: versions.get(file.versionNo + 1) }))
  return { current: current[0]!, history }
}

/** 预览时核对最新版本与权限，已打开的预览下载同一版本，避免换件后下载另一份文件。 */
export async function invoiceOriginal(no: string, versionNo?: number, payableNo?: string) {
  const detail = await getInvoice(no)
  if (payableNo != null || detail.businessType === 'SUPPLIER_PAYABLE') {
    supplierInvoiceVersions(detail, payableNo ?? no)
  }
  if (detail.status !== 'ISSUED' || !Array.isArray(detail.actions) || !detail.actions.includes('invoiceDone.preview')) {
    throw new Error('当前不可查看该发票原件。')
  }
  const files = Array.isArray(detail.files) ? detail.files : []
  const matches = files.filter(f => versionNo == null ? f.current : f.versionNo === versionNo)
  const file = matches[0]
  if (!file) throw new Error('未找到对应版本的发票原件，请刷新后重试。')
  if (matches.length !== 1 || !Number.isSafeInteger(file.versionNo) || file.versionNo < 1 ||
    files.filter(f => f.versionNo === file.versionNo).length !== 1) {
    throw new Error('发票原件版本不明确，请刷新后核对。')
  }
  const body = await getInvoiceFile(no, file.versionNo)
  return { body, file }
}

/** 仅财务历史查询使用。票面号码保留前导零。 */
export interface ReversalRecord {
  requestNo: string
  orderNo: string
  printedNo: string
  redNo: string
  receiptNo: string
  issuedOn: string
  amount: FinanceMoney
  totalAmount: FinanceMoney
  credited: FinanceMoney
  creditedThroughReceipt?: FinanceMoney
  reason: string | null
  hasFile: boolean
  reopenedRequestNo: string | null
  reopenedStatus: string | null
  /** 关联重开申请的当前版本。旧服务未提供时禁止恢复已撤销申请。 */
  reopenedVersion?: number | null
  latest: boolean
  reopenAmount: FinanceMoney | null
  noReissueNeeded: boolean
}

export function reversalHistory(keyword: string, page: number) {
  return readFinance<ReversalRecord[]>(base + '/reversals?' + query({ keyword: keyword.trim(), page }))
}

export function reversalFile(redNo: string, original: boolean) {
  return downloadFile(base + '/reversals/' + encodeURIComponent(redNo) + '/file?original=' + original,
    original ? '原蓝票' : '红字发票')
}

/** 首次重开不传恢复参数。恢复必须使用同一笔红冲记录上的申请号、撤销版本和本次确认净额。 */
export function invoiceReopenPath(record: ReversalRecord) {
  const { redNo, reopenedRequestNo, reopenedStatus, reopenedVersion, reopenAmount } = record
  if (record.latest !== true || record.noReissueNeeded !== false || reopenAmount == null ||
      !validBusinessNo(record.orderNo) || !validBusinessNo(record.requestNo) || !validBusinessNo(redNo)) return
  let cents: bigint
  try {
    cents = positiveCents(reopenAmount)
    const total = positiveCents(record.totalAmount)
    if (cents > total || positiveCents(record.credited) !== total) return
  } catch {
    return
  }
  const path = base + '/reversals/' + encodeURIComponent(redNo) + '/reopen'
  if (reopenedRequestNo == null && reopenedStatus == null && reopenedVersion == null) return path
  if (reopenedStatus !== 'CANCELLED' || typeof reopenedRequestNo !== 'string' || reopenedRequestNo === record.requestNo ||
      !/^KP[1-9]\d{0,18}$/.test(reopenedRequestNo) || reopenedVersion == null ||
      !Number.isSafeInteger(reopenedVersion) || reopenedVersion < 1) return
  return path + '?' + query({
    restoreRequestNo: reopenedRequestNo,
    restoreVersion: reopenedVersion,
    restoreAmount: String(cents / 100n) + '.' + String(cents % 100n).padStart(2, '0'),
  })
}

export function canReopen(record: ReversalRecord, can: (code: string) => boolean) {
  return can('invoiceDone') && can('invoiceDone.reopen') && !!invoiceReopenPath(record)
}
