import { onScopeDispose, watch } from 'vue'
import { staff } from '../router'

export type PagePositions = Map<string, { page: number; size: number }>

// 仅在本次登录内保存已生效的查询和位置，不把业务数据、搜索词写入 URL 或持久存储。
const positions = new Map<string, unknown>()
watch(() => staff.value?.username, () => positions.clear(), { flush: 'sync' })

export function useSupplyMemory<T>(key: string, snapshot: () => T | undefined) {
  const owner = staff.value?.username
  onScopeDispose(() => {
    if (!owner || owner !== staff.value?.username) return
    const value = snapshot()
    if (value) positions.set(key, value)
  })
  return positions.get(key) as T | undefined
}
