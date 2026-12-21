import { newRequestKey } from '../api/http.ts'

/** 生成带连字符和版本位的 UUID，供新增接口的 Idempotency-Key 使用。 */
export function createUuidKey() {
  const key = newRequestKey()
  if (key.includes('-')) return key
  // 普通 HTTP 的备用随机数没有 UUID 版本位及连字符。
  const variant = ((parseInt(key[16], 16) & 3) | 8).toString(16)
  return `${key.slice(0, 8)}-${key.slice(8, 12)}-4${key.slice(13, 16)}-${variant}${key.slice(17, 20)}-${key.slice(20)}`
}
