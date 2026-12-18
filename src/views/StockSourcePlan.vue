<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { can } from '../router'
import EditorDialog from '../components/EditorDialog.vue'
import StockPlanDetail from './StockPlanDetail.vue'
import { loadSourcePlan, sourcePlanViews } from './stockPlan'
import { useLinkedDetail } from './urgentPlan'

const props = defineProps<{ warehouseId: string; planNo: string }>()
const emit = defineEmits<{ close: [] }>()
const views = computed(() => sourcePlanViews(can))
const loading = ref(false)
const { current, open } = useLinkedDetail<Awaited<ReturnType<typeof loadSourcePlan>>>()

function load() {
  void open(async signal => {
    loading.value = true
    try {
      return await loadSourcePlan(props.warehouseId, props.planNo, views.value, signal)
    } finally {
      if (!signal.aborted) loading.value = false
    }
  })
}
watch([() => props.warehouseId, () => props.planNo, views], load, { immediate: true })
</script>

<template>
  <StockPlanDetail v-if="current" :detail="current.detail" :arrivals="current.arrivals"
    mode="source" @close="emit('close')" />
  <EditorDialog v-else class="supply-dialog" :title="'来源备货计划 · ' + planNo" @close="emit('close')">
    <p role="status">{{ loading ? '正在查询来源计划…' : '暂时无法查看该计划，请核对单号和查看权限。' }}</p>
    <div class="form-actions">
      <button class="btn" @click="emit('close')">返回库存详情</button>
      <button v-if="!loading && views.length" class="btn btn-primary" @click="load">重试</button>
    </div>
  </EditorDialog>
</template>
