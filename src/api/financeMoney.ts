import { request } from './http.ts'
import { formatOrderAmount } from './orderDisplay.ts'

/** 普通金额兼容原数值，整数超过 13 位时保留十进制原文，避免分值经浮点解析发生变化。 */
export type FinanceMoney = number | string
const amountFields = new Set(['amount', 'credited', 'creditedThroughReceipt', 'reopenAmount', 'totalAmount', 'paidAmount', 'unpaidAmount', 'transactionAmount'])
const numericLimit = 10 ** 13

/** 仅读取财务接口的金额字段。旧浏览器缺少原始数字文本时阻止展示和提交失真大额。 */
export async function readFinance<T>(path: string): Promise<T> {
  const body = await (await request(path)).text()
  return JSON.parse(body, (key: string, value: unknown, context?: { source?: string }) => {
    if (!amountFields.has(key) || typeof value !== 'number' || Math.abs(value) < numericLimit) return value
    const decimal = context?.source
    if (!decimal || !/^-?\d+(?:\.\d{1,2})?$/.test(decimal)) {
      throw new Error('当前浏览器无法准确读取大额账款，请升级浏览器后重试')
    }
    return decimal
  })
}

/** 大额金额和跨笔合计按十进制文本分组，不再回转成浮点数。 */
export function formatFinanceAmount(value?: FinanceMoney | null) {
  if (typeof value !== 'string') return value == null || Math.abs(value) >= numericLimit ? '—' : formatOrderAmount(value)
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value)
  if (!match) return '—'
  return match[1] + '¥' + match[2].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + (match[3] ?? '').padEnd(2, '0')
}

/** 单笔与数据库 DECIMAL(18,2) 对齐，合计使用不截断的整数分。 */
export function positiveCents(value: FinanceMoney): bigint {
  if (typeof value === 'number' && Math.abs(value) >= numericLimit) throw new Error('账款金额精度不足，请重新查询')
  const match = /^(\d{1,16})(?:\.(\d{1,2}))?$/.exec(String(value))
  if (!match) throw new Error('金额须大于零，整数最多 16 位、小数最多 2 位')
  const result = BigInt(match[1] + (match[2] ?? '').padEnd(2, '0'))
  if (result === 0n) throw new Error('金额须大于零')
  return result
}

export function fromCents(value: bigint): FinanceMoney {
  if (value < 1000000000000000n) return Number(value) / 100
  return String(value / 100n) + '.' + String(value % 100n).padStart(2, '0')
}
