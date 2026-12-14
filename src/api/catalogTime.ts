/** 商品目录时刻。当前 API 使用 RFC 3339，兼容旧服务的 Unix 时间戳。 */
export type CatalogTimestamp = string | number

const businessTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

const unixTimestamp = /^-?\d+(?:\.\d+)?$/
const timestampWithoutZone = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/

/** 保留接口提供的时区，旧款无时区字符串按 UTC 解析，无有效时间时显示占位。 */
export function formatCatalogTime(stamp?: CatalogTimestamp | null) {
  const value = typeof stamp === 'string' ? stamp.trim() : stamp
  if (value == null || value === '') return '—'

  let date: Date
  if (typeof value === 'number' || unixTimestamp.test(value)) {
    const epoch = Number(value)
    date = new Date(Math.abs(epoch) < 100_000_000_000 ? epoch * 1000 : epoch)
  } else {
    date = new Date(timestampWithoutZone.test(value) ? `${value.replace(' ', 'T')}Z` : value)
  }
  return Number.isFinite(date.getTime()) ? businessTime.format(date) : '—'
}
