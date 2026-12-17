import { onBeforeUnmount } from 'vue'

/** 每个实例负责一种只读查询。关闭或切换时撤销旧请求，迟到的数据及错误都不再展示。 */
export function useOrderRead() {
  let current: AbortController | undefined
  function cancel() {
    current?.abort()
    current = undefined
  }
  onBeforeUnmount(cancel)

  async function load<T>(read: (signal: AbortSignal) => Promise<T>) {
    cancel()
    const request = new AbortController()
    current = request
    try {
      const result = await read(request.signal)
      if (!request.signal.aborted) return result
    } catch (cause) {
      if (!request.signal.aborted) throw cause
    } finally {
      if (current === request) current = undefined
    }
  }
  return { load, cancel }
}
