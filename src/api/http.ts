export class ApiError extends Error {
  constructor(readonlyStatus: number, message?: string) {
    super(
      message ||
        ({
          401: '请重新登录',
          403: '没有执行此操作的权限',
          404: '记录不存在或不在授权范围内',
          409: '记录已更新，请刷新后重试',
        }[readonlyStatus] ??
          '请求未完成'),
    )
    this.status = readonlyStatus
  }
  readonly status: number
}
export async function request(path: string, init?: RequestInit) {
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init })
  if (response.ok) return response
  const problem = await response.json().catch(() => null)
  if (typeof window !== 'undefined' && [401, 403].includes(response.status) && !path.includes('/session/')) {
    window.dispatchEvent(new CustomEvent('staff-access-changed', { detail: response.status }))
  }
  throw new ApiError(response.status, problem?.detail)
}
export async function write(path: string, method: string, body?: BodyInit, type?: string) {
  const csrf: { headerName: string; token: string } = await (
    await request('/api/admin/v1/session/csrf')
  ).json()
  const headers = new Headers({ [csrf.headerName]: csrf.token })
  if (type) headers.set('Content-Type', type)
  return request(path, { method, headers, body })
}
export async function read<T>(path: string): Promise<T> {
  return (await request(path)).json()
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
  await write('/api/admin/v1/session/login', 'POST', new URLSearchParams({ username, password }))
}
export async function logout() {
  await write('/api/admin/v1/session/logout', 'POST')
}
export function query(params: Record<string, string | number | boolean | undefined>) {
  const search = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') search.set(k, String(v))
  return search.toString()
}

export async function downloadCsv(path: string, filename: string) {
  const response = await request(path)
  const url = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
