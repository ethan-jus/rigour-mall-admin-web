import { computed, ref, shallowRef } from 'vue'

type ToastType = 'success' | 'info' | 'error'
export const currentToast = shallowRef<{ id: number; message: string; type: ToastType }>()
let timer: ReturnType<typeof setTimeout> | undefined
let id = 0

export function clearToast() {
  clearTimeout(timer)
  currentToast.value = undefined
}

export function toast(message: string, type: ToastType = 'success') {
  if (!message) return
  clearTimeout(timer)
  currentToast.value = { id: ++id, message, type }
  timer = setTimeout(clearToast, 3000)
}

// 错误值仍可供重试、禁用和空状态判断，提示本身只在全局显示。
export function useToastError() {
  const error = ref('')
  return computed({
    get: () => error.value,
    set(message: string) {
      error.value = message
      toast(message, 'error')
    },
  })
}
