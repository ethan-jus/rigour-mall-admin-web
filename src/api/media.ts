import { ApiError, query, read, request } from './http.ts'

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

export const imageTypes = ['image/jpeg', 'image/png', 'image/webp']
export const attachmentTypes = [...imageTypes, 'application/pdf']

function friendlyError(error: unknown): Error {
  if (error instanceof ApiError) {
    if (error.status === 413) return new Error('上传文件过大，请压缩后重试')
    if (error.status === 401) return new Error('登录已过期，请重新登录')
    if (error.status === 403) return new Error('没有操作此文件的权限')
    if (error.status === 400 || error.status === 422) return new Error('文件内容或格式不正确，请重新选择')
    if (error.status === 404) return new Error('文件或上传服务不可用，请联系管理员')
  }
  if (error instanceof TypeError) return new Error('网络连接失败，请检查网络后重试')
  return new Error('文件服务暂时不可用，请稍后重试')
}

export async function uploadFiles<T>(path: string, files: readonly File[], field: 'file' | 'files', allowPdf = false): Promise<T> {
  const body = new FormData()
  for (const file of files) {
    if (!file.size) throw new Error('不能上传空文件，请重新选择')
    if (file.size > 8 * 1024 * 1024) throw new Error('单个文件不能超过 8 MB')
    if (!(allowPdf ? attachmentTypes : imageTypes).includes(file.type)) {
      throw new Error(allowPdf ? '请选择 JPG、PNG、WebP 图片或 PDF 文件' : '请选择 JPG、PNG 或 WebP 图片')
    }
    body.append(field, file)
  }
  try {
    const response = await request(path, { method: 'POST', body })
    return await response.json()
  } catch (error) {
    // 上传的具体校验原因优先，签名及第三方存储错误仍由文件服务统一兜底。
    if (error instanceof ApiError && !error.code?.startsWith('OBJECT_STORAGE_')
        && (error.status === 500 || (error.status < 500 && (error.detail || error.errors.length)))) throw error
    throw friendlyError(error)
  }
}

export async function uploadPublicImage(file: File): Promise<PublicImageUploadResult> {
  const data = await uploadFiles<PublicImageUploadResult>(basePath + '/public-image', [file], 'file')
  if (!data?.fileKey || !data.url) throw new Error('未收到图片信息，请重新上传')
  publicUrlCache.set(data.fileKey, data.url)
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
  const data = await uploadFiles<PrivateCertUploadResult>(basePath + '/supplier-cert', [file], 'file', true)
  if (!/^file:[1-9]\d*$/.test(data?.fileKey)) throw new Error('未收到附件信息，请重新上传')
  return data
}

export async function signSupplierCertUrl(fileKey: string): Promise<string> {
  const match = /^file:(\d+)$/.exec(fileKey.trim())
  if (!match) throw new Error('当前证照没有可查看的附件')
  try {
    const data = await read<{ url: string }>(basePath + '/supplier-cert/' + match[1] + '/url')
    if (!data.url?.startsWith('https://')) throw new Error()
    return data.url
  } catch (error) {
    throw friendlyError(error)
  }
}

export async function uploadClubLicense(file: File): Promise<PrivateCertUploadResult> {
  const body = new FormData()
  body.append('file', file)
  const res = await request(basePath + '/club-license', { method: 'POST', body })
  return res.json()
}

export async function signClubLicenseUrl(fileKey: string): Promise<string> {
  const match = /^file:(\d+)$/.exec(fileKey.trim())
  if (!match) throw new Error('当前营业执照没有可查看的附件')
  try {
    const data = await read<{ url: string }>(basePath + '/club-license/' + match[1] + '/url')
    if (!data.url?.startsWith('https://')) throw new Error()
    return data.url
  } catch (error) {
    throw friendlyError(error)
  }
}
