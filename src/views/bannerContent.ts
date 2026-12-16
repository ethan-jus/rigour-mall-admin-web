import { formatCatalogTime } from '../api/catalogTime.ts'
import { newRequestKey } from '../api/http.ts'
import { bannerTargets, type BannerConfig, type BannerDetail, type BannerLink, type BannerTarget } from '../api/banners.ts'

export const wordCount = (value: string) => Array.from(value.trim()).length

export function createBannerKey() {
  const key = newRequestKey()
  if (key.includes('-')) return key
  // 普通 HTTP 的备用随机数没有 UUID 版本位及连字符。
  const variant = ((parseInt(key[16], 16) & 3) | 8).toString(16)
  return `${key.slice(0, 8)}-${key.slice(8, 12)}-4${key.slice(13, 16)}-${variant}${key.slice(17, 20)}-${key.slice(20)}`
}

export function inputTime(stamp?: string | null) {
  return stamp ? formatCatalogTime(stamp).replace(' ', 'T') : ''
}

function shanghaiTime(value: string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(value)) throw new Error('请完整填写排期，精确到秒')
  const time = value.length === 16 ? value + ':00' : value
  const stamp = time + '+08:00'
  if (inputTime(stamp) !== time) throw new Error('排期时间无效')
  return stamp
}

export function bannerDraft(detail?: BannerDetail) {
  const type: BannerTarget | '' = !detail ? 'ALL_CATEGORIES'
    : bannerTargets.includes(detail.targetType) ? detail.targetType : ''
  return {
    title: detail?.title ?? '',
    subtitle: detail?.subtitle ?? '',
    content: detail?.content ?? '',
    startAt: inputTime(detail?.startAt),
    endAt: inputTime(detail?.endAt),
    targetType: type,
    categoryCode: detail?.categoryCode ?? '',
    saleProductNo: detail?.saleProductNo ?? '',
  }
}

export function toBannerConfig(draft: ReturnType<typeof bannerDraft>): BannerConfig {
  const { title, subtitle, content, targetType, categoryCode, saleProductNo } = draft
  if (!title.trim() || wordCount(title) > 100) throw new Error('标题请填写 1 至 100 字')
  if (wordCount(subtitle) > 300) throw new Error('副标题最多 300 字')
  if (!content.trim() || wordCount(content) > 20000) throw new Error('活动正文请填写 1 至 20000 字')
  if (/<[\/!a-z?][^>]*>|\[[^\]]*\]\s*\(/i.test(content)) throw new Error('正文不支持 HTML、内嵌图片或链接')
  if (!targetType || !bannerTargets.includes(targetType)) throw new Error('请选择跳转类型')
  if (targetType !== 'ALL_CATEGORIES' && !categoryCode) throw new Error('请选择品类')
  if (targetType === 'LISTING' && !saleProductNo) throw new Error('请选择在售商品')
  const startAt = shanghaiTime(draft.startAt)
  const endAt = shanghaiTime(draft.endAt)
  if (startAt >= endAt) throw new Error('排期结束时间须晚于开始时间')
  return {
    title: title.trim(), subtitle: subtitle.trim() || null, content: content.trim(), targetType,
    categoryCode: targetType === 'ALL_CATEGORIES' ? null : categoryCode,
    saleProductNo: targetType === 'LISTING' ? saleProductNo : null,
    startAt, endAt,
  }
}

export async function validateBannerImage(file: File) {
  if (!file.size || file.size > 8 * 1024 * 1024) throw new Error('请选择非空且不超过 8 MiB 的图片')
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const header = String.fromCharCode(...bytes)
  const valid = (file.type === 'image/jpeg' && header.startsWith('\xff\xd8\xff'))
    || (file.type === 'image/png' && header.startsWith('\x89PNG\r\n\x1a\n'))
    || (file.type === 'image/webp' && header.startsWith('RIFF') && header.slice(8) === 'WEBP')
  if (!valid) throw new Error('请上传格式匹配的 JPEG、PNG 或 WebP 图片')
}

type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; items: string[] }

// 只识别标题、列表和段落。内容一律通过 Vue 文本插值显示。
export function parseBannerContent(content: string) {
  const blocks: Block[] = []
  let last: Block | undefined
  for (const text of content.split(/\r\n?|\n/).map(line => line.trim())) {
    if (!text) {
      last = undefined
      continue
    }
    const heading = /^(#{1,3})\s+(.+)$/.exec(text)
    const item = /^[-*]\s+(.+)$/.exec(text)
    if (heading) {
      last = { type: 'heading', level: heading[1].length, text: heading[2] }
    } else if (item) {
      if (last?.type === 'list') {
        last.items.push(item[1])
        continue
      }
      last = { type: 'list', items: [item[1]] }
    } else if (last?.type === 'paragraph') {
      last.text += '\n' + text
      continue
    } else {
      last = { type: 'paragraph', text }
    }
    blocks.push(last)
  }
  return blocks
}

export function sameTarget(a: BannerLink, b: BannerLink) {
  return a.type === b.type && a.categoryCode === b.categoryCode && a.saleProductNo === b.saleProductNo
}

export function refreshDelay(serverTime: string, nextChangeAt: string | null, elapsed: number) {
  if (!nextChangeAt) return 60000
  const diff = Date.parse(nextChangeAt) - Date.parse(serverTime) - elapsed
  return Number.isFinite(diff) ? Math.min(60000, Math.max(100, diff)) : 60000
}

export function imageAddress(url?: string | null) {
  return url?.startsWith('https://') ? url : ''
}
