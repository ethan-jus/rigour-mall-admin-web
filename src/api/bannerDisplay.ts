import { bannerPhases, bannerStatuses, bannerTargets } from './banners.ts'
import { dictLabels, loadDicts, type DictMap } from './dicts.ts'

const status = 'operations_banner_status'
const phase = 'operations_banner_display_phase'
const target = 'operations_banner_target_type'

// 保留服务端排序，只展示业务契约支持的启用编码。不同组的同名状态不能混用。
export function bannerLabels(dicts: DictMap) {
  function labels(group: string, allowed: readonly string[]) {
    return Object.fromEntries(Object.entries(dictLabels(dicts, group))
      .filter(([code, label]) => allowed.includes(code) && label?.trim()))
  }
  const statuses = labels(status, bannerStatuses)
  const phases = labels(phase, bannerPhases)
  const targets = labels(target, bannerTargets)
  return {
    statuses, phases, targets,
    complete: Object.keys(statuses).length === bannerStatuses.length
      && Object.keys(phases).length === bannerPhases.length
      && Object.keys(targets).length === bannerTargets.length,
  }
}

export type BannerLabels = ReturnType<typeof bannerLabels>

export async function loadBannerLabels() {
  return bannerLabels(await loadDicts([status, phase, target]))
}
