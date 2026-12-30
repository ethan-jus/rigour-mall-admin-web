import { downloadFile, mutate, query, read } from './http.ts'
import type { Page } from './system.ts'

export type PlanView = 'stock-plans' | 'arrivals'
export type Decision = 'APPROVED' | 'REJECTED'
export interface PlanSummary {
  monthCount: number
  pendingCount: number
  requestedQty: number
  awaitingCount: number
  completedCount: number
  qualifiedQty: number
  approvedQty: number
}
export interface PlanLine {
  skuId: string
  unitMode: 'PIECE' | 'BOX'
  inputQty: number
  packQty: number
  expectedOn: string
  receivingWarehouseId?: string
}
export interface PlanDraft {
  submit: boolean
  planMonth: string
  warehouseId: string
  deliveryAddress: string
  remark: string
  items: PlanLine[]
}
interface Quantities {
  requestedQty: number
  approvedQty: number
  shippedQty: number
  qualifiedQty: number
  rejectedQty: number
  pendingQty: number
  remainingQty: number
}
export interface Plan extends Quantities {
  id: string
  planNo: string
  planMonth: string
  sourceOrderNo: string | null
  sourceItemKind: 'SALE' | 'GIFT' | null
  sourceLineId: string | null
  sourceShortageQty: number | null
  sourceCancelled: boolean
  warehouseId: string | null
  warehouseName: string | null
  deliveryAddress: string | null
  remark: string | null
  applicantId: string | null
  applicantName: string
  submittedAt: string | null
  revision: number
  version: number
  status: 'DRAFT' | 'PENDING_REVIEW' | 'CLOSED' | Decision
  progress: 'WAITING' | 'SHIPPED' | 'PARTIAL' | 'COMPLETED'
  productName: string
  itemCount: number
  categoryName: string
  categoryCount: number
  warehouseCount: number
  receivingWarehouseName: string
  receivingAddress: string
  deliveryNo: string | null
  carrierName: string | null
  trackingNo: string | null
  inspectedAt: string | null
  expectedFrom: string | null
  expectedTo: string | null
  actions: string[]
}
export interface PlanItem extends Omit<PlanLine, 'expectedOn'>, Quantities {
  id: string
  expectedOn: string | null
  imageKey?: string | null
  productCode: string
  productName: string
  skuCode: string
  specSummary: string
  categoryName: string
  receivingWarehouseId: string
  receivingWarehouseName: string
  receivingAddress: string
  actions: string[]
}
export interface Shipment {
  phoneTail?: string
  carrierName: string
  trackingNo: string
  shippedOn: string
  photoKeys: string[]
  remark: string
}
export interface Delivery extends Shipment {
  id: string
  deliveryNo: string
  status: 'SHIPPED' | 'PARTIAL_RECEIVED' | 'RECEIVED'
  createdAt: string
  createdBy: string
  createdByName: string
}
export interface ArrivalBatch {
  planId: string
  planNo: string
  deliveryId: string
  deliveryNo: string
  trackingNo: string | null
  carrierName: string | null
  shippedOn: string | null
  receivingWarehouseId: string | null
  receivingWarehouseName: string
  productName: string
  itemCount: number
  shippedQty: number
  qualifiedQty: number
  rejectedQty: number
  pendingQty: number
}
export interface DeliveryItem {
  id: string
  deliveryId: string
  planItemId: string
  shippedQty: number
  qualifiedQty: number
  rejectedQty: number
  pendingQty: number
}
export interface ReceiptLine {
  deliveryItemId: string
  qualifiedQty: number
  rejectedQty: number
}
export interface PlanDetail {
  plan: Plan
  items: PlanItem[]
  reviews: {
    revision: number
    reviewerName: string
    decision: Decision
    comment: string
    reviewedAt: string
    snapshotJson: string | null
  }[]
  deliveries: Delivery[]
  deliveryItems: DeliveryItem[]
  receipts: {
    id: string
    receiptNo: string
    deliveryId: string
    inspectorId: string
    inspectorName: string
    remark: string
    inspectedAt: string
  }[]
  receiptItems: (ReceiptLine & { receiptId: string })[]
}

const root = '/api/admin/v1/'
const path = (id: string, view: PlanView = 'stock-plans') => root + view + '/' + encodeURIComponent(id)
export const listPlans = (view: PlanView, filters: Record<string, string | number>, signal?: AbortSignal) =>
  read<Page<Plan>>(root + view + '?' + query(filters), signal)
export const listArrivalBatches = (filters: Record<string, string | number>) =>
  read<Page<ArrivalBatch>>(root + 'arrivals/batches?' + query(filters))
export const getPlanSummary = (view: PlanView, filters: Record<string, string>) =>
  read<PlanSummary>(root + view + '/summary?' + query(filters))
export const getPlan = (view: PlanView, id: string, signal?: AbortSignal) => read<PlanDetail>(path(id, view), signal)

export function savePlan(draft: PlanDraft, requestKey: string, original?: Plan) {
  return original
    ? mutate(path(original.id), 'PUT', { ...draft, version: original.version })
    : mutate(root + 'stock-plans', 'POST', { ...draft, requestKey })
}
export const deleteDraft = (plan: Plan) =>
  mutate(path(plan.id) + '?' + query({ version: plan.version }), 'DELETE')
export const reviewPlan = (plan: Plan, requestKey: string, decision: Decision, comment: string) =>
  mutate(path(plan.id) + '/reviews', 'POST', { version: plan.version, requestKey, decision, comment })
export function exportPlans(view: PlanView, filters: Record<string, string>) {
  const filter = query(filters)
  return downloadFile(root + view + '/export' + (filter ? '?' + filter : ''),
    view === 'arrivals' ? '到货情况.xlsx' : '备货计划.xlsx')
}
export function exportPlan(plan: Plan, selection: { itemId?: string; categoryName?: string } = {}) {
  const review = plan.status === 'PENDING_REVIEW'
  const filter = query({ ...selection, format: review ? undefined : 'xlsx' })
  const suffix = selection.itemId || selection.categoryName
  return downloadFile(
    path(plan.id) + (review ? '/review-export' : '/export') + (filter ? '?' + filter : ''),
    plan.planNo + (review ? '-待审批' : '') + (suffix ? '-' + suffix : '') + '.xlsx',
  )
}
export const shipPlan = (
  plan: Plan, requestKey: string, shipment: Shipment, planItemId: string, shippedQty: number,
  additional: { planItemId: string; shippedQty: number }[] = [],
) => mutate(path(plan.id) + '/deliveries', 'POST', {
  ...shipment, requestKey, version: plan.version, items: [{ planItemId, shippedQty }, ...additional],
})
export const receiveDelivery = (
  plan: Plan, requestKey: string, deliveryId: string, items: ReceiptLine[], remark: string,
) => mutate(path(plan.id, 'arrivals') + '/deliveries/' + encodeURIComponent(deliveryId) + '/receipts', 'POST', {
  version: plan.version, requestKey, items, remark,
})
