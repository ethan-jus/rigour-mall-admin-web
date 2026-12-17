import { mutate, query, read } from './http.ts'
import type { Page } from './system.ts'

export type CategoryStatus = 'DRAFT' | 'ENABLED' | 'DISABLED' | 'ARCHIVED'

export interface CategoryItem {
  id: string
  code: string
  name: string
  shortName: string | null
  alias: string | null
  iconKey: string | null
  description: string | null
  parentId: string | null
  level: number
  sortOrder: number
  defaultCreditTermCode: string | null
  defaultSupplierId: string | null
  status: CategoryStatus
  enabled: boolean
  published: boolean
  productCount: number
  version: number
  createdAt: string
  updatedAt: string
  creatorName: string | null
  updaterName: string | null
  defaultSupplierName: string | null
}

export interface CategoryOption {
  id: string
  code: string
  name: string
  shortName: string | null
  enabled: boolean
  published: boolean
}

export interface CategorySummary {
  total: number
  published: number
  unpublished: number
}

export interface CategoryFilters {
  keyword?: string
  status?: '' | CategoryStatus
  published?: '' | 'true' | 'false'
}

export interface CategoryDraft {
  name: string
  shortName: string
  alias: string
  iconKey: string
  description: string
  defaultSupplierId: string
  sortOrder: number | ''
  status: CategoryStatus
  published: boolean
}

export const categoryStatusLabels: Record<CategoryStatus, string> = {
  DRAFT: '草稿',
  ENABLED: '启用',
  DISABLED: '停用',
  ARCHIVED: '归档',
}

const basePath = '/api/admin/v1/catalog/categories'

export const listCategories = (filters: CategoryFilters, page = 1, size = 20) => {
  const qs = query({
    keyword: filters.keyword?.trim() || undefined,
    status: filters.status || undefined,
    published: filters.published === 'true' ? true : filters.published === 'false' ? false : undefined,
    page,
    size,
  })
  return read<Page<CategoryItem>>(basePath + (qs ? '?' + qs : ''))
}

export const categoryOptions = (enabledOnly = false) =>
  read<CategoryOption[]>(basePath + '/all-options?' + query({ enabledOnly }))

export const categorySummary = () => read<CategorySummary>(basePath + '/summary')

export const getCategory = (id: string) => read<CategoryItem>(basePath + '/' + encodeURIComponent(id))

export async function saveCategory(draft: CategoryDraft, existing?: CategoryItem): Promise<CategoryItem> {
  if (!draft.name?.trim()) throw new Error('请填写品类名称')
  if (!existing) {
    if (!draft.shortName?.trim()) throw new Error('请填写品类简称')
    if (!draft.alias?.trim()) throw new Error('请填写品类别名')
    if (!draft.status?.trim()) throw new Error('请选择品类状态')
    if (!draft.iconKey?.trim()) throw new Error('请上传品类图')
    if (!draft.description?.trim()) throw new Error('请填写品类描述')
    if (draft.sortOrder === '') throw new Error('请填写排序号')
    if (!draft.defaultSupplierId?.trim()) throw new Error('请选择默认供应商')
  }
  if (draft.sortOrder !== '' && (!Number.isInteger(draft.sortOrder) || draft.sortOrder < 0 || draft.sortOrder > 9999)) throw new Error('排序须为 0 至 9999 的整数')
  const payload = {
    ...(existing ? { version: existing.version, published: draft.published } : {}),
    name: draft.name.trim(),
    shortName: draft.shortName.trim() || null,
    alias: draft.alias.trim() || null,
    iconKey: draft.iconKey.trim() || null,
    description: draft.description.trim() || null,
    parentId: existing?.parentId,
    defaultCreditTermCode: existing?.defaultCreditTermCode,
    defaultSupplierId: draft.defaultSupplierId || null,
    sortOrder: draft.sortOrder === '' ? 0 : draft.sortOrder,
    status: draft.status,
  }
  const res = await mutate(
    existing ? basePath + '/' + encodeURIComponent(existing.id) : basePath,
    existing ? 'PUT' : 'POST',
    payload,
  )
  return res.json()
}

export async function setCategoryPublished(item: CategoryItem, published: boolean): Promise<CategoryItem> {
  const res = await mutate(basePath + '/' + encodeURIComponent(item.id) + '/publish', 'PUT', {
    version: item.version,
    published,
  })
  return res.json()
}

export async function deleteCategory(item: CategoryItem): Promise<void> {
  await mutate(basePath + '/' + encodeURIComponent(item.id) + '?version=' + item.version, 'DELETE')
}
