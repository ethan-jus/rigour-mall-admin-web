import { query, request } from './http.ts'
import type { Page } from './system.ts'

export const modes = [
  { code: 'AI', label: 'AI 自动计分', count: 'aiCount' },
  { code: 'MANUAL', label: '手动计分', count: 'manualCount' },
  { code: 'CHALLENGE', label: '闯关', count: 'challengeCount' },
  { code: 'ENDGAME', label: '残局清台', count: 'endgameCount' },
  { code: 'ARENA', label: '守擂', count: 'arenaCount' },
  { code: 'TRAINING', label: '智能训练', count: 'trainingCount' },
  { code: 'GRADING', label: '等级评定', count: 'gradingCount' },
] as const

type Mode = (typeof modes)[number]['code']
type DeviceCounts = {
  deviceCount?: number
  purchaseCount?: number
  rentCount?: number
  onlineCount?: number
  unknownOwnershipCount?: number
}
export type ClubSummary = DeviceCounts & { clubCount?: number }
export type HawkClub = DeviceCounts & {
  clubId: string
  clubName?: string | null
  province?: string | null
  city?: string | null
}

export interface HawkDevice {
  clubId: string
  deviceId: string
  sn?: string | null
  deviceName?: string | null
  site?: string | null
  status?: number | null
  lastOnlineTime?: string | null
  onlineSeconds?: number | null
  cooperationType?: number | null
  startDate?: string | null
  endDate?: string | null
  contractNeedsReview?: boolean
}

export interface UserSummary {
  userCount?: number
  todayUsers?: number
  yesterdayUsers?: number
  last30Users?: number
}
export type HawkUser = Partial<Record<(typeof modes)[number]['count'], number>> & {
  userId: string
  userName?: string | null
  maskedPhone?: string | null
  latestActivityAt?: string | null
  latestClubName?: string | null
}

export type ActivityScope = { userId: string } | { clubId: string; deviceId: string }
interface Activity {
  recordId: string
  mode: Mode
  userId?: string | null
  userName?: string | null
  clubId?: string | null
  clubName?: string | null
  deviceId?: string | null
  startedAt?: string | null
  endedAt?: string | null
  durationSeconds?: number | null
  result?: string | null
}

export type HawkPage<T, S> = Page<T> & { summary?: S | null }
export interface HawkQuery {
  page: number
  size: number
  keyword: string
  mode: Mode | ''
  signal: AbortSignal
}
const base = '/api/admin/v1/hawk/'
async function list<T, S = never>(
  path: string,
  { page, size, signal }: HawkQuery,
  filters: Record<string, string>,
): Promise<HawkPage<T, S>> {
  const url = base + path + '?' + query({ page, size, ...filters })
  return (await request(url, { signal })).json()
}

export const listHawkClubs = (q: HawkQuery) =>
  list<HawkClub, ClubSummary>('clubs', q, { keyword: q.keyword })
export const listHawkDevices = (q: HawkQuery, clubId: string) =>
  list<HawkDevice>('devices', q, { clubId, keyword: q.keyword })
export const listHawkUsers = (q: HawkQuery) =>
  list<HawkUser, UserSummary>('users', q, { keyword: q.keyword })
export function listHawkActivities(q: HawkQuery, scope: ActivityScope) {
  const { mode } = q
  return list<Activity>('activities', q, 'userId' in scope
    ? { userId: scope.userId, mode }
    : { clubId: scope.clubId, deviceId: scope.deviceId, mode })
}

export async function exportHawk(kind: 'clubs' | 'users', keyword: string, signal: AbortSignal) {
  const params = query({ keyword })
  const response = await request(base + kind + '/export' + (params ? '?' + params : ''), { signal })
  if (response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'text/csv') {
    throw new Error('未收到 CSV 文件，请稍后重试')
  }
  return response.blob()
}

// 鹰眼返回带偏移的时间，避免重复补 UTC 标记。
const shanghai = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  dateStyle: 'short',
  timeStyle: 'medium',
})
export function hawkTime(value?: string | null) {
  const stamp = value ? Date.parse(value) : NaN
  return Number.isFinite(stamp) ? shanghai.format(stamp) : '—'
}

export function duration(seconds?: number | null) {
  if (seconds == null || !Number.isSafeInteger(seconds) || seconds < 0) return '—'
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':')
}

export function deviceStatus(status?: number | null) {
  switch (status) {
    case 0: return { label: '离线', tone: 'muted' }
    case 1: return { label: '在线', tone: 'success' }
    case 2: return { label: '维修', tone: 'warn' }
    default: return { label: '未知', tone: 'muted' }
  }
}

export function cooperation(type?: number | null) {
  return type == null ? '未知' : (['采购', '租用', '续租'][type] ?? '未知')
}

export function activityResult(mode: Mode, result?: string | null) {
  switch (result) {
    case 'COMPLETED': return '已完成'
    case 'SUCCESS': return '成功'
    case 'PASSED': return '通过'
    case 'FAILED': return mode === 'GRADING' ? '未通过' : '失败'
    default: return result || '—'
  }
}
