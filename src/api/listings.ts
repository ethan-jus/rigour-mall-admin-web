import { uploadFiles } from './media.ts'
import { query, read, request, saveDownload } from './http.ts'
import type { CatalogTimestamp } from './catalogTime.ts'
import type { Page } from './system.ts'

/** 货架状态码。`PENDING` 待发布，`ON_SALE` 在售，`OFF_SHELF` 停售。 */
export type ListingStatus = 'PENDING' | 'ON_SALE' | 'OFF_SHELF'

/** 公开发布状态码。`PUBLISHED` 已发布，`UNPUBLISHED` 待发布。 */
export type ListingPublishingStatus = 'PUBLISHED' | 'UNPUBLISHED'

/** 售卖单位方式。`SINGLE` 按一个基础单位卖，`CASE` 按整箱卖。 */
export type SaleUnitMode = 'SINGLE' | 'CASE'

/**
 * 服务端根据员工权限和货架状态给出的操作码。
 * `VIEW` 查看，`EDIT` 编辑，`CHANGE_SKU` 无引用的未发布草稿可更换规格，`DELETE` 删除草稿，`PUBLISH` 发布，`UNPUBLISH` 取消发布，`OFF_SHELF` 停售。
 */
export type ListingAction = 'VIEW' | 'EDIT' | 'CHANGE_SKU' | 'DELETE' | 'PUBLISH' | 'UNPUBLISH' | 'OFF_SHELF'

/** 后台筛选和商品档案使用的品类信息。 */
export interface CategoryOption {
  /** 品类主档的稳定编码，用于按品类筛选。 */
  categoryCode: string
  /** 品类的显示名称。 */
  categoryName: string
}

/** 供应商筛选使用的正式档案选项。 */
export interface SupplierOption {
  /** 供应商的稳定编码，用于匹配 SKU 的供货关系。 */
  supplierCode: string
  /** 列表和筛选器显示的供应商名称。 */
  supplierName: string
  /** 供应商档案中的简称，未配置时使用全称。 */
  supplierShortName?: string | null
}

/** 货架与选品结果共用的商品及 SKU 主档信息。 */
interface ListingProduct extends CategoryOption {
  /** 商品主档（SPU）的稳定编码。同一 SPU 可以对应多个 SKU。 */
  productCode: string
  /** 商品主档的显示名称。 */
  productName: string
  /** 商品规格（SKU）的唯一编码。同一渠道每个 SKU 最多一条有效货架记录。 */
  skuCode: string
  /** SKU 的规格摘要，例如「蓝色 / 12 mm」。没有摘要时页面显示占位。 */
  spec: string
  /** 计量数量和报价使用的基础单位名称，例如「个」。 */
  baseUnit: string
  /** 每个基础单位的标价，单位为人民币元。整箱报价按箱规换算。 */
  baseSalePrice: number
  /** SKU 的主供货方名称。没有供货关系时为 `null`。 */
  supplierName: string | null
  /** 商品主档设置的最低购买量，以基础单位计。 */
  minSaleQty: number
}

/** 货架效果图的对象存储引用。对象键用于保存，访问地址用于预览。 */
export interface ListingImageReference {
  /** 已有图片的相对对象存储键，沿用接口的 `file_key` 字段名。 */
  file_key: string
  /** COS 图片的 HTTPS 访问地址。历史记录没有可用地址时为 `null`。 */
  url: string | null
}

/** 管理端已经保存的有序效果图。 */
interface ListingImage extends ListingImageReference {
  /** 展示次序，从 0 开始，首张作为主图。 */
  sortOrder: number
}

/** 成功上传至 COS 的文件结果，按上传顺序返回。 */
export interface UploadedListingImage extends ListingImageReference {
  /** 上传时的文件名，用于提示运营识别图片。 */
  fileName: string
  /** 成功上传后返回的 COS 图片预览地址。 */
  url: string
  /** 服务端根据文件内容验证的 JPEG、PNG 或 WebP MIME 类型。 */
  contentType: string
  /** 图片文件的实际大小，单位为字节。 */
  sizeBytes: number
}

