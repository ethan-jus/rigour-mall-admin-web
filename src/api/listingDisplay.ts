import { dictLabels, loadDicts, type DictMap } from './dicts.ts'
import type { Listing } from './listings.ts'

/** 在售与促销的同名状态、单位各自取值，弹窗和列表共用一次批量请求。 */
const codes = {
  status: 'catalog_listing_status',
  publishing: 'catalog_listing_publishing_status',
  unit: 'catalog_listing_unit_mode',
  importMode: 'catalog_listing_import_mode',
  duplicate: 'catalog_listing_duplicate_strategy',
  promotionStatus: 'catalog_promotion_status',
  promotionType: 'catalog_promotion_type',
  promotionEnabled: 'catalog_promotion_enabled',
  promotionUnit: 'catalog_promotion_unit_mode',
} as const

export type ListingLabels = Record<keyof typeof codes, Record<string, string>>

export function listingLabels(dicts: DictMap): ListingLabels {
  return Object.fromEntries(
    Object.entries(codes).map(([name, code]) => [name, dictLabels(dicts, code)]),
  ) as ListingLabels
}

export async function loadListingLabels() {
  return listingLabels(await loadDicts(Object.values(codes)))
}

/** 字典决定显示顺序，按钮权限和后端返回的操作范围决定可选状态。 */
export function listingStatusOptions(labels: ListingLabels, listing: Listing | null, canChange: boolean) {
  const allowed = new Set<string>([listing?.status ?? 'PENDING'])
  const actions = listing?.allowedActions ?? ['PUBLISH']
  if (canChange) {
    if (actions.includes('PUBLISH')) allowed.add('ON_SALE')
    if (actions.includes('UNPUBLISH')) allowed.add('PENDING')
    if (actions.includes('OFF_SHELF')) allowed.add('OFF_SHELF')
  }
  return Object.entries(labels.status).filter(([code]) => allowed.has(code))
}

/** 只有编辑权限允许使用更新、覆盖，不因字典新增选项而改变原有导入权限。 */
export function listingImportOptions(labels: ListingLabels, canEdit: boolean) {
  return {
    modes: Object.entries(labels.importMode).filter(([code]) => code === 'CREATE_ONLY' || canEdit && code === 'CREATE_OR_UPDATE'),
    strategies: Object.entries(labels.duplicate).filter(([code]) => code === 'SKIP' || canEdit && code === 'OVERWRITE'),
  }
}

/** 促销按基础单位计量时优先显示 SKU 实际单位，停用的单位方式不再展示。 */
export function promotionUnitLabel(units: ListingLabels['promotionUnit'], mode: string, baseUnit?: string) {
  if (!units[mode]) return '—'
  return mode === 'SINGLE' && baseUnit ? baseUnit : units[mode]
}
