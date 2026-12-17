import { ref } from 'vue'
import { clearToast, currentToast, toast, useToastError } from './toast.ts'

export function useTask() {
  const busy = ref(false),
    error = useToastError()
  async function run(work: () => Promise<void>, message = '') {
    if (busy.value) return
    if (message) clearToast()
    busy.value = true
    error.value = ''
    try {
      await work()
      // 保存后嵌套的列表或详情刷新可能失败，保留具体失败原因。
      if (!error.value && currentToast.value?.type !== 'error') toast(message)
    } catch (cause) {
      if (cause instanceof SyntaxError) error.value = '服务响应异常，请稍后重试'
      else if (cause instanceof TypeError) {
        error.value = /fetch|network|load failed|网络/i.test(cause.message)
          ? '网络连接失败，请检查网络后重试' : '请求失败，请重试'
      } else error.value = cause instanceof Error ? cause.message : '请求失败，请重试'
    } finally {
      busy.value = false
    }
  }
  return { busy, error, run }
}
