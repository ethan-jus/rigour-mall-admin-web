import { ref } from 'vue'
export function useTask() {
  const busy = ref(false),
    error = ref(''),
    notice = ref('')
  async function run(work: () => Promise<void>, message = '') {
    if (busy.value) return
    busy.value = true
    error.value = ''
    notice.value = ''
    try {
      await work()
      notice.value = message
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : '请求失败，请重试'
    } finally {
      busy.value = false
    }
  }
  return { busy, error, notice, run }
}
