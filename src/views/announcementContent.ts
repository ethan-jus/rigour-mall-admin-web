import { formatCatalogTime } from '../api/catalogTime.ts'
import { announcementStatuses, type AnnouncementConfig, type AnnouncementRow, type AnnouncementStatus } from '../api/announcements.ts'

export const noticeTitleLimit = 100
export const noticeContentLimit = 20000

const unsafeContent = /<[\/!a-z?][^>]*>|\[[^\]]*\]\s*\(/i

export function noticeDraft(detail?: AnnouncementRow) {
  return {
    title: detail?.title ?? '',
    content: detail?.content ?? '',
    startAt: inputTime(detail?.startAt),
    endAt: inputTime(detail?.endAt),
  }
}

export function inputTime(stamp?: string | null) {
  return stamp ? formatCatalogTime(stamp).replace(' ', 'T') : ''
}

/** 录入值为上海墙上时间，发送时补 +08:00 时区偏移；校验回读排除无效日期。 */
export function shanghaiTime(value: string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(value)) throw new Error('请完整填写排期，精确到秒')
  const time = value.length === 16 ? value + ':00' : value
  const stamp = time + '+08:00'
  if (inputTime(stamp) !== time) throw new Error('排期时间无效')
  return stamp
}

export function toAnnouncementConfig(draft: ReturnType<typeof noticeDraft>): AnnouncementConfig {
  const title = draft.title.trim()
  const content = draft.content.replace(/\r\n?/g, '\n').trim()
  if (!title || Array.from(title).length > noticeTitleLimit) throw new Error('标题请填写 1 至 100 字')
  if (!content || Array.from(content).length > noticeContentLimit) throw new Error('正文请填写 1 至 20000 字')
  if (unsafeContent.test(content)) throw new Error('正文不支持 HTML、内嵌图片或链接')
  const startAt = shanghaiTime(draft.startAt)
  const endAt = shanghaiTime(draft.endAt)
  if (startAt >= endAt) throw new Error('排期结束时间须晚于开始时间')
  return { title, content, startAt, endAt }
}

/** 已发布公告再次编辑保存后自动回到草稿，需重新发布。 */
export function returnsToDraft(row: Pick<AnnouncementRow, 'status'>) {
  return row.status !== 'PENDING'
}

export function canDeleteNotice(row: Pick<AnnouncementRow, 'status'>) {
  return row.status !== 'PUBLISHED'
}

/** 发布或下线的目标状态；已发布只能下线，其余状态可发布。 */
export function noticeVisibilityTarget(row: Pick<AnnouncementRow, 'status'>): AnnouncementStatus {
  return row.status === 'PUBLISHED' ? 'OFFLINE' : 'PUBLISHED'
}

export function noticeStatusKnown(status: string) {
  return (announcementStatuses as readonly string[]).includes(status)
}
