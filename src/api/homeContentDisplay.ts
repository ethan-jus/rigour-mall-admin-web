import { announcementPhases, announcementStatuses } from './announcements.ts'
import { hotModes, hotPhases, hotStatuses } from './hotProducts.ts'
import { dictLabels, loadDicts, type DictMap } from './dicts.ts'

const noticeStatus = 'operations_notice_status'
const noticePhase = 'operations_notice_display_phase'
const hotMode = 'operations_hot_mode'
const hotStatus = 'operations_hot_status'
const hotPhase = 'operations_hot_display_phase'

// 保留服务端排序，只展示业务契约支持的启用编码。不同组的同名状态不能混用。
function pick(dicts: DictMap, group: string, allowed: readonly string[]) {
  return Object.fromEntries(Object.entries(dictLabels(dicts, group))
    .filter(([code, label]) => allowed.includes(code) && label?.trim()))
}

function complete(labels: Record<string, string>, allowed: readonly string[]) {
  return Object.keys(labels).length === allowed.length
}

export function noticeLabels(dicts: DictMap) {
  const statuses = pick(dicts, noticeStatus, announcementStatuses)
  const phases = pick(dicts, noticePhase, announcementPhases)
  return {
    statuses, phases,
    complete: complete(statuses, announcementStatuses) && complete(phases, announcementPhases),
  }
}

export type NoticeLabels = ReturnType<typeof noticeLabels>

export async function loadNoticeLabels() {
  return noticeLabels(await loadDicts([noticeStatus, noticePhase]))
}

export function hotLabels(dicts: DictMap) {
  const modes = pick(dicts, hotMode, hotModes)
  const statuses = pick(dicts, hotStatus, hotStatuses)
  const phases = pick(dicts, hotPhase, hotPhases)
  return {
    modes, statuses, phases,
    complete: complete(modes, hotModes) && complete(statuses, hotStatuses) && complete(phases, hotPhases),
  }
}

export type HotLabels = ReturnType<typeof hotLabels>

export async function loadHotLabels() {
  return hotLabels(await loadDicts([hotMode, hotStatus, hotPhase]))
}
