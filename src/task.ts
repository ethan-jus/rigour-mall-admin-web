import { ref } from 'vue'
import { clearToast, toast, useToastError } from './toast.ts'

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
      if (!error.value) toast(message)
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '请求失败，请重试'
    } finally {
      busy.value = false
    }
  }
  return { busy, error, run }
}
