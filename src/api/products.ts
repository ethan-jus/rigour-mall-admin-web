import { checkChoice, type DictMap } from './dicts.ts'
import { mutate, query, read } from './http.ts'
import type { SaleUnitMode } from './listings.ts'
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

/** 可售商品主档中已启用的规格，是否已添加按 SKU 独立判断。 */
export interface SaleableSku {
  /** 规格业务编码，新增时与商品编码一起提交。 */
  skuCode: string
  /** 规格说明。 */
  spec: string
  /** 每个基础单位的售价，单位为元。 */
  baseSalePrice: number
  /** 每箱包含的基础单位数量。 */
  defaultPackQty: number
  /** 最低购买的基础单位数量。 */
  minSaleQty: number
  /** 默认售卖方式，SINGLE 为单个，CASE 为整箱。 */
  saleUnitMode: SaleUnitMode
  /** 此规格是否已有未删除的在售商品记录。 */
  alreadyListed: boolean
}

/** 新增在售商品时一次读取的商品主档，不含库存、成本或销量。 */
export interface SaleableProduct {
  /** 商品业务编码。 */
  productCode: string
  /** 商品名称。 */
  productName: string
  /** 所属品类编码。 */
  categoryCode: string
  /** 所属品类名称。 */
  categoryName: string
  /** 品类是否允许选品，未启用时只用于提示。 */
  categoryEnabled: boolean
  /** 主供货方编码，未关联时为空。 */
  supplierCode: string | null
  /** 主供货方名称，未关联时为空。 */
  supplierName: string | null
  /** 基础计量单位。 */
  baseUnit: string
  /** 商品主档的默认展示描述。 */
  description: string | null
  /** 可复用的商城公图，历史图片无法识别时为空。 */
  image: {
    /** 保存时使用的公桶对象键。 */
    file_key: string
    /** 主图的公开访问地址。 */
    url: string
  } | null
  /** 当前商品下的全部启用规格。 */
  skus: SaleableSku[]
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

/** 商品主档和在售共用的主计量单位。 */
export const productUnitCode = 'product_unit'
/** 箱规辅助单位字典。 */
export const productAuxUnitCode = 'product_aux_unit'

export const productDictCodes = [
  productUnitCode,
  productAuxUnitCode,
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

/** 同一入口一次返回全部可选主档及规格。促销额外复核品类发布链和实时箱规。 */
export const getSaleableProducts = (scene: 'LISTING' | 'PROMOTION' = 'LISTING') =>
  read<SaleableProduct[]>(basePath + '/saleable-options' + (scene === 'PROMOTION' ? '?scene=PROMOTION' : ''))

export const simpleProductOptions = () => read<SimpleProductOption[]>(basePath + '/simple-options')

export const getProductDetail = (id: string) =>
  read<ProductDetail>(basePath + '/' + encodeURIComponent(id))

export async function saveProduct(
  draft: ProductDraft,
  existing?: ProductItem,
  dicts?: DictMap,
): Promise<ProductDetail> {
  if (!draft.name.trim() || !draft.categoryId || !draft.unitName.trim()) throw new Error('请填写商品名称并选择品类和主计量单位')
  if (dicts) {
    checkChoice(dicts, productUnitCode, '主计量单位', draft.unitName, existing?.unitName)
    checkChoice(dicts, productAuxUnitCode, '辅助计量单位', draft.auxUnitName, existing?.auxUnitName)
    checkChoice(dicts, 'tax_rate', '税率', draft.taxRate, existing?.taxRate)
  }
  if (draft.leadTimeDays != null && String(draft.leadTimeDays) !== '' &&
      (!Number.isInteger(draft.leadTimeDays) || draft.leadTimeDays < 0 || draft.leadTimeDays > 365)) throw new Error('交货周期须为 0 至 365 天')
  if (!draft.skus.length) throw new Error('请至少添加一条规格')
  if (draft.enabled && draft.masterStatus === 'ACTIVE' && !draft.skus.some(s => s.status === 'ENABLED'))
    throw new Error('可售商品至少需要一条启用规格')
  const positive = (v: number) => Number.isInteger(v) && v >= 1 && v <= 10000
  if ((draft.auxUnitName || String(draft.boxRatio) !== '') && !positive(draft.boxRatio)) throw new Error('换算比例须为 1 至 10000 的整数')
  const price = (v: number) => /^[0-9]{1,16}(?:[.][0-9]{1,2})?$/.test(String(v))
  draft.attributes.forEach((a, i) => {
    if (!a.attrName.trim() || !a.attrValue.trim()) throw new Error(`请补全第 ${i + 1} 行商品属性，或移除该行`)
  })
  draft.skus.forEach((s, i) => {
    if (dicts) checkChoice(dicts, 'sale_uom', '销售方式', s.saleUom, null)
    if (!positive(s.piecesPerBox) || !positive(s.minSaleQty) || !s.saleUom)
      throw new Error(`第 ${i + 1} 行请填写正确的箱装件数、销售方式和起订量`)
    if (s.costPrice != null && String(s.costPrice) !== '' && !price(s.costPrice)) throw new Error(`第 ${i + 1} 行成本价不正确`)
    if (!s.specSummary.trim() || !price(s.basePrice) || s.basePrice <= 0) throw new Error(`请补全第 ${i + 1} 行规格和销售价`)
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
    unitName: draft.unitName.trim(),
    auxUnitName: draft.auxUnitName.trim() || null,
    boxRatio: Number.isFinite(draft.boxRatio) && draft.boxRatio > 0 ? Math.trunc(draft.boxRatio) : 1,
    taxRate: draft.taxRate || null,
    needCert: draft.needCert,
    leadTimeDays:
      draft.leadTimeDays === null || String(draft.leadTimeDays) === ''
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
        saleUom: s.saleUom,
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
