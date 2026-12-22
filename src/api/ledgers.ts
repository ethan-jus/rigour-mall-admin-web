import { readFinance, type FinanceMoney } from './financeMoney.ts'
import type { InvoiceStage } from './invoices.ts'
import type { InvoiceStatus } from './orders.ts'
import { loadDicts } from './dicts.ts'
import { uploadFiles } from './media.ts'
import { safeFileUrl } from './orderDisplay.ts'
import { downloadFile, newRequestKey, query, request } from './http.ts'

/** 应收与应付按单据类型分开授权，显示名称由各自的公共字典提供。 */
export type Ledger = 'receivables' | 'payables'

/** 仅表示账款结清程度。依次为未结清、部分结清、已结清和已关闭。 */
export type LedgerStatus = 'OPEN' | 'PARTIAL_PAID' | 'PAID' | 'CLOSED'

interface Account {
  /** 调整后应收或应付金额，单位元。 */
  amount: FinanceMoney
  /** 已确认金额。 */
  paidAmount: FinanceMoney
  /** 剩余可确认金额。 */
  unpaidAmount: FinanceMoney
  /** 账期到期日或付款到期日。 */
  dueDate: string | null
  /** 收款或付款状态。 */
  status: LedgerStatus
  /** 最近一次确认时间。 */
  confirmedAt: string | null
  /** 用于阻止同时确认同一笔余额。 */
  version: number
  /** 当前账款是否允许确认。 */
  canConfirm: boolean
}

export interface Receivable extends Account {
  /** 服务端核对放行、权限、金额和到账流水后的不可确认原因。 */
  confirmBlockReason?: string | null
  /** 应收单号。 */
  receivableNo: string
  /** 商城订单编号。 */
  orderNo: string
  /** 下单俱乐部，个人订单为空。 */
  clubName: string | null
  /** 下单用户。 */
  buyerName: string | null
  /** 现金支付或账期支付。 */
  payMode: 'CASH' | 'CREDIT' | null
  /** 按服务端业务日期计算的逾期天数。 */
  overdueDays: number
  /** 系统生成的收款单编号，未核销或无法唯一关联时为空。 */
  receiptNo?: string | null
  /** 商户支付流水号，与微信交易号及银行流水号分别存储。 */
  paymentTxnNo?: string | null
  /** 回款证据缺失或不一致时的服务端核验说明。 */
  receiptWarning?: string | null
  /** 经核验且唯一有效的微信交易号或银行流水号。 */
  transactionNo: string | null
  /** 对应核销或渠道到账金额。 */
  transactionAmount: FinanceMoney | null
}

export interface Payable extends Account {
  /** 供应商应付单号。 */
  payableNo: string
  /** 关联采购验收单号。 */
  purchaseNo: string | null
  /** 供应商编码。 */
  supplierCode: string
  /** 供应商全称。 */
  supplierName: string | null
  /** 供应商简称。 */
  supplierShortName: string | null
  /** 采购商品摘要。 */
  goods: string | null
  /** 结算方式编码。 */
  settlementMode: string | null
  /** 税率字典编码。 */
  taxRate: string | null
  /** 供应商开票类型。 */
  invoiceType: string | null
  /** 无进项记录时为 NOT_APPLIED（尚未上传），仅显式待开和已登记记录可进入发票台账。 */
  invoiceStatus: InvoiceStatus
  /** 无记录时为空，待开或已登记进项按应付单号反查。 */
  invoiceRequestNo: string | null
  /** 已上传的供应商发票号码。 */
  invoiceNo: string | null
  /** 供应商票面开具时间，未登记时为空。 */
  invoiceIssuedAt: string | null
  /** 已结清账款能否单独补传凭证。 */
  canSupplement: boolean
}

/* 无记录的应付可直接登记进项，已有记录必须反查到当前应付。付款与开票状态彼此独立。 */
export function canUploadPayableInvoice(row: Payable, can: (code: string) => boolean) {
  if (!can('payables') || !can('payables.invoice') || row.status === 'CLOSED' || !row.payableNo?.trim()) return false
  if (row.invoiceStatus === 'NOT_APPLIED') return row.invoiceRequestNo == null
  return (row.invoiceStatus === 'PENDING' || row.invoiceStatus === 'ISSUED') && row.invoiceRequestNo === row.payableNo
}

export interface LedgerSummary {
  /** 应收或应付金额总计。 */
  totalAmount: FinanceMoney
  /** 已收或已付金额总计。 */
  paidAmount: FinanceMoney
  /** 未收账期金额或供应商未付金额总计。 */
  unpaidAmount: FinanceMoney
  /** 逾期应收订单数。 */
  overdueCount: number
  /** 当前筛选范围内明确待开票的应付单数，不含尚未上传且无进项记录的账款。 */
  pendingInvoiceCount: number
  /** 待收付笔数。 */
  openCount: number
  /** 部分收付笔数。 */
  partialCount: number
  /** 已结清笔数。 */
  paidCount: number
  /** 关闭笔数。 */
  closedCount: number
}

export interface LedgerPage<T> {
  /** 当前页单据。 */
  items: T[]
  /** 符合当前筛选条件的单据数。 */
  total: number
  /** 当前页码，从 1 开始。 */
  page: number
  /** 每页记录数。 */
  size: number
  /** 金额、逾期和待开票按已提交筛选跨页统计，收付页签数只排除收付状态条件。 */
  summary: LedgerSummary
}

