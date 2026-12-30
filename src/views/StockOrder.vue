<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { loadOrderLabels, type OrderLabels } from '../api/orderDisplay'
import EditorDialog from '../components/EditorDialog.vue'
import { hasGlobalPermission } from '../router'
import OrderDetailDialog from './OrderDetailDialog.vue'
import { useLinkedDetail, type OrderSource } from './urgentPlan'

const props = defineProps<{ orderNo: string; source?: OrderSource }>()
const emit = defineEmits<{ close: [] }>()
const allowed = computed(() => hasGlobalPermission('orders') && !!props.orderNo.trim())
const loading = ref(false)
const { current: labels, open, close } = useLinkedDetail<OrderLabels>()

function dismiss() {
  close()
  emit('close')
}
function load() {
  if (!allowed.value) {
    dismiss()
    return
  }
  void open(async signal => {
    loading.value = true
    try {
      return await loadOrderLabels(signal)
    } finally {
      if (!signal.aborted) loading.value = false
    }
  })
}
watch([() => props.orderNo, allowed], load, { immediate: true })
</script>

<template>
  <OrderDetailDialog v-if="allowed && labels" :key="orderNo" supply readonly :order-no="orderNo"
    :source="source" :labels="labels" @close="dismiss" />
  <EditorDialog v-else-if="allowed" class="supply-dialog" :title="'订单详情（只读） · ' + orderNo" @close="dismiss">
    <p role="status">{{ loading ? '正在加载订单信息…' : '订单信息加载失败，请重试。' }}</p>
    <div class="form-actions">
      <button type="button" class="btn" @click="dismiss">返回</button>
      <button v-if="!loading" type="button" class="btn btn-primary" @click="load">重试</button>
    </div>
  </EditorDialog>
</template>
