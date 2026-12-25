<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { formatCatalogTime } from '../api/catalogTime'
import { safeFileUrl } from '../api/orderDisplay'
import type { OrderContract } from '../api/orderSettings'
import { signatureEvidence, signedOriginal } from './orderContractCopy'

const props = defineProps<{ contract: OrderContract; buyerName?: string | null; compact?: boolean }>()
const emit = defineEmits<{ original: [] }>()
const failed = ref(false)
const original = computed(() => signedOriginal(props.contract))
const signature = computed(() => props.contract.hasSignature && safeFileUrl(props.contract.signatureUrl))
watch(() => props.contract, () => { failed.value = false })
</script>

<template>
  <section class="signature" :class="{ compact }" aria-label="甲方手写签名">
    <header><strong>甲方手写签名</strong><span>{{ signatureEvidence(contract) }}</span></header>
    <p>订单用户　{{ buyerName || '未记录' }}<template v-if="contract.signerName">　签署人　{{ contract.signerName }}</template></p>
    <img v-if="signature && !failed" :src="signature" alt="本单留存的甲方手写签名" referrerpolicy="no-referrer" @error="failed = true">
    <div v-else class="unavailable">
      手签图片暂不可用，请刷新合同后重试。
    </div>
    <small>
      <template v-if="contract.signedAt">签署时间　{{ formatCatalogTime(contract.signedAt) }}　</template>
      <button v-if="original.url" class="link-btn" type="button" @click="emit('original')">查看签署原件 PDF</button>
      <template v-else>{{ original.message }}</template>
    </small>
    <small v-if="compact" class="evidence-note">签署信息以本订单留存的合同原件为准。</small>
  </section>
</template>

<style scoped>
.signature { border: 1px solid var(--line); border-radius: 9px; margin-top: 20px; background: var(--surface); padding: 20px; overflow-wrap: anywhere; }
header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px 15px; font-size: 13px; }
header span { color: var(--brand-ink); border: 1px solid var(--line); border-radius: 6px; background: var(--brand-soft); padding: 5px 9px; font-weight: 600; font-size: 11px; }
p { margin: 7px 0 10px; color: var(--text-2); font-size: 11px; }
img { display: block; max-width: 100%; width: 360px; height: 112px; object-fit: contain; object-position: left center; background: white; border-radius: 5px; }
.unavailable { padding: 22px 14px; border: 1px dashed var(--line-strong); background: var(--surface-2); border-radius: 6px; font-size: 11px; color: var(--text-3); }
small { display: block; font-size: 10px; color: var(--text-3); margin-top: 8px; line-height: 1.9; }
.compact { padding: 13px 15px; margin-top: 14px; }
@media (min-width: 801px) {
  .compact { display: grid; grid-template-columns: minmax(150px,.8fr) minmax(220px,1.5fr); align-items: center; gap: 6px 25px; }
  .compact :is(img,.unavailable) { grid-column: 2; grid-row: 1 / 3; min-height: 65px; box-sizing: border-box; }
  .compact header { justify-content: flex-start; }
  .compact small { grid-column: 1 / -1; }
  .compact img { width: 100%; height: 65px; padding: 12px; }
  .compact p { margin: 0; }
  .compact small { margin: 2px 0 0; }
}
</style>
