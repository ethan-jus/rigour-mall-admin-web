<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { formatOrderAmount, safeFileUrl } from '../api/orderDisplay'
import { getOrderContract, type OrderContract } from '../api/orderSettings'
import EditorDialog from '../components/EditorDialog.vue'
import { useTask } from '../task'

const props = defineProps<{ orderNo: string }>()
const emit = defineEmits<{ close: []; loaded: [contract: OrderContract] }>()
const contract = ref<OrderContract>()
const { busy, error, run } = useTask()
const contractLabels = { PENDING: '待签署', PENDING_SIGN: '待签署', UNSIGNED: '待签署', SIGNED: '已签署', CANCELED: '已取消', CANCELLED: '已取消' }

onMounted(() => run(async () => {
  const current = await getOrderContract(props.orderNo)
  if (current.orderNo !== props.orderNo) throw new Error('合同与当前订单不匹配，请重新打开')
  contract.value = current
  emit('loaded', current)
}))
</script>

<template>
  <EditorDialog title="电子合同" eyebrow="ORDER CONTRACT" size="lg" @close="emit('close')">
    <p v-if="busy" role="status">正在读取电子合同…</p>
    <p v-else-if="error" class="sales-error" role="alert">{{ error }}</p>
    <article v-else-if="contract" class="contract-document">
      <h3>{{ contract.title }}</h3>
      <p>{{ contract.contractNo }} · {{ contractLabels[contract.status as keyof typeof contractLabels] ?? contract.status }}</p>
      <p>订单 {{ contract.orderNo }} · {{ contract.creditDays ?? '—' }} 天 · 到期 {{ contract.dueDate || '—' }} · {{ formatOrderAmount(contract.amount) }}</p>
      <a v-if="safeFileUrl(contract.contractFile?.url)" :href="safeFileUrl(contract.contractFile?.url)"
        class="btn" target="_blank" rel="noopener noreferrer">电子合同文件</a>
      <h4>下单时的合同模板正文 · 第 {{ contract.versionNo }} 版</h4>
      <pre>{{ contract.content }}</pre>
    </article>
    <template #footer><button class="btn" type="button" @click="emit('close')">关闭</button></template>
  </EditorDialog>
</template>

<style scoped>
.sales-error { color: var(--danger); }
.contract-document pre { overflow-wrap: anywhere; white-space: pre-wrap; font: inherit; }
</style>
