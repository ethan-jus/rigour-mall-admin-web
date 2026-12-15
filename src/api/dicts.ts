import { query, read } from './http.ts'

export interface DictOption {
  code: string
  label: string
  sortOrder: number
}

export type DictMap = Record<string, DictOption[]>

const cache = new Map<string, DictOption[]>()

export async function loadDicts(codes: readonly string[], force = false): Promise<DictMap> {
  const unique = Array.from(new Set(codes.map((c) => c.trim()).filter(Boolean)))
  const missing = force ? unique : unique.filter((code) => !cache.has(code))
  if (missing.length) {
    const fetched = await read<DictMap>('/api/admin/v1/system/dicts?' + query({ codes: missing.join(',') }))
    for (const code of missing) {
      cache.set(code, fetched[code] ?? [])
    }
  }
  const result: DictMap = {}
  for (const code of unique) {
    result[code] = cache.get(code) ?? []
  }
  return result
}

export function clearDictCache() {
  cache.clear()
}
