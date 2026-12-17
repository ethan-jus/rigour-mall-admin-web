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

export class ApiError extends Error {
  constructor(readonlyStatus: number, message?: string, code?: string) {
    super(
      message ||
        ({
          401: '请重新登录',
          403: '没有执行此操作的权限',
          404: '记录不存在或不在授权范围内',
          409: '记录已更新，请刷新后重试',
          429: '登录失败次数过多，账号已暂时锁定',
        }[readonlyStatus] ??
          '请求未完成'),
    )
    this.status = readonlyStatus
    this.code = code
  }
  readonly status: number
  readonly code?: string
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
  if (response.ok) return response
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
  throw new ApiError(response.status, problem?.detail, problem?.code)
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
