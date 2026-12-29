import { query, request } from './http.ts'

export interface TrackingSource {
  kind: 'CUSTOMER' | 'TRANSFER' | 'PURCHASE' | 'RETURN_SHIP' | 'EXCHANGE_SHIP'
  no: string
  orderNo?: string
  planId?: string
  arrivals?: boolean
  warehouseId?: string
  itemId?: string
}

export interface Progress {
  label: string
  time?: string | null
}

export interface Trace {
  shippedAt?: string
  acceptedAt?: string
  completedAt?: string
  needsCheck?: boolean
  canCorrectPhone?: boolean
  subscription: string
  state?: string
  syncedAt?: string
  signedAt?: string
  message?: string
  nodes: { time: string; context: string }[]
}

export function receiptProgress(data?: Trace, signedQty?: number, unverified?: boolean): Progress[] {
  const rows: Progress[] = []
  if (data?.needsCheck) {
    rows.push({ label: '本批签收待核实', time: data.acceptedAt })
  } else if (data?.acceptedAt) {
    rows.push({ label: '客户已收货', time: data.acceptedAt })
  }
  if (signedQty) rows.push({ label: '本商品实签 ' + signedQty + ' 件' })
  else if (unverified) rows.push({ label: '本商品实签待核实' })
  return rows
}

export const states: Record<string, string> = {
  IN_TRANSIT: '运输中', COLLECTED: '已揽收', EXCEPTION: '运输异常', SIGNED: '物流已签收',
  RETURNED: '已退签', OUT_FOR_DELIVERY: '派送中', RETURNING: '退回中', TRANSFERRED: '已转投',
  CUSTOMS: '清关', CLEARING: '清关中', CLEARED: '已清关', REJECTED: '已拒签', UNKNOWN: '状态待核实',
}

export function trackingPath({ kind, no, orderNo, warehouseId, planId, arrivals, itemId }: TrackingSource) {
  const search = query({ orderNo, warehouseId, planId, arrivals, itemId })
  return '/api/admin/v1/logistics/' + kind + '/' + encodeURIComponent(no) + (search ? '?' + search : '')
}

export async function loadTrace(path: string, refresh: boolean, signal: AbortSignal, phoneTail?: string): Promise<Trace> {
  return (await request(path, {
    method: refresh ? 'POST' : 'GET', signal,
    headers: phoneTail ? { 'Content-Type': 'application/json' } : undefined,
    body: phoneTail ? JSON.stringify({ phoneTail }) : undefined,
  })).json()
}