/** 管理端查询返回的单条小程序货架记录。 */
export interface Listing extends ListingProduct {
  /** 在售商品业务编号，用于详情、编辑及状态变更路径。 */
  saleProductNo: string
  /** 该货架配置的售卖单位方式。 */
  saleUnitMode: SaleUnitMode
  /** 每个售卖单位所含基础单位数量。按个售卖时为 1，按箱售卖时为每箱数量。 */
  boxQty: number
  /** 在售货架设置的每箱基础单位数量，按个和按箱售卖均独立记录。 */
  casePackQty: number
  /** SKU 主档的默认箱规，单位为每箱的基础单位数。 */
  defaultPackQty: number | null
  /** 该货架用于发布、取消发布和停售操作的当前状态。 */
  status: ListingStatus
  /** 商品清单展示的待发布、在售或停售状态。 */
  productStatus: ListingStatus
  /** 商品清单中与商品状态独立展示的公开发布状态。 */
  publishingStatus: ListingPublishingStatus
  /** SKU 每个基础单位的成本，单位为人民币元。尚无成本资料时为 `null`。 */
  costPrice: number | null
  /** 当前展示的供货方编码。没有供货关系时为 `null`。 */
  supplierCode: string | null
  /** 当前可用库存，以基础单位计。没有库存数据时为 `null`，超过前端整数精度时以字符串返回。 */
  stockQuantity: number | string | null
  /** 按库存安全量计算的低库存预警。 */
  stockWarning: boolean
  /** 已计入销量的基础单位数量。超过前端整数精度时以字符串返回。 */
  totalSalesQuantity: number | string
  /** 累计销量扣除已冲减应收或退款到账的退货基础件数。 */
  netSalesQuantity?: number | string
  /** 货架展示描述。历史记录未填写时可为 `null`。 */
  description: string | null
  /** 当前主图。无效果图时为 `null`。 */
  coverImage: ListingImage | null
  /** 按展示顺序排列的效果图。没有图片时为空数组。 */
  images: ListingImage[]
  /** 当前货架的乐观锁版本，资料和状态更新均须提交读取到的版本。 */
  version: number
  /** 首次发布时刻，使用 RFC 3339 字符串。未发布过时为 `null`。 */
  firstPublishedAt: CatalogTimestamp | null
  /** 最近一次发布时刻，使用 RFC 3339 字符串。未发布过时为 `null`。 */
  publishedAt: CatalogTimestamp | null
  /** 最近一次停售时刻，使用 RFC 3339 字符串。尚未停售时为 `null`。 */
  offShelfAt: CatalogTimestamp | null
  /** 当前员工对这条货架可执行的操作集合，用于控制按钮显示。 */
  allowedActions: ListingAction[]
}

/** 小程序渠道未删除的货架概览。统计不随列表筛选或分页变化。 */
interface ListingStats {
  /** 已启用且已发布的品类数。 */
  publishedCategoryCount: number
  /** 未删除的货架记录总数，按 SKU 计。 */
  totalCount: number
  /** 当前状态为 `ON_SALE` 的货架数，按管理端状态统计。 */
  onSaleCount: number
  /** 品类、价格与启用状态全部满足小程序公开目录条件的在售规格数。 */
  visibleCount?: number
  /** 当前状态为 `OFF_SHELF` 的货架数。 */
  offShelfCount: number
  /** 当前状态为 `PENDING` 的货架数，包括取消发布后回到待发布的记录。 */
  pendingCount: number
}

/** `Page` 提供按筛选条件计算的明细分页，`stats` 提供渠道概览。 */
export interface ListingPage extends Page<Listing> {
  /** 当前小程序渠道的整体统计。 */
  stats: ListingStats
}

/** 列表查询条件。空字符串表示省略相应条件。 */
export interface ListingFilters {
  /** 按商品名称包含匹配。 */
  productName: string
  /** 按品类主档编码精确匹配。 */
  categoryCode: string
  /** 按货架状态精确匹配。 */
  status: ListingStatus | ''
  /** 按 SKU 供货关系的供应商编码筛选。 */
  supplierCode: string
}

/** 新增草稿或编辑展示资料所需的货架字段。 */
export interface ListingDraft {
  /** 所选 SKU 所属的商品主档编码。只有可换规格的草稿允许修改。 */
  productCode: string
  /** 所选的 SKU 编码。换规格时须一同提交对应的商品编码。 */
  skuCode: string
  /** 选择按个或按整箱售卖。 */
  saleUnitMode: SaleUnitMode
  /** 在售货架设置的每箱基础单位数量，两种售卖单位方式均须是正整数。 */
  casePackQty: number
  /** 保存后要使用的货架状态。省略时新增为待发布，编辑保留原状态。 */
  status?: ListingStatus
  /** 必填的商品展示描述，最多 6000 个字符。 */
  description: string
  /** 1 至 10 个不重复的相对图片对象键，每项最多 512 个字符，首项作为主图。 */
  imageFileKeys: string[]
}

/** `CREATE_ONLY` 仅新增货架，`CREATE_OR_UPDATE` 允许按 SKU 匹配并更新货架。 */
export type ListingImportMode = 'CREATE_ONLY' | 'CREATE_OR_UPDATE'

/** `SKIP` 跳过重复 SKU，`OVERWRITE` 覆盖可更新的重复 SKU。 */
export type ListingDuplicateStrategy = 'SKIP' | 'OVERWRITE'

/** 用户选定的批量导入文件及处理策略。 */
export interface ListingImportDraft {
  /** 按在售商品模板填写的 Excel 或 CSV 文件。 */
  file: File
  /** 已存在的货架是否可参与更新。 */
  importMode: ListingImportMode
  /** 发现与现有货架冲突的 SKU 时的处理策略。 */
  duplicateStrategy: ListingDuplicateStrategy
}

/** 一行导入数据的失败信息。 */
export interface ListingImportError {
  /** 原文件中可直接定位的实际行号。 */
  rowNumber: number
  /** 该行校验失败或无法保存的业务原因。 */
  message: string
}

