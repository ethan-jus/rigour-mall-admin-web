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
  offlineCount?: number
  repairCount?: number
  unknownOwnershipCount?: number
}
export type ClubSummary = DeviceCounts & { clubCount?: number }
export type HawkClub = DeviceCounts & {
  clubId: string
  clubName?: string | null
  playerCount?: number
  lastPlayedAt?: string | null
  province?: string | null
  city?: string | null
}

type ModeCounts = Partial<Record<(typeof modes)[number]['count'], number>>
export interface HawkDevice extends ModeCounts {
  playerCount?: number
  lastPlayedAt?: string | null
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
interface Played {
  playedSeconds?: number | null
  missingDurationCount?: number | null
}

export interface Player extends Played {
  userId: string
  userName?: string
  maskedPhone?: string
  activityCount: number
  lastPlayedAt: string
}

export interface StatusEvent {
  previousStatus?: number
  newStatus: number
  changedAt: string
  source: 'REPORT' | 'TIMEOUT'
}

export type HawkUser = ModeCounts & Played & {
  userId: string
  userName?: string | null
  maskedPhone?: string | null
  latestActivityAt?: string | null
  latestClubName?: string | null
  latestDeviceName?: string | null
  latestDeviceSn?: string | null
}

export type ActivityScope = { userId: string } | { clubId: string; deviceId: string }
/** 已结束活动；模式明细字段仅在该模式有来源时返回，其余为空。 */
export interface Activity {
  recordId: string
  mode: Mode
  userId?: string | null
  userName?: string | null
  clubId?: string | null
  clubName?: string | null
  deviceId?: string | null
  deviceName?: string | null
  deviceSn?: string | null
  startedAt?: string | null
  endedAt?: string | null
  durationSeconds?: number | null
  result?: string | null
  ballType?: string | null
  gameScore?: number | null
  gameWin?: boolean | null
  totalFrames?: number | null
  totalFouls?: number | null
  totalShot?: number | null
  potSuccessRate?: number | null
  questionName?: string | null
  challengeGrade?: number | null
  challengeStage?: number | null
  questionId?: string | null
  shotCount?: number | null
  totalScore?: string | null
  maxScore?: string | null
  examLevel?: number | null
  questionCount?: number | null
}

export type HawkPage<T, S> = Page<T> & { summary?: S | null }
export interface HawkQuery {
  page: number
  size: number
  filters?: Record<string, string>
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
  list<HawkClub, ClubSummary>('clubs', q, { keyword: q.keyword, ...q.filters })
export const listHawkDevices = (q: HawkQuery, clubId: string) =>
  list<HawkDevice>('devices', q, { clubId, keyword: q.keyword })
export const listHawkUsers = (q: HawkQuery) =>
  list<HawkUser, UserSummary>('users', q, { keyword: q.keyword, ...q.filters })
export const listHawkPlayers = (q: HawkQuery, clubId: string, deviceId: string) =>
  list<Player>('players', q, { clubId, deviceId })
export const listRenewals = (q: HawkQuery, clubId: string, deviceId: string) =>
  list<Pick<HawkDevice, 'startDate' | 'endDate'>>('renewals', q, { clubId, deviceId })
export const listStatusEvents = (q: HawkQuery, clubId: string, deviceId: string) =>
  list<StatusEvent>('status-events', q, { clubId, deviceId })

export function listHawkActivities(q: HawkQuery, scope: ActivityScope) {
  const { mode } = q
  return list<Activity>('activities', q, 'userId' in scope
    ? { userId: scope.userId, mode }
    : { clubId: scope.clubId, deviceId: scope.deviceId, mode })
}

export async function exportHawk(kind: 'clubs' | 'users', keyword: string, signal: AbortSignal, filters = {}) {
  const params = query({ keyword, ...filters })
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

export function playedTime(row: Played) {
  const value = duration(row.playedSeconds)
  return row.missingDurationCount ? value + '（缺 ' + row.missingDurationCount + ' 条）' : value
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

export function modeLabel(mode: Mode) {
  return modes.find(m => m.code === mode)?.label ?? mode
}

export function ballTypeLabel(value?: string | null) {
  switch (value) {
    case 'EIGHT_BALL': return '中式 8 球'
    case 'NINE_BALL': return '中式 9 球'
    case 'SIX_BALL': return '六球'
    case 'FOUR_BALL': return '四球'
    default: return value || '—'
  }
}

export function challengeGradeLabel(value?: number | null) {
  switch (value) {
    case 1: return '初级'
    case 2: return '中级'
    case 3: return '高级'
    case null:
    case undefined: return '—'
    default: return `等级 ${value}`
  }
}

export interface ActivityResultRow {
  label: string
  value: string
}

/** 按模式整理台球侧实际提供的活动结果字段，缺失字段不补占位。 */
export function activityResultRows(item: Activity): ActivityResultRow[] {
  const rows: ActivityResultRow[] = []
  const add = (label: string, value: string | number | null | undefined, suffix = '') => {
    if (value === null || value === undefined || value === '') return
    rows.push({ label, value: `${value}${suffix}` })
  }
  switch (item.mode) {
    case 'AI':
    case 'MANUAL':
      if (item.ballType) add('赛制', ballTypeLabel(item.ballType))
      add('得分', item.gameScore)
      if (item.gameWin === true) add('胜负', '胜')
      else if (item.gameWin === false) add('胜负', '负')
      add('总对局数', item.totalFrames)
      add('犯规数', item.totalFouls)
      add('出杆数', item.totalShot)
      add('进球成功率', item.potSuccessRate, '%')
      add('记录方式', item.mode === 'AI' ? 'AI 自动计分' : '手动计分')
      break
    case 'CHALLENGE':
      add('题目', item.questionName)
      if (item.challengeGrade != null) add('关卡等级', challengeGradeLabel(item.challengeGrade))
      add('题位', item.challengeStage)
      break
    case 'ENDGAME':
      add('题目编号', item.questionId)
      break
    case 'ARENA':
      add('题目', item.questionName)
      if (item.ballType) add('球型', ballTypeLabel(item.ballType))
      break
    case 'TRAINING':
      add('训练项目', item.questionName)
      add('杆数', item.shotCount)
      break
    case 'GRADING':
      add('总分', item.totalScore)
      add('满分', item.maxScore)
      add('考试等级', item.examLevel)
      add('题目数量', item.questionCount)
      add('杆数', item.shotCount)
      break
  }
  return rows
}

export function activitySummary(item: Activity) {
  const rows = activityResultRows(item)
  return rows.length ? rows.slice(0, 2).map(row => `${row.label}：${row.value}`).join(' / ') : '—'
}

export interface RenewalLine {
  deviceId: number
  name: string
  sn: string
  months: number
  originalEnd: string
  newEnd: string
  amount: number
}

export interface RenewalRecord {
  clubId: number
  clubName: string
  orderNo: string
  orderSource: 'MALL_MINI' | 'BILLIARDS_MINI'
  payStatus: 'UNPAID' | 'PAID' | 'CLOSED'
  fulfillStatus: 'PENDING' | 'SUCCESS' | 'ERROR'
  deviceCount: number
  totalAmount: number
  createdAt: string
  paidAt?: string
  fulfilledAt?: string
  errorCode?: string
  lines?: RenewalLine[]
}

export async function listHawkRenewals(filters: Record<string, string>, page: number, signal: AbortSignal) {
  const params = query({ ...filters, page, size: 20 })
  const response = await request(base + 'renewal-orders?' + params, { signal })
  return await response.json() as { items: RenewalRecord[]; total: number }
}
