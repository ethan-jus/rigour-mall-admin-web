import { onMounted, ref, shallowRef } from 'vue'
import { type DictMap } from '../api/dicts'
import { exportLedger, getLedger, ledgerDicts, type Ledger, type LedgerFilters } from '../api/ledgers'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'

/** 两类账款都保留已生效的查询，翻页、重试、保存后刷新和导出使用相同条件。 */
export function useLedger<K extends Ledger>(kind: K) {
  const table = shallowRef<Awaited<ReturnType<typeof getLedger<K>>>>()
  const labels = shallowRef<DictMap>({})
  const query = shallowRef<LedgerFilters>({})
  const notice = ref('')
  const { busy, error, run } = useTask()
  const download = useTask()
  let currentPage = 1

  function load(page = currentPage, filters = query.value, message = '') {
    if (!can(kind)) return
    return run(async () => {
      currentPage = page
      query.value = { ...filters }
      table.value = undefined
      notice.value = message
      download.error.value = ''
      const [data, dicts] = await Promise.all([
        getLedger(kind, query.value, page),
        Object.keys(labels.value).length ? labels.value : ledgerDicts(kind),
      ])
      labels.value = dicts
      const last = Math.max(1, Math.ceil(data.total / data.size))
      currentPage = Math.min(page, last)
      table.value = last < page ? await getLedger(kind, query.value, last) : data
    })
  }

  function downloadList() {
    if (can(kind) && can(kind + '.export') && table.value && !busy.value) {
      void download.run(() => exportLedger(kind, query.value))
    }
  }

  onMounted(() => load())
  return { table, labels, query, notice, load, busy, error, downloadList, exporting: download.busy, exportError: download.error }
}
