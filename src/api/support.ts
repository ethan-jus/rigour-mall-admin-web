export const categories = ['订单与支付', '物流与发货', '售后问题', '发票问题', '俱乐部等级', '其他问题'] as const
export type Category = (typeof categories)[number]
export interface NewFaq { question: string; answer: string; category: Category }
export interface Faq extends NewFaq { id: string; enabled: boolean; version: number }

const sessionPath = '/api/admin/v1/session'
const faqPath = '/api/admin/v1/support/faqs'

export class ApiError extends Error {
  readonly status: number
  constructor(status: number) {
    super('请求失败 (' + status + ')')
    this.status = status
  }
}

async function request(path: string, init?: RequestInit) {
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init })
  if (!response.ok) throw new ApiError(response.status)
  return response
}

async function write(path: string, method: string, body?: BodyInit, type?: string) {
  const csrf: { headerName: string; token: string } = await (await request(sessionPath + '/csrf')).json()
  const headers = new Headers({ [csrf.headerName]: csrf.token })
  if (type) headers.set('Content-Type', type)
  return request(path, { method, headers, body })
}

export async function login(username: string, password: string) {
  await write(sessionPath + '/login', 'POST', new URLSearchParams({ username, password }))
}

export async function logout() {
  await write(sessionPath + '/logout', 'POST')
}

export async function listFaqs(): Promise<Faq[]> {
  return (await request(faqPath)).json()
}

export async function createFaq(draft: NewFaq): Promise<Faq> {
  return (await write(faqPath, 'POST', JSON.stringify(draft), 'application/json')).json()
}

export async function setVisibility(faq: Faq) {
  await write(faqPath + '/' + encodeURIComponent(faq.id) + '/visibility', 'PUT',
    JSON.stringify({ version: faq.version, enabled: !faq.enabled }), 'application/json')
}
