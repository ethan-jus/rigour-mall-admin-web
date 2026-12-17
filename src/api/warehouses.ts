import { downloadCsv, mutate, query, read } from './http.ts'
import type { Page } from './system.ts'

export interface Region {
  code: string
  name: string
  parentCode: string | null
  level: number
}

export interface WarehouseDraft {
  warehouseCode: string
  name: string
  warehouseType: 'HQ' | 'REGIONAL'
  ownerName: string
  contactPhone: string
  provinceCode: string
  cityCode: string
  districtCode: string
  address: string
  areaM2: number | null
  leaseStart: string | null
  leaseEnd: string | null
  full: boolean
  status: 'ENABLED' | 'DISABLED'
  remark: string
  coverageMode: 'ALL' | 'CUSTOM'
  coverageCodes: string[]
}

export interface Warehouse extends WarehouseDraft {
  id: string
  iamUnitId: string
  version: number
  creatorName: string | null
  updaterName: string | null
  createdAt: string | null
  updatedAt: string | null
  availableQty: number
  reservedQty: number
  inTransitQty: number
  categoryCount: number
  actions: string[]
}

export type Summary = { total: number; enabled: number; regional: number; full: number }
export type Filters = {
  keyword: string
  cityCode: string
  warehouseType: string
  status: string
  full: string
  hasStock: string
}

export const warehouses = '/api/admin/v1/supply/warehouses'
export const warehouseSummary = () => read<Summary>(warehouses + '/summary')
export const listWarehouses = (filters: Filters, page: number, size: number) =>
  read<Page<Warehouse>>(warehouses + '?' + query({ ...filters, page, size }))
export const exportWarehouses = (filters: Filters) =>
  downloadCsv(warehouses + '/export?' + query(filters), '仓库清单.csv')
export const deleteWarehouse = (row: Pick<Warehouse, 'id' | 'version'>) =>
  mutate(warehouses + '/' + encodeURIComponent(row.id) + '?' + query({ version: row.version }), 'DELETE')
export const warehouseByUnit = (unitId: string) =>
  read<Warehouse>(warehouses + '/by-unit/' + encodeURIComponent(unitId))
export const listRegions = () => read<Region[]>(warehouses + '/regions')
export const unboundUnits = () => read<{ id: string; name: string }[]>(warehouses + '/unbound-units')

export function saveWarehouse(draft: WarehouseDraft, row?: Warehouse, unitId?: string) {
  const body = {
    ...draft,
    areaM2: typeof draft.areaM2 === 'number' ? draft.areaM2 : null,
    leaseStart: draft.leaseStart || null,
    leaseEnd: draft.leaseEnd || null,
    coverageCodes: draft.coverageMode === 'ALL' ? [] : draft.coverageCodes,
  }
  return row
    ? mutate(warehouses + '/' + encodeURIComponent(row.id), 'PUT', { ...body, version: row.version })
    : mutate(warehouses, 'POST', { ...body, iamUnitId: unitId || undefined })
}

export function coverageText(row: WarehouseDraft, regions: Map<string, Region>) {
  if (row.coverageMode === 'ALL') return '全国'
  const groups = new Map<string, string[]>()
  for (const code of row.coverageCodes) {
    const region = regions.get(code)
    if (!region) {
      groups.set(code + '（区划已停用）', [])
    } else if (region.level === 1) {
      groups.set(region.name + (region.name.endsWith('省') ? '（全省）' : '（全域）'), [])
    } else {
      const province = regions.get(region.parentCode ?? '')?.name
      if (!province || province === region.name) groups.set(region.name, [])
      else {
        if (!groups.has(province)) groups.set(province, [])
        groups.get(province)!.push(region.name)
      }
    }
  }
  return Array.from(groups, ([name, cities]) =>
    cities.length ? name + ' / ' + cities.join('、') : name,
  ).join('；') || '尚未选择覆盖范围'
}

export function locationText(row: WarehouseDraft, regions: Map<string, Region>) {
  const name = (code: string) => regions.get(code)?.name || code
  const province = name(row.provinceCode)
  const city = name(row.cityCode)
  const group = city === province || city === '省直辖县级行政区划' || city === '自治区直辖县级行政区划'
  return [province, group ? '' : city, name(row.districtCode)].filter(Boolean).join(' / ')
}

// 整省与下属市互斥。取消整省中的某个市时，保留其余市和其他省份的原选择。
export function toggleCoverage(codes: string[], province: string, cities: Region[], city?: string) {
  const whole = codes.includes(province)
  const outside = codes.filter((code) => code !== province && !cities.some((c) => c.code === code))
  if (!city) return whole ? outside : [...outside, province]
  const selected = cities.map((c) => c.code).filter((code) => whole || codes.includes(code))
  return [...outside, ...(selected.includes(city) ? selected.filter((code) => code !== city) : [...selected, city])]
}
