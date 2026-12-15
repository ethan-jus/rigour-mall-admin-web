import { query, read, request } from './http.ts'

export interface PublicImageUploadResult {
  fileKey: string
  url: string
  fileName: string
  contentType: string
  sizeBytes: number
}

export interface PrivateCertUploadResult {
  fileId: string
  fileKey: string
  fileName: string
  contentType: string
  sizeBytes: number
  downloadUrl: string
}

const basePath = '/api/admin/v1/master-media'
const publicUrlCache = new Map<string, string>()

export function isCosImageKey(value: string | null | undefined): boolean {
  if (!value) return false
  const trimmed = value.trim()
  return trimmed.includes('/') || /^https?:\/\//i.test(trimmed)
}

export async function uploadPublicImage(file: File): Promise<PublicImageUploadResult> {
  const body = new FormData()
  body.append('file', file)
  const res = await request(basePath + '/public-image', { method: 'POST', body })
  const data: PublicImageUploadResult = await res.json()
  if (data.fileKey && data.url) {
    publicUrlCache.set(data.fileKey, data.url)
  }
  return data
}

export async function resolvePublicImageUrl(key: string): Promise<string> {
  const trimmed = key.trim()
  if (!trimmed) return ''
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (publicUrlCache.has(trimmed)) return publicUrlCache.get(trimmed) || ''
  const data = await read<{ url: string }>(basePath + '/public-image-url?' + query({ key: trimmed }))
  const url = data.url || ''
  publicUrlCache.set(trimmed, url)
  return url
}

export async function uploadSupplierCert(file: File): Promise<PrivateCertUploadResult> {
  const body = new FormData()
  body.append('file', file)
  const res = await request(basePath + '/supplier-cert', { method: 'POST', body })
  return res.json()
}

export async function signSupplierCertUrl(fileKey: string): Promise<string> {
  const match = /^file:(\d+)$/.exec(fileKey.trim())
  if (!match) {
    throw new Error('该证照记录未绑定受控私桶文件')
  }
  const data = await read<{ url: string }>(basePath + '/supplier-cert/' + encodeURIComponent(match[1]) + '/url')
  return data.url
}
