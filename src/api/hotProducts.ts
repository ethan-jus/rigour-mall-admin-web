import { mutate, query, read, request } from './http.ts'
import type { Page } from './system.ts'

export const hotModes = ['AUTO', 'MANUAL'] as const
export const hotStatuses = ['PENDING', 'ENABLED', 'DISABLED'] as const
export const hotPhases = ['PENDING', 'DISABLED', 'SCHEDULED', 'ACTIVE', 'ENDED', 'INVALID'] as const
export type HotMode = typeof hotModes[number]
export type HotStatus = typeof hotStatuses[number]
export type HotPhase = typeof hotPhases[number]

export interface HotModeView {
  mode: HotMode
  defaultThreshold: number
  version: number
}
export interface HotThresholdRow {
  saleProductNo: string
  categoryCode: string
  categoryName: string
  name: string
  imageUrl: string | null
  priceFrom: number
  orderCount: number
  threshold: number
  eligible: boolean
  version: number | null
}
export interface HotThresholdPage {
  mode: HotMode
  defaultThreshold: number
  serverTime: string
  items: HotThresholdRow[]
}
export interface HotManualRow {
  id: string
  saleProductNo: string
  categoryCode: string | null
  categoryName: string | null
  productName: string | null
  imageUrl: string | null
  priceFrom: number | null
  rowNo: number
  position: number
  startAt: string
  endAt: string
  firstEnabledAt: string | null
  status: HotStatus
  displayPhase: HotPhase
  visible: boolean
  invalidReason: string | null
  version: number
  updatedAt: string
  updatedBy: string | null
}
export interface HotSummary {
  total: number
  enabled: number
  visible: number
  pending: number
  disabled: number
}
export interface HotManualPage extends Page<HotManualRow> {
  summary: HotSummary
  serverTime: string
  nextChangeAt: string | null
}
export interface HotOption {
  categoryCode: string
  categoryName: string
}
export interface HotListing {
  categoryCode: string
  saleProductNo: string
  productName: string
}
export interface HotCard {
  saleProductNo: string
  categoryCode: string
  name: string
  imageUrl: string | null
  priceFrom: number
  rowNo: number
  position: number
}
export interface HomeHotProducts {
  mode: HotMode
  serverTime: string
  nextChangeAt: string | null
  items: HotCard[]
}
export interface HotManualConfig {
  saleProductNo: string
  rowNo: number
  position: number
  startAt: string
  endAt: string
}

const prefix = '/api/admin/v1/home'
const modePath = `${prefix}/hot-mode`
const thresholdPath = `${prefix}/hot-thresholds`
const manualPath = `${prefix}/hot-manuals`
const targets = `${prefix}/targets`
const home = '/api/mini/v1/home/hot-products'

export const getHotMode = () => read<HotModeView>(modePath)
export const saveHotMode = (version: number, mode: HotMode) => mutate(modePath, 'PUT', { version, mode })

export const getHotThresholds = () => read<HotThresholdPage>(thresholdPath)
export const saveHotThreshold = (saleProductNo: string, threshold: number, version?: number | null) =>
  mutate(`${thresholdPath}/${encodeURIComponent(saleProductNo)}`, 'PUT',
    version == null ? { threshold } : { threshold, version })

export const getHotManuals = (page: number, size: number) =>
  read<HotManualPage>(`${manualPath}?${query({ page, size })}`)
export const getHotManual = (id: string) => read<HotManualRow>(`${manualPath}/${encodeURIComponent(id)}`)
export const createHotManual = (config: HotManualConfig, requestKey: string) =>
  request(manualPath, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': requestKey },
    body: JSON.stringify({
      saleProductNo: config.saleProductNo, rowNo: config.rowNo, position: config.position,
      startAt: config.startAt, endAt: config.endAt,
    }),
  })
export const updateHotManual = (row: Pick<HotManualRow, 'id' | 'version'>, config: HotManualConfig) =>
  mutate(`${manualPath}/${encodeURIComponent(row.id)}`, 'PUT', {
    saleProductNo: config.saleProductNo, rowNo: config.rowNo, position: config.position,
    startAt: config.startAt, endAt: config.endAt, version: row.version,
  })
export const setHotManualEnabled = (row: Pick<HotManualRow, 'id' | 'version'>, enabled: boolean) =>
  mutate(`${manualPath}/${encodeURIComponent(row.id)}/visibility`, 'PUT', { enabled, version: row.version })
export const deleteHotManual = (row: Pick<HotManualRow, 'id' | 'version'>) =>
  mutate(`${manualPath}/${encodeURIComponent(row.id)}?version=${row.version}`, 'DELETE')

export const getHotCategories = () => read<HotOption[]>(`${targets}/categories`)
export const getHotListings = (categoryCode: string, keyword: string, page: number) =>
  read<Page<HotListing>>(`${targets}/listings?${query({ categoryCode, keyword, page, size: 20 })}`)

// 预览严格沿用小程序公开接口，不携带员工凭证。
export const getHomeHotProducts = () => read<HomeHotProducts>(home)
