import { mutate, query, read } from './http.ts'
import type { Page } from './system.ts'

export type MasterStatus = 'DRAFT' | 'ACTIVE' | 'DISCONTINUED'
export type SkuStatus = 'ENABLED' | 'DISABLED'

export interface ProductAttribute {
  id?: string
  attrName: string
  attrValue: string
  showFront: boolean
  sortOrder: number
}

export interface ProductSku {
  id?: string
  skuCode: string
  specSummary: string
  basePrice: number
  costPrice: number | null
  customBox?: boolean
  piecesPerBox: number
  saleUom: string
  minSaleQty: number
  barcode: string
  status: SkuStatus
  version?: number
}

export interface ProductItem {
  id: string
  code: string
  name: string
  shortName: string | null
  categoryId: string
  categoryName: string | null
  supplierId: string | null
  brandName: string | null
  description: string | null
  imageKey: string | null
  unitName: string
  auxUnitName: string | null
  boxRatio: number
  taxRate: string | null
  needCert: boolean
  leadTimeDays: number | null
  tags: string | null
  remark: string | null
  masterStatus: MasterStatus
  enabled: boolean
  skuCount: number
  minBasePrice: number | null
  minCostPrice: number | null
  version: number
  createdAt: string
  updatedAt: string
  creatorName: string | null
  updaterName: string | null
  supplierName: string | null
}

export interface SimpleProductOption {
  unitName: string
  id: string
  code: string
  name: string
  categoryName: string | null
  minCostPrice: number | null
  minBasePrice: number | null
}

export interface ProductDetail {
  product: ProductItem
  attributes: ProductAttribute[]
  skus: ProductSku[]
}

export interface ProductSummary {
  total: number
  active: number
  inactive: number
}

export interface ProductFilters {
  keyword?: string
  categoryId?: string
  masterStatus?: '' | MasterStatus
  supplierId?: string
  enabled?: '' | 'true' | 'false'
}

export interface ProductDraft {
  code: string
  name: string
  shortName: string
  categoryId: string
  supplierId: string
  brandName: string
  description: string
  imageKey: string
  unitName: string
  auxUnitName: string
  boxRatio: number
  taxRate: string
  needCert: boolean
  leadTimeDays: number | null
  tags: string
  remark: string
  masterStatus: MasterStatus
  enabled: boolean
  attributes: ProductAttribute[]
  skus: ProductSku[]
}

export const masterStatusLabels: Record<MasterStatus, string> = {
  DRAFT: '草稿',
  ACTIVE: '可售',
  DISCONTINUED: '停售',
}

export const skuStatusLabels: Record<SkuStatus, string> = {
  ENABLED: '启用',
  DISABLED: '停用',
}

export const productDictCodes = [
  'product_unit',
  'product_aux_unit',
  'tax_rate',
  'sale_uom',
] as const

const basePath = '/api/admin/v1/catalog/products'

export const listProducts = (filters: ProductFilters, page = 1, size = 20) => {
  const qs = query({
    keyword: filters.keyword?.trim() || undefined,
    categoryId: filters.categoryId || undefined,
    masterStatus: filters.masterStatus || undefined,
    supplierId: filters.supplierId || undefined,
    enabled: filters.enabled === 'true' ? true : filters.enabled === 'false' ? false : undefined,
    page,
    size,
  })
  return read<Page<ProductItem>>(basePath + (qs ? '?' + qs : ''))
}

export const productSummary = () => read<ProductSummary>(basePath + '/summary')

export const simpleProductOptions = () => read<SimpleProductOption[]>(basePath + '/simple-options')

export const getProductDetail = (id: string) =>
  read<ProductDetail>(basePath + '/' + encodeURIComponent(id))