export interface VoucherImage {
  /** 私桶对象键。 */
  file_key: string
  /** 当前查看人本次获取的临时地址。 */
  url: string
}

export interface LedgerEntry {
  /** 本次凭证编号。 */
  voucherNo: string
  /** 关联交易流水号。 */
  transactionNo: string | null
  /** 本笔金额，单独补传时为空。 */
  amount: FinanceMoney | null
  /** 本笔确认时间。 */
  confirmedAt: string
  /** 本次操作人。 */
  operatorName: string | null
  /** 是否仅补传凭证。 */
  supplement: boolean
  /** 当前凭证的图片。 */
  attachments: VoucherImage[]
}

export interface LedgerDetail {
  /** 账款主单。 */
  account: Receivable | Payable
  /** 逐笔收付及凭证补传记录。 */
  history: LedgerEntry[]
}

export interface LedgerFilters {
  /** 按关联单号或客户、供应商名称搜索。 */
  keyword?: string
  /** 收付状态。 */
  status?: LedgerStatus
  /** 应收支付方式。 */
  payMode?: string
  /** 应付结算方式。 */
  settlementMode?: string
  /** 进项筛选只支持待开票和已开票，尚未上传仅在详情展示。 */
  invoiceStatus?: InvoiceStage
}

export interface Confirmation {
  /** 打开表单时的账款版本。 */
  version: number
  /** 实际交易流水号。 */
  transactionNo: string
  /** 本次入账金额，单位元。 */
  amount: FinanceMoney
  /** 仅提交私桶键，不保存签名地址。 */
  fileKeys: string[]
}

const base = '/api/admin/v1/finance/'
const accountPath = (kind: Ledger, no: string) => base + kind + '/' + encodeURIComponent(no)

function params(kind: Ledger, filters: LedgerFilters, page?: number) {
  return query({
    keyword: filters.keyword?.trim(), status: filters.status, page, size: page ? 10 : undefined,
    ...(kind === 'receivables' ? { payMode: filters.payMode } : { settlementMode: filters.settlementMode, invoiceStatus: filters.invoiceStatus }),
  })
}

export function getLedger<K extends Ledger>(kind: K, filters: LedgerFilters, page = 1) {
  return readFinance<LedgerPage<K extends 'receivables' ? Receivable : Payable>>(base + kind + '?' + params(kind, filters, page))
}

export function getLedgerDetail(kind: Ledger, no: string) {
  return readFinance<LedgerDetail>(accountPath(kind, no))
}

/** 预览已登记凭证时重查本单，避免使用过期私链或按列表位置取错附件。 */
export async function voucherPreviewUrl(kind: Ledger, no: string, key: string) {
  const { account, history } = await getLedgerDetail(kind, no)
  const matches = kind === 'receivables' ? 'receivableNo' in account && account.receivableNo === no
    : 'payableNo' in account && account.payableNo === no
  if (!matches) throw new Error('账款编号不匹配，请重新打开详情')
  const image = history.flatMap(record => record.attachments).find(item => item.file_key === key)
  const url = safeFileUrl(image?.url)
  if (!url) throw new Error('未找到可预览的凭证，请刷新详情')
  return url
}

export function exportLedger(kind: Ledger, filters: LedgerFilters) {
  const search = params(kind, filters)
  return downloadFile(base + kind + '/export' + (search ? '?' + search : ''),
    kind === 'receivables' ? '订单账款台账.xlsx' : '供应商付款台账.xlsx')
}

/** 表单独享一次写入会话。网络异常重试沿用原键，更换流水或凭证后再生成新键。 */
export function ledgerWriter() {
  let last: { path: string; body: string; key: string } | undefined
  async function submit(path: string, data: object, expected = 1) {
    const body = JSON.stringify(data)
    if (last?.path !== path || last.body !== body) last = { path, body, key: newRequestKey() }
    const response = await request(path, {
      method: 'POST', body,
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': last.key },
    })
    const result = await response.json() as { confirmedCount: number }
    if (result?.confirmedCount !== expected) throw new Error('账款回执笔数与提交不符，请刷新核对收付款历史')
    return result
  }
  return {
    confirm: (kind: Ledger, no: string, data: Confirmation) => submit(accountPath(kind, no) + '/confirm', data),
    supplement: (payableNo: string, version: number, fileKeys: string[]) =>
      submit(accountPath('payables', payableNo) + '/vouchers', { version, fileKeys }),
    batch: (items: (Confirmation & { receivableNo: string })[]) => submit(base + 'receivables/batch-confirm', { items }, items.length),
  }
}

export const statusGroup = {
  receivables: 'finance_receivable_status',
  payables: 'finance_payable_status',
} as const

export async function ledgerDicts(kind: Ledger) {
  const codes = kind === 'receivables'
    ? [statusGroup[kind], 'trade_order_pay_mode']
    : [statusGroup[kind], 'settlement_mode', 'invoice_type', 'tax_rate', 'finance_invoice_status']
  const labels = await loadDicts(codes, true)
  if (codes.some(code => !labels[code]?.length)) throw new Error('账款字典不完整，请检查公共字典配置')
  return labels
}

/** 凭证按账款上传到私桶，不借用商品图片接口。 */
export async function uploadVoucher(kind: Ledger, no: string, file: File) {
  const image = await uploadFiles<VoucherImage>(accountPath(kind, no) + '/attachments', [file], 'file')
  if (!image?.file_key) throw new Error('未收到凭证文件标识，请重新上传')
  return image
}
