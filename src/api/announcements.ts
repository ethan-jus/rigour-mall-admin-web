import { mutate, query, read, request } from './http.ts'
import type { Page } from './system.ts'

export const announcementStatuses = ['PENDING', 'PUBLISHED', 'OFFLINE'] as const
export const announcementPhases = ['PENDING', 'SCHEDULED', 'ACTIVE', 'ENDED', 'OFFLINE'] as const
export type AnnouncementStatus = typeof announcementStatuses[number]
export type AnnouncementPhase = typeof announcementPhases[number]

export interface AnnouncementSummary {
  total: number
  published: number
  visible: number
  pending: number
  offline: number
}
export interface AnnouncementRow {
  id: string
  title: string
  content: string | null
  startAt: string
  endAt: string
  status: AnnouncementStatus
  displayPhase: AnnouncementPhase
  visible: boolean
  firstPublishedAt: string | null
  version: number
  updatedAt: string
  updatedBy: string | null
}
export interface AnnouncementPage extends Page<AnnouncementRow> {
  summary: AnnouncementSummary
  serverTime: string
  nextChangeAt: string | null
}
export interface AnnouncementConfig {
  title: string
  content: string
  startAt: string
  endAt: string
}
export interface NoticeCard {
  id: string
  title: string
}
export interface HomeNotices {
  serverTime: string
  nextChangeAt: string | null
  items: NoticeCard[]
}
export interface NoticeArticle {
  id: string
  title: string
  content: string
  startAt: string
  endAt: string
}

const base = '/api/admin/v1/announcements'
const home = '/api/mini/v1/home/notices'

export const getAnnouncements = (page: number, size: number) =>
  read<AnnouncementPage>(`${base}?${query({ page, size })}`)
export const getAnnouncement = (id: string) => read<AnnouncementRow>(`${base}/${encodeURIComponent(id)}`)

// 新增只提交可编辑字段，状态与版本由服务端决定；重试沿用同一个请求键。
export const createAnnouncement = (config: AnnouncementConfig, requestKey: string) =>
  request(base, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': requestKey },
    body: JSON.stringify({
      title: config.title, content: config.content, startAt: config.startAt, endAt: config.endAt,
    }),
  })

export const updateAnnouncement = (row: Pick<AnnouncementRow, 'id' | 'version'>, config: AnnouncementConfig) =>
  mutate(`${base}/${encodeURIComponent(row.id)}`, 'PUT', {
    title: config.title, content: config.content, startAt: config.startAt, endAt: config.endAt, version: row.version,
  })

export const setAnnouncementPublished = (row: Pick<AnnouncementRow, 'id' | 'version'>, published: boolean) =>
  mutate(`${base}/${encodeURIComponent(row.id)}/visibility`, 'PUT', { enabled: published, version: row.version })

export const deleteAnnouncement = (row: Pick<AnnouncementRow, 'id' | 'version'>) =>
  mutate(`${base}/${encodeURIComponent(row.id)}?version=${row.version}`, 'DELETE')

// 预览严格沿用小程序公开接口，不携带员工凭证。
export const getHomeNotices = () => read<HomeNotices>(home)
export const getHomeNotice = (id: string) => read<NoticeArticle>(`${home}/${encodeURIComponent(id)}`)
