import type { CategoryOption } from '../api/categories'
import type { ProductSku, SimpleProductOption } from '../api/products'

// 同名商品属于多个品类时不能替用户选定品类。
export function matchedCategory(name: string, choices: SimpleProductOption[], active: CategoryOption[]) {
  const names = new Set(choices.filter(p => p.name === name).map(p => p.categoryName))
  if (!name || names.size !== 1) return ''
  const hits = active.filter(c => names.has(c.name))
  return hits.length === 1 ? hits[0].id : ''
}

export function commonMinimum(skus: ProductSku[]) {
  const first = skus[0]?.minSaleQty
  return first && skus.every(s => s.minSaleQty === first) ? first : ''
}

export function supplySkus(skus: ProductSku[], minimum: number | '', ratio: number, oldRatio?: number) {
  return skus.map(s => ({
    ...s,
    minSaleQty: minimum === '' ? s.minSaleQty : minimum,
    piecesPerBox: !s.id || s.piecesPerBox === oldRatio ? ratio || 1 : s.piecesPerBox,
  }))
}
