import { mutate, query, read, request } from './http.ts'
import type { Page } from './system.ts'
import type { CategoryOption } from './listings.ts'

export const bannerTargets = ['ALL_CATEGORIES', 'CATEGORY', 'LISTING'] as const
export const bannerStatuses = ['PENDING', 'ENABLED', 'DISABLED'] as const
export const bannerPhases = ['PENDING', 'DISABLED', 'SCHEDULED', 'ACTIVE', 'ENDED', 'INVALID'] as const
export type BannerTarget = typeof bannerTargets[number]
export interface BannerLink {
  type: BannerTarget
  categoryCode: string | null
  saleProductNo: string | null
  buttonText: string
}
export interface BannerSlide {
  id: string
  imageUrl: string | null
  title: string
  subtitle: string | null
  endAt: string | null
}
export interface BannerArticle extends BannerSlide {
  content: string
  target: BannerLink
}
interface Versioned {
  id: string
  version: number
}
export interface Banner extends Versioned, BannerSlide {
  targetType: BannerTarget
  categoryCode: string | null
  categoryName: string | null
  saleProductNo: string | null
  productName: string | null
  buttonText: string | null
  startAt: string
  status: typeof bannerStatuses[number]
  displayPhase: typeof bannerPhases[number]
  visible: boolean
  invalidReason: string | null
  sortOrder: number
  canMoveUp: boolean
  canMoveDown: boolean
  previous: Versioned | null
  next: Versioned | null
  updatedAt: string
  updatedBy: string | null
}
export interface BannerDetail extends Banner {
  content: string | null
}
export interface BannerConfig {
  title: string
  subtitle: string | null
  content: string
  targetType: BannerTarget
  categoryCode: string | null
  saleProductNo: string | null
  startAt: string
  endAt: string
}
interface Schedule {
  serverTime: string
  nextChangeAt: string | null
}
export interface BannerPage extends Page<Banner>, Schedule {
  summary: { total: number; enabled: number; visible: number; pending: number; disabled: number }
}
export interface HomeBanners extends Schedule {
  items: BannerSlide[]
  intervalSeconds: 3 | 5
}
export interface BannerInterval {
  intervalSeconds: 3 | 5
  version: number
}
export interface BannerListing {
  categoryCode: string
  saleProductNo: string
  productName: string
}

const banners = '/api/admin/v1/banners'
const interval = '/api/admin/v1/home/banner-interval'
const home = '/api/mini/v1/home/banners'
const catalog = '/api/mini/v1/catalog'

export const getBanners = (page: number, size: number) => read<BannerPage>(`${banners}?${query({ page, size })}`)
export const getBanner = (id: string) => read<BannerDetail>(`${banners}/${encodeURIComponent(id)}`)
export const getBannerCategories = () => read<CategoryOption[]>(`${banners}/targets/categories`)
export const getBannerListings = (categoryCode: string, keyword: string, page: number) =>
  read<Page<BannerListing>>(`${banners}/targets/listings?${query({ categoryCode, keyword, page, size: 20 })}`)

// 仅提交可编辑字段，图片由服务端绑定当前记录。保留原图时不传文件。
function parts(config: BannerConfig, image?: File, version?: number) {
  const { title, subtitle, content, targetType, categoryCode, saleProductNo, startAt, endAt } = config
  const payload = { title, subtitle, content, targetType, categoryCode, saleProductNo, startAt, endAt, version }
  const body = new FormData()
  body.set('config', new Blob([JSON.stringify(payload)], { type: 'application/json' }))
  if (image) body.set('image', image)
  return body
}

export const createBanner = (config: BannerConfig, image: File, requestKey: string) =>
  request(banners, { method: 'POST', body: parts(config, image), headers: { 'Idempotency-Key': requestKey } })

export const updateBanner = (row: Versioned, config: BannerConfig, image?: File) =>
  request(`${banners}/${row.id}`, { method: 'PUT', body: parts(config, image, row.version) })

export const setBannerEnabled = (row: Versioned, enabled: boolean) =>
  mutate(`${banners}/${row.id}/visibility`, 'PUT', { enabled, version: row.version })

export function moveBanner(row: Banner, direction: 'UP' | 'DOWN') {
  const neighbor = direction === 'UP' ? row.previous : row.next
  if (!neighbor) throw new Error('相邻位置已变化，请刷新后重试')
  return mutate(`${banners}/${row.id}/position`, 'PUT', {
    direction, version: row.version, neighborId: neighbor.id, neighborVersion: neighbor.version,
  })
}

export const deleteBanner = (row: Versioned) => mutate(`${banners}/${row.id}?version=${row.version}`, 'DELETE')
export const getBannerInterval = () => read<BannerInterval>(interval)
export const saveBannerInterval = ({ intervalSeconds, version }: BannerInterval) =>
  mutate(interval, 'PUT', { intervalSeconds, version })

// 预览严格沿用小程序公开目录，仅加载落地页资料，不执行交易。
export const getHomeBanners = () => read<HomeBanners>(home)
export const getHomeArticle = (id: string) => read<BannerArticle>(`${home}/${encodeURIComponent(id)}`)

interface ProductPreview {
  saleProductNo: string
  categoryCode: string
  categoryName: string
  name: string
  buyable: boolean
  priceFrom: number | null
}
export type Landing =
  | { title: string; categories: CategoryOption[] }
  | { title: string; products: ProductPreview[]; total: number }
  | { title: string; product: ProductPreview & { description?: string; images: { url: string }[] } }

export async function getBannerLanding(target: BannerLink): Promise<Landing> {
  const { type, saleProductNo, categoryCode } = target
  if (type === 'LISTING' && categoryCode && saleProductNo) {
    const product = await read<ProductPreview & { description?: string; images: { url: string }[] }>(
      `${catalog}/products/${encodeURIComponent(saleProductNo)}`,
    )
    if (product.buyable && product.categoryCode === categoryCode && product.saleProductNo === saleProductNo) {
      return { title: '在售商品', product }
    }
  } else if (type === 'ALL_CATEGORIES' || (type === 'CATEGORY' && categoryCode)) {
    const categories = await read<CategoryOption[]>(`${catalog}/categories`)
    if (type === 'ALL_CATEGORIES') return { title: '全部品类', categories }
    const category = categories.find(c => c.categoryCode === categoryCode)
    if (category) {
      const page = await read<Page<ProductPreview>>(`${catalog}/products?${query({ categoryCode: category.categoryCode })}`)
      return { title: category.categoryName, products: page.items, total: page.total }
    }
  }
  throw new Error('当前跳转目标不可用，请重新选择')
}
