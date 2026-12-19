import { useTask } from '../task.ts'
import { clearToast, currentToast, toast } from '../toast.ts'
import type { PageTurn } from '../api/listPage.ts'

/** 只撤销本次列表请求留下的错误，不覆盖其他操作或页面的提示。 */
export function useListTask() {
  const task = useTask()
  let failureId: number | undefined
  async function run(work: () => Promise<void>) {
    if (task.busy.value) return
    if (failureId !== undefined && currentToast.value?.id === failureId) clearToast()
    await task.run(work)
    const notice = currentToast.value
    failureId = notice?.type === 'error' && notice.message === task.error.value ? notice.id : undefined
  }
  return { ...task, run }
}

export function pageTurnFrom(total: number, reset: () => void): PageTurn {
  return {
    total,
    restart() {
      reset()
      toast('数据条数已变化，正在按原查询条件加载第一页。', 'info')
    },
  }
}
