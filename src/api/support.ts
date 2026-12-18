import { read, mutate, query, request, newRequestKey } from './http.ts'
export { ApiError, login, logout } from './http.ts'
export const categories = ['订单与支付', '物流与发货', '售后问题', '发票问题', '俱乐部等级', '其他问题'] as const
export type Category = (typeof categories)[number]
export interface NewFaq { question: string; answer: string; category: Category; enabled: boolean; shortcut: boolean }
export interface Faq extends NewFaq { id: string; version: number | string }

const faqPath = '/api/admin/v1/support/faqs'

export function listFaqs() {
  return read<Faq[]>(faqPath)
}

export async function createFaq(draft: NewFaq): Promise<Faq> {
  return (await mutate(faqPath, 'POST', draft)).json()
}

export async function editFaq(faq: Faq, draft: NewFaq): Promise<Faq> {
  return (await mutate(faqPath + '/' + encodeURIComponent(faq.id), 'PUT', { ...draft, version: faq.version })).json()
}

export async function deleteFaq(faq: Faq) {
  await mutate(faqPath + '/' + encodeURIComponent(faq.id) + '?version=' + encodeURIComponent(faq.version), 'DELETE')
}

export async function setVisibility(faq: Faq) {
  await mutate(faqPath + '/' + encodeURIComponent(faq.id) + '/visibility', 'PUT',
    { version: faq.version, enabled: !faq.enabled })
}

export const statuses = { OPEN: '待受理', IN_PROGRESS: '处理中', PENDING_CONFIRM: '待客户确认', RESOLVED: '已解决' }
export type Status = keyof typeof statuses
export type StaffAction = 'accept' | 'assign' | 'reply' | 'note' | 'resolve'
type Id = number | string
export interface Ticket {
  id: Id
  version: Id
  ticketNo: string
  subject: string
  category: Category
  status: Status
  customerId: Id
  customerName: string
  phone?: string
  clubName?: string
  orderNo?: string
  agentId?: Id
  agentName?: string
  createdAt: string
  updatedAt: string
  preview?: string
  result?: string
  resultAt?: string
}
export interface TicketPage {
  total: number
  rows: Ticket[]
  page: number
  counts: { status: Status; amount: number }[]
  agents: { id: Id; name: string; role: string }[]
}
export interface Conversation {
  ticket: Ticket
  messages: { id: Id; senderType: string; senderName: string; kind: string; text: string; createdAt: string }[]
}
export interface ServiceSettings {
  version: Id
  nickname: string
  online: boolean
  workStart: string
  workEnd: string
  hotline: string
  welcome: string
  responseNote: string
}
const base = '/api/admin/v1/support/'
export function tickets(params: { keyword: string; category: string; agent: string; status: Status | ''; page: number }) {
  return read<TicketPage>(base + 'tickets?' + query(params))
}
export const conversation = (id: Id) => read<Conversation>(base + 'tickets/' + encodeURIComponent(id))
export const settings = () => read<ServiceSettings>(base + 'settings')

// 每个工作区独立持有待重试请求。网络中断时相同操作沿用原键，改变版本或内容时生成新键。
export function supportWriter() {
  let pending: { path: string; body: string; key: string } | undefined
  async function send(path: string, method: string, payload: object) {
    const body = JSON.stringify(payload)
    if (pending?.path !== path || pending.body !== body) pending = { path, body, key: newRequestKey() }
    const headers = { 'Idempotency-Key': pending.key, 'Content-Type': 'application/json' }
    await request(base + path, { method, body, headers })
    pending = undefined
  }
  return {
    save: (data: ServiceSettings) => send('settings', 'PUT', data),
    act: (row: Ticket, action: StaffAction, data: { text?: string; agentId?: Id } = {}) =>
      send('tickets/' + encodeURIComponent(row.id) + '/' + action, 'POST', { ...data, version: row.version }),
  }
}
