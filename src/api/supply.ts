import { read, query, request } from './http.ts'
import type { Page } from './system.ts'

export interface WarehouseOption {
  id: string
  name: string
  address: string
}
export interface Sku {
  id: string
  skuCode: string
  productCode: string
  productName: string
  categoryName: string
  specSummary: string
  packQty: number
  salePrice: number | null
  imageKey?: string | null
  unitName?: string
  supplierName?: string | null
}

const base = '/api/admin/v1/supply/'

// 普通 HTTP 开发地址不提供 randomUUID，仍可使用浏览器的密码学随机数。
// 在表单创建时生成一次，写入重试沿用同一个键。
export function newRequestKey() {
  return crypto.randomUUID?.() ??
    Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
}
export const listCarriers = () => read<string[]>(base + 'carriers')
export const listWarehouseOptions = (purpose: 'PLAN' | 'ARRIVAL' | 'TRANSFER' | 'SUBMIT') =>
  read<WarehouseOption[]>(base + 'warehouse-options?' + query({ purpose }))
export const searchSkus = (keyword: string, page = 1) =>
  read<Page<Sku>>(base + 'skus?' + query({ keyword, page }))
export const activeSkus = (ids: string[]) =>
  ids.length ? read<Sku[]>(base + 'skus/active?' + query({ ids: ids.join(',') })) : Promise.resolve<Sku[]>([])

export async function productImageUrl(key: string, signal: AbortSignal): Promise<string> {
  const response = await request(base + 'product-image?' + query({ key }), { signal, redirect: 'error' })
  const { url } = await response.json()
  if (typeof url !== 'string' || !/^https:\/\//i.test(url)) throw new Error('商品图片不可用')
  return url
}

export async function uploadPhoto(file: File): Promise<string> {
  const body = new FormData()
  body.append('file', file)
  return (await (await request(base + 'evidence', { method: 'POST', body })).json()).key
}

export async function photoUrl(key: string) {
  return URL.createObjectURL(await (await request(base + 'evidence/' + encodeURIComponent(key))).blob())
}