/** 一份导入文件中各类处理结果。 */
export interface ListingImportResult {
  /** 本次实际新增的货架行数。 */
  createdCount: number
  /** 本次实际更新的货架行数。 */
  updatedCount: number
  /** 按重复策略或因未产生实际变更而跳过的行数。 */
  skippedCount: number
  /** 未通过校验或未保存的行数。 */
  failedCount: number
  /** 按原文件行号定位的失败明细。 */
  errors: ListingImportError[]
}

const catalog = '/api/admin/v1/catalog'
const listings = `${catalog}/listings`
const listingPath = (saleProductNo: string) => `${listings}/${encodeURIComponent(saleProductNo)}`

export const getListings = (filters: ListingFilters, page: number, size: number, signal?: AbortSignal) =>
  read<ListingPage>(`${listings}?${query({ ...filters, page, size })}`, signal)

export async function getListing(saleProductNo: string) {
  const result = await read<Listing>(listingPath(saleProductNo))
  if (!saleProductNo?.trim() || result?.saleProductNo !== saleProductNo) throw new Error('在售商品编号不匹配，请刷新列表。')
  return result
}

/** 取货架箱规。兼容尚未返回独立箱规的旧服务。 */
export function listingCasePackQty(listing: Listing) {
  return listing.casePackQty ?? (listing.saleUnitMode === 'CASE' ? listing.boxQty : listing.defaultPackQty)
}

/** 未发布无图草稿允许保存，原本无图的在售商品允许停售。不得移除全部已有图片或无图发布。 */
export function canKeepEmptyListingImages(
  listing: Pick<Listing, 'status' | 'firstPublishedAt' | 'images'> | null,
  target: ListingStatus,
) {
  if (!listing || listing.images.length) return false
  if (listing.status === 'ON_SALE' && target === 'OFF_SHELF') return true
  return target === 'PENDING' && listing.status === 'PENDING' && !listing.firstPublishedAt
}

export const getCategoryOptions = () =>
  read<{ items: CategoryOption[] }>(`${catalog}/categories/options?enabledOnly=false`)

/** 返回用于在售商品筛选的供应商档案。 */
export const getListingSupplierOptions = () =>
  read<{ items: SupplierOption[] }>(`${listings}/supplier-options`)

/** 上传效果图到 COS。保存货架时只提交返回的对象键。 */
export async function uploadListingImages(files: readonly File[]): Promise<UploadedListingImage[]> {
  return uploadFiles<UploadedListingImage[]>(`${catalog}/listing-images`, files, 'files')
}

/** 货架写入携带幂等键。同一提交重试时沿用原键。 */
function writeListing(path: string, method: 'POST' | 'PUT' | 'PATCH', body: unknown, key: string) {
  return request(path, {
    method,
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(body),
  })
}

/** 将独立箱规转换为实际售卖单位数量。 */
function listingDraftBody(draft: ListingDraft) {
  return { ...draft, boxQty: draft.saleUnitMode === 'CASE' ? draft.casePackQty : 1 }
}

export const createListing = (draft: ListingDraft, key: string) =>
  writeListing(listings, 'POST', { ...listingDraftBody(draft), status: draft.status ?? 'PENDING' }, key)

export const updateListing = (listing: Listing, draft: ListingDraft, key: string) =>
  writeListing(listingPath(listing.saleProductNo), 'PUT', { ...listingDraftBody(draft), version: listing.version }, key)

export const changeListingStatus = (listing: Listing, status: ListingStatus, key: string) =>
  writeListing(`${listingPath(listing.saleProductNo)}/status`, 'PATCH', { status, version: listing.version }, key)

/** 删除从未发布的草稿。服务端使用最近读取的版本及幂等键。 */
export const deleteListing = (listing: Listing, key: string) =>
  request(`${listingPath(listing.saleProductNo)}?${query({ version: listing.version })}`, {
    method: 'DELETE',
    headers: { 'Idempotency-Key': key },
  })

/** 按服务端实际返回的 Excel 格式下载在售商品导入模板。 */
export async function downloadListingTemplate() {
  const response = await request(`${listings}/import-template`)
  const contentType = response.headers.get('Content-Type')?.split(';', 1)[0]?.trim()
  const isXls = contentType === 'application/vnd.ms-excel'
  const isXlsx = contentType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  const file = await response.blob()
  if ((!isXls && !isXlsx) || !file.size) throw new Error('未收到有效的在售商品模板，请重新下载。')
  saveDownload(file, isXls ? '在售商品-导入模板.xls' : '在售商品导入模板.xlsx')
}

/** 上传 Excel 或 CSV 并取得逐行处理结果，只有新增并更新与覆盖同时选中才更新已有货架。 */
export async function importListings(draft: ListingImportDraft, key: string): Promise<ListingImportResult> {
  const body = new FormData()
  body.append('file', draft.file)
  body.append('importMode', draft.importMode)
  body.append('duplicateStrategy', draft.duplicateStrategy)
  const response = await request(`${listings}/imports`, {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body,
  })
  return response.json()
}
