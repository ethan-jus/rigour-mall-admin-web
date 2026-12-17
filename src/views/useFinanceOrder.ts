import { onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { ApiError } from '../api/http.ts'
import { loadOrderLabels, type OrderLabels } from '../api/orderDisplay.ts'
import { toast } from '../toast.ts'
import { useOrderRead } from './useOrderRead.ts'

/** 财务单据反查订单。只有选中的订单号显示进度，不占用收付款或导出的提交锁。 */
export function useFinanceOrder(available: () => boolean) {
  const order = shallowRef<{ no: string; labels: OrderLabels }>()
  const openingOrder = ref('')
  const read = useOrderRead()
  let sequence = 0

  function closeOrder() {
    sequence++
    read.cancel()
    openingOrder.value = ''
    order.value = undefined
  }

  async function showOrder(no: string) {
    if (!no || !available() || openingOrder.value === no || order.value) return
    const current = ++sequence
    openingOrder.value = no
    try {
      const labels = await read.load(loadOrderLabels)
      if (labels && current === sequence && available()) order.value = { no, labels }
    } catch (error) {
      if (current === sequence && available()) {
        toast(error instanceof ApiError ? error.message : '订单字典加载失败，请重试。', 'error')
      }
    } finally {
      if (current === sequence) openingOrder.value = ''
    }
  }

  watch(available, allowed => { if (!allowed) closeOrder() }, { flush: 'sync' })
  onBeforeUnmount(closeOrder)
  return { order, openingOrder, showOrder, closeOrder }
}
