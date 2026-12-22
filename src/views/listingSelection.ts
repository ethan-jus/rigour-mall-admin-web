import type { Listing, SupplierOption } from '../api/listings.ts'
import type { SaleableProduct, SaleableSku } from '../api/products.ts'
import type { PromotionOption } from '../api/promotions.ts'

/** 重名时显示全称，筛选和关联始终使用编码。 */
export function supplierLabels(suppliers: SupplierOption[]) {
  const counts = new Map<string, number>()
  for (const supplier of suppliers) {
    const label = supplier.supplierShortName?.trim() || supplier.supplierName
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  return new Map(suppliers.map(supplier => {
    const label = supplier.supplierShortName?.trim() || supplier.supplierName
    return [supplier.supplierCode, counts.get(label) === 1 ? label : supplier.supplierName]
  }))
}

/** 一项只绑定一个可添加的规格，选择时使用业务编码，不依赖名称唯一。 */
export type ListingChoice = Omit<SaleableProduct, 'skus'> & SaleableSku & {
  /** 输入框展示的名称、规格和 SKU 编码。 */
  value: string
}

/** 可售主档、启用规格分开统计。已有货架优先计为已录入，避免重复扣除。 */
export function listingChoiceCounts(products: SaleableProduct[]) {
  const counts = { products: products.length, skus: 0, listed: 0, unavailable: 0, available: 0, withoutSkus: 0 }
  for (const product of products) {
    if (!product.skus.length) counts.withoutSkus++
    for (const sku of product.skus) {
      counts.skus++
      if (sku.alreadyListed) counts.listed++
      else if (!product.categoryEnabled) counts.unavailable++
      else counts.available++
    }
  }
  return counts
}

/** 促销允许已录入的规格。匹配同名和同规格时始终展示唯一 SKU 编码。 */
export function promotionChoices(products: PromotionOption[], keyword: string) {
  const search = keyword.trim().toLowerCase()
  return products.filter(product => !search ||
    [product.productCode, product.productName, product.skuCode, product.spec].some(text => text?.toLowerCase().includes(search)))
    .map(product => ({ ...product, value: [product.productName, product.spec, product.skuCode].filter(Boolean).join(' · ') }))
}

/** 取消发布也会回到待发布。引用关系由服务端核验，旧接口未给换规格权限时只读。 */
export function canChangeListingSku(listing: Listing) {
  return listing.status === 'PENDING' && listing.firstPublishedAt === null &&
    listing.allowedActions.includes('EDIT') && listing.allowedActions.includes('CHANGE_SKU')
}

/** 排除其他货架占用的规格，编辑时允许选回原绑定。 */
export function listingChoices(products: SaleableProduct[], keyword: string, original?: Pick<Listing, 'productCode' | 'skuCode'>) {
  const query = keyword.trim().toLowerCase()
  const choices: ListingChoice[] = []
  const unavailable = new Set<string>()
  const exact: ListingChoice[] = []
  const matchingProducts = new Set<string>()
  let exactCodeTaken = false
  let exactReason = ''
  for (const product of products) {
    const name = product.productName.toLowerCase()
    const code = product.productCode.toLowerCase()
    const exactMaster = query === name || query === code
    const matches = !query || name.includes(query) || code.includes(query)
    const skus = matches ? product.skus : product.skus.filter(sku => sku.skuCode.toLowerCase().includes(query))
    if (!matches && !skus.length) continue
    if (exactMaster || skus.some(sku => sku.skuCode.toLowerCase() === query)) matchingProducts.add(product.productCode)
    if (!product.categoryEnabled || !skus.length) {
      const reason = !product.categoryEnabled ? '所属品类未启用' : '暂无有效规格'
      unavailable.add(reason)
      if (exactMaster || skus.some(sku => sku.skuCode.toLowerCase() === query)) exactReason = reason
      continue
    }
    const { skus: _, ...master } = product
    for (const sku of skus) {
      const exactSku = sku.skuCode.toLowerCase() === query
      if (sku.alreadyListed && !(original?.productCode === product.productCode && original.skuCode === sku.skuCode)) {
        if (exactSku) exactCodeTaken = true
        unavailable.add('匹配的规格已全部添加')
        if (exactSku || exactMaster) exactReason = '该商品的匹配规格已全部添加'
        continue
      }
      const value = [master.productName, sku.spec, sku.skuCode].filter(Boolean).join(' · ')
      const choice = { ...master, ...sku, value }
      choices.push(choice)
      if (exactSku || exactMaster) exact.push(choice)
    }
  }
  // 完整编码也可能是其他编码的前缀，保留其他候选但准确提示本次输入不可选的原因。
  const reason = [...unavailable].join('，') || (query ? '未找到匹配的可售商品或规格' : '暂无可售商品')
  if ((matchingProducts.size > 1 || exactCodeTaken) && exact.length) {
    return {
      choices,
      match: null,
      message: (exactReason ? exactReason + '。' : '') + '有多个匹配规格，请选择具体规格。',
    }
  }
  const message = exact.length ? '' : exactReason || (choices.length ? '' : reason)
  return {
    choices,
    match: exact.length === 1 ? exact[0] : null,
    message: exact.length > 1 ? '有多个匹配规格，请选择具体规格。' : message ? message + '。' : '',
  }
}
