import { mutate, query, read } from './http.ts'

export interface DictOption {
  code: string
  label: string
  sortOrder: number
  enabled: boolean
  days?: number | null
}

export type DictMap = Record<string, DictOption[]>
const path = '/api/admin/v1/system/dicts'

export function loadDicts(codes: readonly string[], history = false, signal?: AbortSignal) {
  const unique = [...new Set(codes.map(c => c.trim()).filter(Boolean))]
  return read<DictMap>(path + '?' + query({ codes: unique.join(','), history: history || undefined }), signal)
}

export function dictLabel(dicts: DictMap, type: string, code?: string | null) {
  return dicts[type]?.find(o => o.code === code)?.label ?? code ?? ''
}

export function choices(dicts: DictMap, type: string, current?: string | null): DictOption[] {
  const options = dicts[type] ?? []
  const active = options.filter(o => o.enabled !== false)
  if (!current || active.some(o => o.code === current)) return active
  return [...active, { code: current, label: dictLabel(dicts, type, current) + '（历史值）', enabled: false, sortOrder: 0 }]
}

export function checkChoice(dicts: DictMap, type: string, name: string, code: string, previous?: string | null) {
  if (code && code !== previous && !choices(dicts, type).some(o => o.code === code)) {
    throw new Error(name + '不存在或已停用，请重新选择')
  }
}

export interface DictGroup {
  id: string
  code: string
  name: string
  remark: string | null
  enabled: boolean
  version: number
}
export interface DictItem extends DictOption { id: string; version: number }
export interface DictView { group: DictGroup; fixed: boolean; codeLimit: number; items: DictItem[] }
const manage = path + '/manage'
export const listDictionaries = () => read<DictView[]>(manage)
export async function saveDictionary(groupId: string | undefined, id: string | undefined, body: object) {
  const base = groupId ? manage + '/' + encodeURIComponent(groupId) + '/items' : manage
  const response = await mutate(id ? base + '/' + encodeURIComponent(id) : base, id ? 'PUT' : 'POST', body)
  return (await response.json() as { id: string }).id
}

/** 只展示当前功能启用的字典项，不跨字典复用同名编码。 */
export function dictLabels(dicts: DictMap, code: string): Record<string, string> {
  return Object.fromEntries((dicts[code] ?? []).filter(item => item.enabled !== false).map(item => [item.code, item.label]))
}