export async function saveProduct(
  draft: ProductDraft,
  existing?: ProductItem,
): Promise<ProductDetail> {
  draft.attributes.forEach((a, i) => {
    if (!a.attrName.trim() || !a.attrValue.trim()) throw new Error(`请补全第 ${i + 1} 行商品属性，或移除该行`)
  })
  draft.skus.forEach((s, i) => {
    if (!s.specSummary.trim() || !s.basePrice) throw new Error(`请补全第 ${i + 1} 行规格和销售价`)
  })
  const payload = {
    ...(existing ? { version: existing.version } : { code: draft.code.trim() || undefined }),
    name: draft.name.trim(),
    shortName: draft.shortName.trim() || null,
    // 18 位雪花 ID 严禁转 JS Number，直接按字符串传输由后端 Jackson 反序列化为 long
    categoryId: draft.categoryId,
    supplierId: draft.supplierId || null,
    brandName: draft.brandName.trim() || null,
    description: draft.description.trim() || null,
    imageKey: draft.imageKey.trim() || null,
    unitName: draft.unitName.trim() || '件',
    auxUnitName: draft.auxUnitName.trim() || null,
    boxRatio: Number.isFinite(draft.boxRatio) && draft.boxRatio > 0 ? Math.trunc(draft.boxRatio) : 1,
    taxRate: draft.taxRate || null,
    needCert: draft.needCert,
    leadTimeDays:
      draft.leadTimeDays === null || Number.isNaN(draft.leadTimeDays)
        ? null
        : Math.max(0, Math.trunc(draft.leadTimeDays)),
    tags: draft.tags.trim() || null,
    remark: draft.remark.trim() || null,
    masterStatus: draft.masterStatus,
    enabled: draft.enabled,
    attributes: draft.attributes
      .map((a, idx) => ({
        attrName: a.attrName.trim(),
        attrValue: a.attrValue.trim(),
        showFront: a.showFront,
        sortOrder: Number.isFinite(a.sortOrder) ? a.sortOrder : idx,
      })),
    skus: draft.skus
      .map((s) => ({
        ...(s.id ? { id: s.id } : {}),
        skuCode: s.skuCode.trim() || null,
        specSummary: s.specSummary.trim(),
        basePrice: Number.isFinite(s.basePrice) ? s.basePrice : 0,
        costPrice: Number.isFinite(s.costPrice) ? s.costPrice : null,
        piecesPerBox:
          Number.isFinite(s.piecesPerBox) && s.piecesPerBox > 0 ? Math.trunc(s.piecesPerBox) : 1,
        saleUom: s.saleUom || 'PIECE',
        minSaleQty:
          Number.isFinite(s.minSaleQty) && s.minSaleQty > 0 ? Math.trunc(s.minSaleQty) : 1,
        barcode: s.barcode.trim() || null,
        status: s.status || 'ENABLED',
      })),
  }
  const res = await mutate(
    existing ? basePath + '/' + encodeURIComponent(existing.id) : basePath,
    existing ? 'PUT' : 'POST',
    payload,
  )
  return res.json()
}

export async function updateProductStatus(
  item: ProductItem,
  enabled: boolean,
  masterStatus?: MasterStatus,
): Promise<ProductItem> {
  const res = await mutate(basePath + '/' + encodeURIComponent(item.id) + '/status', 'PUT', {
    version: item.version,
    enabled,
    masterStatus: masterStatus ?? item.masterStatus,
  })
  return res.json()
}

export async function deleteProduct(item: ProductItem): Promise<void> {
  await mutate(basePath + '/' + encodeURIComponent(item.id) + '?version=' + item.version, 'DELETE')
}

export const matchingSuppliers = (name: string, productId?: string) =>
  read<import('./suppliers.ts').SupplierOption[]>(basePath + '/supplier-matches?' + query({ name, productId }))

export async function productStock() {
  const { available, items } = await read<{
    available: boolean
    items: { productCode: string; skuCode: string; quantity: number }[]
  }>(basePath + '/stock')
  if (!available) return null
  const products = new Map<string, number>()
  const skus = new Map<string, number>()
  for (const item of items) {
    const qty = Number(item.quantity)
    skus.set(item.skuCode, qty)
    products.set(item.productCode, (products.get(item.productCode) ?? 0) + qty)
  }
  return { products, skus, low: [...products.values()].filter(n => n < 5).length }
}
