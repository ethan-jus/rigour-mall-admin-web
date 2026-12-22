// 普通 HTTP 开发地址不提供 randomUUID，仍可使用浏览器的密码学随机数。
// 在表单创建时生成一次，写入重试沿用同一个键。
export function newRequestKey() {
  return crypto.randomUUID?.() ??
    Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
}

const TOKEN_KEY = 'rg-admin-access-token'
let memoryToken: string | null = null

export function getAccessToken(): string | null {
  if (typeof localStorage !== 'undefined') {
    return localStorage.getItem(TOKEN_KEY)
  }
  return memoryToken
}

export function setAccessToken(token: string | null) {
  memoryToken = token
  if (typeof localStorage !== 'undefined') {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  }
}

export function clearAccessToken() {
  setAccessToken(null)
}

interface FieldViolation {
  field?: string
  code?: string
  message: string
}

function userText(value: unknown) {
  if (typeof value !== 'string') return
  const text = value.trim()
  // 代理错误页、技术错误码及签名链接都不能作为用户提示。
  if (!/\p{Script=Han}/u.test(text) || /<\/?[a-z!]|https?:\/\/|\b\w+(?:Exception|Error):/i.test(text)) return
  return text
}

function fallback(status: number, code?: string) {
  if (status >= 500) return '系统繁忙，请稍后重试'
  return {
    400: '请检查填写内容后重试',
    401: '请重新登录',
    403: '没有执行此操作的权限',
    404: '记录不存在或不在授权范围内',
    409: code === 'VERSION_CONFLICT' ? '记录已更新，请刷新后重试' : '当前状态不允许此操作，请刷新后核对',
    413: '上传文件过大，请压缩后重试',
    429: code === 'ACCOUNT_LOCKED' ? '登录失败次数过多，账号已暂时锁定' : '操作过于频繁，请稍后重试',
  }[status] ?? '请求未完成，请稍后重试'
}

export class ApiError extends Error {
  readonly status: number
  readonly code?: string
  readonly detail?: string
  readonly errors: readonly FieldViolation[]
  readonly traceId?: string
  readonly reason?: string
  readonly reasonCode?: string

  constructor(status: number, detail?: string, code?: string, errors: FieldViolation[] = [], traceId?: string,
    causeInfo?: { reason: string, reasonCode: string }) {
    const messages = [...new Set([...(detail ? [detail] : []), ...errors.map(error => error.message)])]
    // Toast 仅短暂显示，批量校验保留所有错误供表单使用。
    const text = messages.slice(0, 3).join('。').replace(/。+/g, '。')
    super(text || fallback(status, code))
    this.status = status
    this.code = code
    this.detail = detail
    this.errors = errors
    this.traceId = traceId
    this.reason = causeInfo?.reason
    this.reasonCode = causeInfo?.reasonCode
  }
}

// 只显示商城已登记的存储故障提示，不能直接输出存储服务的原文、文件地址或签名。
const storageNotices = new Map([
  ['503:OBJECT_STORAGE_UNAVAILABLE:71000216:CONTRACT_ARCHIVE_UNAVAILABLE', '合同归档暂不可用，请稍后再试或更换支付方式'],
  ['503:OBJECT_STORAGE_UNAVAILABLE:73000028:LISTING_PUBLISH_STORAGE_UNAVAILABLE', '商品图片服务暂不可用，请稍后再发布'],
  ['503:OBJECT_STORAGE_UNAVAILABLE:73000042:LISTING_IMAGE_SERVICE_UNAVAILABLE', '商品图片服务暂不可用，请稍后重试'],
  ['503:OBJECT_STORAGE_UNAVAILABLE:73000054:LISTING_UPLOAD_REJECTED', '商品效果图上传暂不可用，请稍后重试'],
  ['503:OBJECT_STORAGE_UNAVAILABLE:73000055:LISTING_UPLOAD_UNAVAILABLE', '商品效果图上传失败，请稍后重试'],
  ['502:OBJECT_STORAGE_UPSTREAM_FAILURE:73000056:LISTING_UPLOAD_UPSTREAM_FAILURE', '商品效果图上传失败，请稍后重试'],
  ['503:OBJECT_STORAGE_UNAVAILABLE:73000057:LISTING_UPLOAD_BUSY', '商品效果图上传繁忙，请稍后重试'],
  ['503:OBJECT_STORAGE_UNAVAILABLE:73000058:LISTING_PREVIEW_UNAVAILABLE', '商品图片预览地址暂不可用，请稍后重新上传'],
])

