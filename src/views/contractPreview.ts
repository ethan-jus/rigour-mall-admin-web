import type { OrderContract } from '../api/orderSettings'

/** 只展开模板预览。签署原文和副本不能再次套用变量，未留存的事实也不能从现行配置推断。 */
export function previewText(body: string, variables: readonly string[] = [], context: {
  days?: number
  orderNo?: string
  archive?: OrderContract
}) {
  const archived = context.orderNo && context.archive?.orderNo === context.orderNo ? context.archive : undefined
  const days = archived?.creditDays ?? context.days
  const known = new Map<string, string | undefined>([
    ['账期天数', days != null && Number.isInteger(days) && days > 0 ? String(days) : undefined],
    ['订单编号', context.orderNo],
    ['合同编号', archived?.contractNo],
    ['用户姓名', archived?.signerName ?? undefined],
    ['账期到期日', archived?.dueDate ?? undefined],
    ['应付金额', typeof archived?.amount === 'number' && Number.isFinite(archived.amount)
      ? '¥' + archived.amount.toFixed(2) : undefined],
  ])
  const allowed = new Set(variables)
  return body.replace(/\{\{([^{}]+)\}\}/g, (original, key: string) => {
    if (!allowed.has(key)) return original
    return known.get(key)?.trim() || '【' + key + (context.orderNo ? '未留存' : '待确认') + '】'
  })
}
