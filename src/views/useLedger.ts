import { onMounted, shallowRef } from 'vue'
import { type DictMap } from '../api/dicts'
import { exportLedger, getLedger, ledgerDicts, type Ledger, type LedgerFilters } from '../api/ledgers'
import { hasGlobalPermission as can } from '../router'
import { pageTurnFrom, useListTask } from './useListTask'
import { useTask } from '../task'
import { resolveListPage, type PageTurn } from '../api/listPage'
import { toast } from '../toast'

/** 两类账款都保留已生效的查询，翻页、重试、保存后刷新和导出使用相同条件。 */
export function useLedger<K extends Ledger>(kind: K) {
  const table = shallowRef<Awaited<ReturnType<typeof getLedger<K>>>>()
  const labels = shallowRef<DictMap>({})
  const query = shallowRef<LedgerFilters>({})
  const { busy, error, run } = useListTask()
  const download = useTask()
  let currentPage = 1
  let pendingTurn: PageTurn | undefined

  function load(page = currentPage, filters = query.value, message = '') {
    if (!can(kind)) return
    return run(async () => {
      // 翻页原样沿用已提交条件。重新搜索会传入新的筛选对象。
      if (filters !== query.value || message) pendingTurn = undefined
      else if (table.value && page !== currentPage) {
        pendingTurn = pageTurnFrom(table.value.total, () => {
          currentPage = 1
          pendingTurn = undefined
        })
      }
      currentPage = page
      query.value = { ...filters }
      table.value = undefined
      toast(message)
      const [data, dicts] = await Promise.all([
        getLedger(kind, query.value, page),
        Object.keys(labels.value).length ? labels.value : ledgerDicts(kind),
      ])
      labels.value = dicts
      table.value = await resolveListPage(page, data, target => getLedger(kind, query.value, target), pendingTurn)
      currentPage = table.value.page
      pendingTurn = undefined
    })
  }

  function downloadList() {
    if (can(kind) && can(kind + '.export') && table.value && !busy.value) {
      void download.run(() => exportLedger(kind, query.value), '账款清单已导出')
    }
  }

  onMounted(() => load())
  return { table, labels, query, load, busy, error, downloadList, exporting: download.busy }
}