function problemError(status: number, problem: unknown) {
  const data = problem && typeof problem === 'object' ? problem as Record<string, unknown> : {}
  const code = typeof data.code === 'string' ? data.code : undefined
  const traceId = typeof data.traceId === 'string' ? data.traceId : undefined
  // 仅允许预期业务异常和已有的 503 服务不可用提示。500 内部错误一律不展示原文。
  const serviceNotice = status === 503 && code !== 'INTERNAL_ERROR' && !code?.startsWith('OBJECT_STORAGE_')
  const storageFailure = (status === 502 || status === 503) && code?.startsWith('OBJECT_STORAGE_')
  const detail = storageFailure && typeof data.reasonCode === 'string' && typeof data.reason === 'string'
    ? storageNotices.get(`${status}:${code}:${data.reasonCode}:${data.reason}`)
    : status < 500 || serviceNotice ? userText(data.detail) : undefined
  const errors: FieldViolation[] = []
  if (status < 500 && Array.isArray(data.errors)) {
    for (const error of data.errors) {
      const message = userText(error?.message)
      if (message) errors.push({
        field: typeof error.field === 'string' ? error.field : undefined,
        code: typeof error.code === 'string' ? error.code : undefined,
        message,
      })
    }
  }
  // 编号和枚举仅用于定位业务分支。旧服务、认证拦截和意外异常可能没有这两项。
  const causeInfo = status !== 500 && typeof data.reason === 'string' && /^[A-Z][A-Z0-9_]*$/.test(data.reason)
    && typeof data.reasonCode === 'string' && /^[0-9]{8}$/.test(data.reasonCode)
    ? { reason: data.reason, reasonCode: data.reasonCode } : undefined
  return new ApiError(status, detail, code, errors, traceId, causeInfo)
}

export async function request(path: string, init?: RequestInit) {
  const headers = new Headers(init?.headers)
  // 公开的小程序预览与员工会话隔离。旧节点未开放入口时，401 也不能清掉员工令牌。
  const mini = path.startsWith('/api/mini/v1/')
  const token = mini ? null : getAccessToken()
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`)
  }
  const response = await fetch(path, {
    credentials: mini ? 'omit' : 'same-origin',
    cache: 'no-store',
    ...init,
    headers,
  })
  // 同时保护 JSON、上传和二进制下载，避免将网关错误页当作已保存的单据或原件。
  const mime = response.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase()
  if (response.ok && mime === 'text/html') throw new ApiError(502)
  if (response.ok && mime !== 'application/problem+json') return response
  const problem = await response.json().catch(() => null)
  if (!mini && response.status === 401 && !path.includes('/auth/login')) {
    clearAccessToken()
  }
  if (
    !mini &&
    typeof window !== 'undefined' &&
    [401, 403].includes(response.status) &&
    !path.includes('/auth/') &&
    !path.includes('/session/')
  ) {
    window.dispatchEvent(new CustomEvent('staff-access-changed', { detail: response.status }))
  }
  if (!response.ok) throw problemError(response.status, problem)
  const status = problem?.status
  if (!Number.isInteger(status) || status < 400 || status >= 600) throw new ApiError(502)
  throw problemError(status, problem)
}

export async function write(path: string, method: string, body?: BodyInit, type?: string) {
  const headers = new Headers()
  if (type) headers.set('Content-Type', type)
  return request(path, { method, headers, body })
}

export async function read<T>(path: string, signal?: AbortSignal): Promise<T> {
  return (await request(path, { signal })).json()
}

export async function mutate(path: string, method: string, value?: unknown) {
  return write(
    path,
    method,
    value === undefined ? undefined : JSON.stringify(value),
    value === undefined ? undefined : 'application/json',
  )
}

export async function login(username: string, password: string) {
  const response = await write(
    '/api/admin/v1/auth/login',
    'POST',
    JSON.stringify({ username, password }),
    'application/json',
  )
  const data: { accessToken: string; tokenType: string; expiresIn: number } = await response.json()
  if (!data?.accessToken) {
    throw new ApiError(500, '登录响应缺少访问令牌')
  }
  setAccessToken(data.accessToken)
  return data
}

export async function logout() {
  try {
    if (getAccessToken()) {
      await write('/api/admin/v1/auth/logout', 'POST')
    }
  } finally {
    clearAccessToken()
  }
}

export function query(params: Record<string, string | number | boolean | undefined>) {
  const search = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') search.set(k, String(v))
  return search.toString()
}

export async function downloadFile(path: string, filename: string) {
  const response = await request(path)
  saveDownload(await response.blob(), filename)
}

export const downloadCsv = downloadFile

export function saveDownload(file: Blob, filename: string) {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
