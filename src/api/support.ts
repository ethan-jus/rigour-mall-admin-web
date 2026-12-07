import { request, write } from './http.ts'
export { ApiError, login, logout } from './http.ts'
export const categories = ['订单与支付', '物流与发货', '售后问题', '发票问题', '俱乐部等级', '其他问题'] as const
export type Category = (typeof categories)[number]
export interface NewFaq { question: string; answer: string; category: Category }
export interface Faq extends NewFaq { id: string; enabled: boolean; version: number }

const faqPath = '/api/admin/v1/support/faqs'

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
