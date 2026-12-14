import { request, saveDownload } from './http.ts'
import { listingCasePackQty, type Listing, type ListingPublishingStatus, type ListingStatus } from './listings.ts'

export const listingStatusLabels: Record<ListingStatus, string> = { PENDING: '待发布', ON_SALE: '在售', OFF_SHELF: '停售' }
export const listingPublishingLabels: Record<ListingPublishingStatus, string> = { PUBLISHED: '已发布', UNPUBLISHED: '待发布' }

const number = new Intl.NumberFormat('zh-CN')
const excelMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export function listingProductName(row: Listing) {
  return row.spec && !row.productName.includes(row.spec) ? `${row.productName} · ${row.spec}` : row.productName
}

export function listingUnit(row: Listing) {
  const packQty = listingCasePackQty(row)
  return packQty == null ? row.baseUnit : `${row.baseUnit} / 整箱 ${packQty} ${row.baseUnit}`
}

export function listingQuantity(quantity: number | string | null | undefined) {
  if (quantity == null) return '—'
  return typeof quantity === 'number' ? number.format(quantity) : quantity
}

export function listingPublishingStatus(row: Listing): ListingPublishingStatus {
  return row.publishingStatus ?? (row.status === 'ON_SALE' ? 'PUBLISHED' : 'UNPUBLISHED')
}

export function listingProductStatus(row: Listing) {
  return row.productStatus ?? row.status
}

function exportFilename(disposition: string | null) {
  const encoded = disposition?.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  if (encoded) {
    try {
      const name = decodeURIComponent(encoded)
      if (/^在售商品-\d{4}-\d{2}-\d{2}\.xlsx$/.test(name)) return name
    } catch {
      // 服务端文件名缺失或编码异常时，使用固定的 Excel 文件名。
    }
  }
  return '在售商品清单.xlsx'
}

/** 下载当前渠道的全量在售商品工作簿，并返回服务器实际导出的数据行数。 */
export async function exportListings() {
  const response = await request('/api/admin/v1/catalog/listings/export')
  const rawCount = response.headers.get('X-Export-Count')
  const count = Number(rawCount)
  const contentType = response.headers.get('Content-Type')?.split(';', 1)[0]?.trim()
  if (contentType !== excelMime || rawCount === null || !/^\d+$/.test(rawCount) || !Number.isSafeInteger(count)) {
    throw new Error('未收到有效的在售商品 Excel 文件，请重新导出。')
  }
  saveDownload(await response.blob(), exportFilename(response.headers.get('Content-Disposition')))
  return count
}
