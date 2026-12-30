import { RowError } from '../api/rowError.ts'
import type { CustomerAcceptance, FulfillmentTask, TaskTarget } from '../api/inventory.ts'
import { timestamp } from './stockPlan.ts'

export function acceptanceDraft(task: FulfillmentTask) {
  // 两列都留空，仓管须逐行核对，不能把未填的短少件数推算成拒收或签收。
  const quantities: { acceptedQty: number | ''; rejectedQty: number | '' }[] =
    task.lines.map(() => ({ acceptedQty: '', rejectedQty: '' }))
  const proofKeys: string[] = []
  return { localTime: '', proofKeys, quantities }
}

export function acceptAll(task: FulfillmentTask, draft: ReturnType<typeof acceptanceDraft>) {
  if (!canRegister(task) || draft.quantities.some(row => row.acceptedQty !== '' || row.rejectedQty !== '')) return
  draft.quantities = task.lines.map(line => ({ acceptedQty: line.shippedQty, rejectedQty: 0 }))
}

export function canRegister(task: FulfillmentTask) {
  return task.stage === 'SHIPPED' && task.canAccept === true && !task.tradeReceiptStatus &&
    !!task.shipmentNo && !!task.shippedAt && !task.acceptanceNo
}

export function canDispatch(task: FulfillmentTask, actions: string[]) {
  return task.stage === 'READY_TO_SHIP' && task.canShip && actions.includes('warehouseDetail.ship')
}

function inventoryAction(task: FulfillmentTask, actions: string[]) {
  if (canDispatch(task, actions)) return '办理出库'
  if (canRegister(task) && actions.includes('warehouseDetail.accept')) return '登记签收'
  if (task.acceptanceNo && task.lines?.some(line => (line.rejectedQty ?? 0) > 0)) return '查看签收记录'
  if (task.tradeReceiptStatus === 'EXCEPTION') return '核对签收'
}

export function taskAction(task: FulfillmentTask, actions: string[]) {
  const action = inventoryAction(task, actions)
  if (action) return action
  if (task.stage === 'WAITING_STOCK') return '查看缺货详情'
  if (task.stage === 'READY_TO_SHIP') return '查看出库详情'
  return task.acceptanceNo ? '查看签收记录' : '查看配送详情'
}

export function taskLink(
  target: TaskTarget, tasks: { items: FulfillmentTask[]; total: number } | undefined,
  actions: string[], context: 'inventory' | 'detail' = 'detail',
) {
  const task = tasks?.items.find(row => target.taskNo ? row.taskNo === target.taskNo : row.shipmentNo === target.shipmentNo)
  // 库存行已有单据详情，预取不全时仍可从详情按单号精查。
  if (context === 'inventory') return task && inventoryAction(task, actions)
  if (task) return taskAction(task, actions)
  if (tasks && tasks.items.length === tasks.total) return
  return target.taskNo ? '查看出库详情' : '查看配送详情'
}

type Draft = ReturnType<typeof acceptanceDraft>

function quantityError({ acceptedQty, rejectedQty }: Draft['quantities'][number], shipped: number) {
  if (acceptedQty === '' || rejectedQty === '') return '请填写实签和拒收件数，没有的填 0'
  if (!Number.isInteger(acceptedQty) || !Number.isInteger(rejectedQty) || acceptedQty < 0 || rejectedQty < 0) {
    return '实签和拒收件数须填写非负整数'
  }
  if (shipped <= 0) return '实发件数异常，请返回列表核实'
  if (acceptedQty + rejectedQty !== shipped) return '实签与拒收合计应为 ' + shipped + ' 件，请核清差异'
}

export function acceptanceTimeError(shippedAt: string | null, localTime: string, now = Date.now()) {
  if (!localTime) return '请填写实际签收时间'
  if (!shippedAt) return '请核对本批出库时间'
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/.test(localTime)) {
    return '请填写客户实际签收时间'
  }
  const accepted = Date.parse(localTime + '+08:00')
  const input = localTime.length === 16 ? localTime + ':00' : localTime.slice(0, 19)
  if (!Number.isFinite(accepted) || timestamp(new Date(accepted).toISOString()).replace(' ', 'T') !== input) {
    return '签收时间无效'
  }
  // 接口出库时间精确到微秒。浏览器只能录到毫秒，截断后的同一毫秒仍可能早于出库。
  const shipped = Date.parse(shippedAt)
  const subMillisecond = /\.\d{3}\d*[1-9]\d*(Z|[+-]\d\d:\d\d)$/.test(shippedAt)
  if (!Number.isFinite(shipped) || accepted < shipped || (accepted === shipped && subMillisecond)) {
    return '签收时间不能早于出库时间，请核对时间或稍后重选“此刻”'
  }
  if (accepted > now) return '签收时间不能晚于当前时间'
}

export function acceptanceStep(task: FulfillmentTask, draft: Draft, mode: 'all' | 'manual' | undefined, now = Date.now()) {
  if (!mode) return { field: 'mode', message: '请先选择签收结果' }
  if (!task.lines.length || task.lines.length !== draft.quantities.length) {
    return { field: 'mode', message: '实发明细不完整，请返回列表刷新' }
  }
  for (const [index, line] of task.lines.entries()) {
    const error = quantityError(draft.quantities[index], line.shippedQty)
    if (error) return { field: 'quantity', index, message: '第 ' + (index + 1) + ' 行，' + error }
  }
  const error = acceptanceTimeError(task.shippedAt, draft.localTime, now)
  if (error) return { field: 'time', message: error }
  if (!draft.proofKeys.length) return { field: 'proof', message: '请上传签收单或有效物流回单' }
}

export function acceptanceBody(
  task: FulfillmentTask, draft: Draft, requestKey: string, now = Date.now(),
): CustomerAcceptance {
  if (!canRegister(task) || !task.shipmentNo || !task.shippedAt) throw new Error('当前任务不可登记签收，请刷新后核对')
  const { localTime, proofKeys, quantities } = draft
  const error = acceptanceTimeError(task.shippedAt, localTime, now)
  if (error) throw new Error(error)
  const accepted = Date.parse(localTime + '+08:00')
  if (!proofKeys.length || proofKeys.length > 10 || new Set(proofKeys).size !== proofKeys.length ||
      proofKeys.some(key => typeof key !== 'string' || !key.trim())) {
    throw new Error('请上传 1 至 10 张有效签收凭证')
  }
  if (!task.lines.length || task.lines.length !== quantities.length) throw new Error('请核对本批所有实发明细')
  const lines = task.lines.map(({ itemKind, lineId, shippedQty }, index) => {
    const row = quantities[index]
    const error = quantityError(row, shippedQty)
    if (error) throw new RowError(index, error)
    return { itemKind, lineId, acceptedQty: Number(row.acceptedQty), rejectedQty: Number(row.rejectedQty) }
  })
  return {
    requestKey, version: task.version, shipmentNo: task.shipmentNo,
    acceptedAt: new Date(accepted).toISOString(), proofKeys: [...proofKeys], lines,
  }
}
