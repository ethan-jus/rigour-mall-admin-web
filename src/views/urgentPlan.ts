import { onScopeDispose, shallowRef } from 'vue'
import { getOrder, type OrderDetail, type OrderFulfillment } from '../api/orders.ts'
import { getPlan, type Plan } from '../api/stockPlans.ts'
import { toast } from '../toast.ts'

export type OrderSource = Pick<Plan, 'sourceOrderNo' | 'sourceItemKind' | 'sourceLineId'>
export type FulfillmentLine = OrderFulfillment['lines'][number]

function validId(id: unknown): id is string {
  return typeof id === 'string' && /^[1-9]\d*$/.test(id)
}

// 实购与赠品来自不同表，长整型行号须按原字符串比对。
function matches(source: OrderSource, orderNo: string, kind: string | null | undefined, id: string) {
  return !!orderNo && source.sourceOrderNo === orderNo && (kind === 'SALE' || kind === 'GIFT') &&
    source.sourceItemKind === kind && validId(id) && source.sourceLineId === id
}

export function locateSource(detail: OrderDetail, source: OrderSource) {
  const { orderNo } = detail.order
  const items = detail.items.filter(item => matches(source, orderNo, item.itemKind, item.orderItemId))
  const lines = detail.fulfillment?.lines?.filter(line => matches(source, orderNo, line.itemKind, line.lineId))
  const cancelled = detail.fulfillment?.stage === 'CANCELLED'
  const item = items.length === 1 ? items[0] : undefined
  const line = !cancelled && lines?.length === 1 ? lines[0] : undefined
  const message = cancelled ? '原单履约已撤销' : !item || !line ? '本次加急来源行暂无法完整定位，请核对原单。' : ''
  return { item, line, message }
}

/** 两个内层列表分别定位。外层空间够时同时展示两行，否则优先看完整的履约数量。 */
export function scrollToSource(detail: HTMLElement) {
  const item = detail.querySelector('.source-row')
  const target = detail.querySelector('.source-line') ?? detail.querySelector('.fulfillment')
  item?.scrollIntoView({ block: 'center', inline: 'nearest' })
  target?.scrollIntoView({ block: 'center', inline: 'nearest' })
  const body = detail.parentElement
  if (!item || !target || !body) return
  const top = item.getBoundingClientRect().top
  const bottom = target.getBoundingClientRect().bottom
  if (bottom - top <= body.clientHeight) {
    body.scrollTop += (top + bottom - body.clientHeight) / 2 - body.getBoundingClientRect().top
  }
}

export function planLink(line: FulfillmentLine) {
  const { urgentPlanNo, urgentPlanId, urgentPlanView, itemKind, lineId } = line
  if (!urgentPlanNo || !validId(urgentPlanId) || !validId(lineId) || (itemKind !== 'SALE' && itemKind !== 'GIFT') ||
      (urgentPlanView !== 'stock-plans' && urgentPlanView !== 'arrivals')) return
  return { view: urgentPlanView, id: urgentPlanId }
}

export async function loadLinkedPlan(orderNo: string, line: FulfillmentLine, signal?: AbortSignal) {
  const link = planLink(line)
  if (!link) throw new Error('缺少加急计划关联信息，请重新打开订单')
  const detail = await getPlan(link.view, link.id, signal)
  const { plan } = detail
  if (plan.id !== link.id || plan.planNo !== line.urgentPlanNo || !matches(plan, orderNo, line.itemKind, line.lineId) ||
      (link.view === 'arrivals' && plan.status !== 'APPROVED')) {
    throw new Error('加急计划与当前订单行不匹配，请重新打开订单')
  }
  return { detail, arrivals: link.view === 'arrivals' }
}

/** 字典加载后，原单正文请求随只读弹窗关闭。当前请求的失败交给订单弹窗提示并重试。 */
export function useSourceOrder(orderNo: string) {
  const controller = new AbortController()
  const close = () => controller.abort()
  onScopeDispose(close)
  async function load() {
    try {
      const result = await getOrder(orderNo, controller.signal)
      if (!controller.signal.aborted) return result
    } catch (error) {
      if (!controller.signal.aborted) throw error
    }
  }
  return { load, close }
}

/** 关联只读查询不占用父页的提交锁。切换、关闭或卸载后忽略迟到的结果与错误。 */
export function useLinkedDetail<T>() {
  const current = shallowRef<T>()
  let pending: AbortController | undefined
  function close() {
    pending?.abort()
    pending = undefined
    current.value = undefined
  }
  async function open(load: (signal: AbortSignal) => Promise<T>) {
    close()
    pending = new AbortController()
    const { signal } = pending
    try {
      const result = await load(signal)
      if (!signal.aborted) current.value = result
    } catch (error) {
      if (!signal.aborted) toast(error instanceof Error ? error.message : '关联查询失败，请重试', 'error')
    } finally {
      if (!signal.aborted) pending = undefined
    }
  }
  onScopeDispose(close)
  return { current, open, close }
}
