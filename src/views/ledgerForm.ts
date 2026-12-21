import { fromCents, positiveCents } from '../api/financeMoney.ts'
import type { Confirmation, Payable, Receivable } from '../api/ledgers.ts'

export interface LedgerForm {
  /** 输入原文，提交前严格检查两位小数，不四舍五入。 */
  amount: string
  /** 账期收款或供应商付款的真实流水号。 */
  transactionNo: string
  /** 本次上传成功的凭证对象键。 */
  fileKeys: string[]
}

/** 完整保留服务端校验，旧账部分到账只能查历史。 */
export function collectionBlockReason(row: Receivable) {
  const reason = row.confirmBlockReason?.trim()
  if (reason) return reason
  if (row.status === 'CLOSED') return '账款已关闭'
  if (row.payMode === 'CASH') return '现金订单由系统自动核销'
  if (row.status === 'PAID') return '账款已结清'
  if (row.status === 'PARTIAL_PAID' || Number(row.paidAmount) > 0) return '已有收款记录，请核对收款历史'
  if (row.payMode !== 'CREDIT' || row.status !== 'OPEN' || row.paidAmount !== 0 || !(Number(row.unpaidAmount) > 0) || !row.canConfirm) {
    return '当前账款不可确认，请核对放行状态与到账流水'
  }
  return ''
}

/** 账期可能通过微信或银行收款。来源异常时不能据缺失的支付流水推断为银行收款。 */
export function receiptTransactionLabel(row: Receivable) {
  if (row.payMode === 'CASH' || row.paymentTxnNo?.trim()) return '微信交易号'
  return row.receiptWarning?.trim() ? '交易流水号' : '银行流水号'
}

/** 只展示已核销的内部收款原号。历史编号原样保留，渠道流水不能补位。 */
export function postedReceiptNo(row: Receivable) {
  if (row.status !== 'PAID' || !(Number(row.paidAmount) > 0) || row.unpaidAmount !== 0) return ''
  return row.receiptNo?.trim() ? row.receiptNo : ''
}

/** 仅展示有效的未结清账期逾期天数，列表和详情使用同一口径。 */
export function receivableOverdueDays(row: Receivable) {
  if (row.receiptWarning?.trim() || row.payMode !== 'CREDIT' || row.status === 'PAID' || row.status === 'CLOSED') return 0
  return Number.isInteger(row.overdueDays) && row.overdueDays > 0 ? row.overdueDays : 0
}

export function canCollect(row: Receivable) {
  return !collectionBlockReason(row)
}

/** 逐笔转整数分后合计，不对原数据截断或四舍五入。 */
export function collectionTotal(items: Receivable[]) {
  try {
    return fromCents(items.reduce((sum, row) => sum + positiveCents(row.unpaidAmount), 0n))
  } catch {
    return null
  }
}

export function ledgerForm(row: Receivable | Payable): LedgerForm {
  const verified = 'receivableNo' in row && !!row.transactionNo
  const amount = verified ? row.transactionAmount : row.unpaidAmount
  return {
    amount: amount == null ? '' : String(amount),
    transactionNo: verified ? row.transactionNo || '' : '',
    fileKeys: [],
  }
}

export function validateConfirmation(row: Receivable | Payable, form: LedgerForm): Confirmation {
  if ('receivableNo' in row && row.confirmBlockReason?.trim()) throw new Error(row.confirmBlockReason.trim())
  if ('receivableNo' in row && row.payMode === 'CASH') throw new Error('现金订单由系统自动核销，无需手动确认')
  if ('receivableNo' in row ? !canCollect(row) : !row.canConfirm || !['OPEN', 'PARTIAL_PAID'].includes(row.status)) {
    throw new Error('该账款当前不可确认，请刷新列表')
  }
  const transactionNo = form.transactionNo
  if (!transactionNo || transactionNo.length > 128 || /[\s\p{Cc}]/u.test(transactionNo)) {
    throw new Error('请填写交易流水号，最多 128 个字符，不能含空格或控制字符')
  }
  const amount = positiveCents(form.amount.trim())
  const balance = positiveCents(row.unpaidAmount)
  if (amount > balance) throw new Error('本次金额不得超过剩余金额')
  if ('receivableNo' in row) {
    if (amount !== balance) throw new Error('账期订单须一次全额收款')
    if (row.transactionNo && (!row.transactionAmount || row.transactionNo !== transactionNo ||
        amount !== positiveCents(row.transactionAmount))) throw new Error('请核对支付流水号及实付金额')
  }
  return { version: row.version, transactionNo, amount: fromCents(amount), fileKeys: form.fileKeys }
}

/** 每个勾选项对应独立的核销流水，不允许复用或遗漏。 */
export function validateBatch(lines: { account: Receivable; form: LedgerForm }[]) {
  if (!lines.length || lines.length > 100) throw new Error('请选择 1 至 100 笔可确认账款')
  const numbers = new Set<string>()
  const transactions = new Set<string>()
  return lines.map(({ account, form }) => {
    const { receivableNo } = account
    try {
      const command = validateConfirmation(account, form)
      if (numbers.has(receivableNo)) throw new Error('账款编号重复')
      if (transactions.has(command.transactionNo)) throw new Error('交易流水号重复')
      numbers.add(receivableNo)
      transactions.add(command.transactionNo)
      return { receivableNo, ...command }
    } catch (error) {
      throw new Error(receivableNo + ' · ' + (error instanceof Error ? error.message : '请核对账款'))
    }
  })
}
