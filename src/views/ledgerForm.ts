import type { Confirmation, Payable, Receivable } from '../api/ledgers.ts'

export interface LedgerForm {
  /** 输入原文，提交前严格检查两位小数，不四舍五入。 */
  amount: string
  /** 账期收款或供应商付款的真实流水号。 */
  transactionNo: string
  /** 本次上传成功的凭证对象键。 */
  fileKeys: string[]
}

/** 现金由系统自动核销。账期只允许整单确认，历史部分到账保留只读。 */
export function canCollect(row: Receivable) {
  return row.canConfirm && row.payMode === 'CREDIT' && row.status === 'OPEN' && row.paidAmount === 0 && row.unpaidAmount > 0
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

function cents(value: string): number {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw new Error('金额须大于零且最多保留两位小数')
  const [yuan, fraction = ''] = value.split('.')
  const result = Number(yuan + fraction.padEnd(2, '0'))
  if (!Number.isSafeInteger(result) || result <= 0 || (result / 100).toFixed(2) !== Number(yuan) + '.' + fraction.padEnd(2, '0')) {
    throw new Error('金额超出可确认范围')
  }
  return result
}

export function validateConfirmation(row: Receivable | Payable, form: LedgerForm): Confirmation {
  if ('receivableNo' in row && row.payMode === 'CASH') throw new Error('现金订单由系统自动核销，无需手动确认')
  if ('receivableNo' in row ? !canCollect(row) : !row.canConfirm || !['OPEN', 'PARTIAL_PAID'].includes(row.status)) {
    throw new Error('该账款当前不可确认，请刷新列表')
  }
  const transactionNo = form.transactionNo.trim()
  if (!transactionNo || transactionNo.length > 128 || /[\s\p{Cc}]/u.test(transactionNo)) {
    throw new Error('请填写交易流水号，最多 128 个字符，不能含空格或控制字符')
  }
  const amount = cents(form.amount.trim())
  const balance = cents(String(row.unpaidAmount))
  if (amount > balance) throw new Error('本次金额不得超过剩余金额')
  if ('receivableNo' in row) {
    if (amount !== balance) throw new Error('账期订单须一次全额收款')
    if (row.transactionNo && (!row.transactionAmount || row.transactionNo !== transactionNo ||
        amount !== cents(String(row.transactionAmount)))) throw new Error('请核对支付流水号及实付金额')
  }
  return { version: row.version, transactionNo, amount: amount / 100, fileKeys: form.fileKeys }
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
