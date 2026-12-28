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
  return task.stage === 'SHIPPED' && task.canAccept === true && !!task.shipmentNo && !!task.shippedAt && !task.acceptanceNo
}

export function canDispatch(task: FulfillmentTask, actions: string[]) {
  return task.stage === 'READY_TO_SHIP' && task.canShip && actions.includes('warehouseDetail.ship')
}

export function taskAction(task: FulfillmentTask, actions: string[]) {
  if (task.stage === 'WAITING_STOCK') return '查看缺货详情'
  if (task.stage === 'READY_TO_SHIP') {
    return canDispatch(task, actions) ? '办理出库' : '查看出库详情'
  }
  if (task.acceptanceNo) return '查看签收记录'
  return canRegister(task) && actions.includes('warehouseDetail.accept') ? '登记签收' : '核对签收'
}

export function taskLink(target: TaskTarget, tasks: { items: FulfillmentTask[]; total: number } | undefined, actions: string[]) {
  const task = tasks?.items.find(row => target.taskNo ? row.taskNo === target.taskNo : row.shipmentNo === target.shipmentNo)
  if (task) return taskAction(task, actions)
  // 只有查全本仓任务时才能判断单据无法定位。
  if (tasks && tasks.items.length === tasks.total) return
  return target.taskNo ? '查看出库详情' : '核对签收'
}

export function acceptanceBody(
  task: FulfillmentTask, draft: ReturnType<typeof acceptanceDraft>, requestKey: string, now = Date.now(),
): CustomerAcceptance {
  if (!canRegister(task) || !task.shipmentNo || !task.shippedAt) throw new Error('当前任务不可登记签收，请刷新后核对')
  const { localTime, proofKeys, quantities } = draft
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/.test(localTime)) {
    throw new Error('请填写客户实际签收时间')
  }
  const accepted = Date.parse(localTime + '+08:00')
  const input = localTime.length === 16 ? localTime + ':00' : localTime.slice(0, 19)
  if (!Number.isFinite(accepted) || timestamp(new Date(accepted).toISOString()).replace(' ', 'T') !== input) {
    throw new Error('签收时间无效')
  }
  // 接口出库时间精确到微秒。浏览器只能录到毫秒，截断后的同一毫秒仍可能早于出库。
  const shipped = Date.parse(task.shippedAt)
  const subMillisecond = /\.\d{3}\d*[1-9]\d*(Z|[+-]\d\d:\d\d)$/.test(task.shippedAt)
  if (!Number.isFinite(shipped) || accepted < shipped || (accepted === shipped && subMillisecond)) {
    throw new Error('签收时间不能早于出库时间，请核对秒和毫秒')
  }
  if (accepted > now) throw new Error('签收时间不能晚于当前时间')
  if (!proofKeys.length || proofKeys.length > 10 || new Set(proofKeys).size !== proofKeys.length ||
      proofKeys.some(key => typeof key !== 'string' || !key.trim())) {
    throw new Error('请上传 1 至 10 张有效签收凭证')
  }
  if (!task.lines.length || task.lines.length !== quantities.length) throw new Error('请核对本批所有实发明细')
  const lines = task.lines.map(({ itemKind, lineId, shippedQty }, index) => {
    const { acceptedQty, rejectedQty } = quantities[index]
    if (acceptedQty === '' || rejectedQty === '' || !Number.isInteger(acceptedQty) || !Number.isInteger(rejectedQty) ||
        acceptedQty < 0 || rejectedQty < 0) throw new RowError(index, '实签和拒收件数须填写非负整数')
    if (acceptedQty + rejectedQty !== shippedQty || shippedQty <= 0) {
      throw new RowError(index, '实签与拒收之和必须等于实发件数，请先核清差异')
    }
    return { itemKind, lineId, acceptedQty, rejectedQty }
  })
  return {
    requestKey, version: task.version, shipmentNo: task.shipmentNo,
    acceptedAt: new Date(accepted).toISOString(), proofKeys: [...proofKeys], lines,
  }
}
