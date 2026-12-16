<script setup lang="ts">
import { ref, watch } from 'vue'
import { currentToast } from '../toast'

const panel = ref<HTMLElement>()
// 原生模态框位于浏览器顶层，普通 z-index 无法覆盖它。
watch(currentToast, () => panel.value?.showPopover?.(), { flush: 'post' })
</script>

<template>
  <div
    v-if="currentToast" :key="currentToast.id" ref="panel" popover="manual"
    class="app-toast" :class="'is-' + currentToast.type"
    :role="currentToast.type === 'error' ? 'alert' : 'status'" aria-atomic="true"
  >{{ currentToast.message }}</div>
</template>

<style scoped>
.app-toast {
  position: fixed;
  inset: calc(24px + env(safe-area-inset-top, 0px)) 0 auto;
  margin: 0 auto;
  z-index: 200;
  width: fit-content;
  min-width: min(220px, 100% - 32px);
  max-width: min(380px, 100% - 32px);
  padding: 13px 17px;
  border-radius: 11px;
  background: var(--surface);
  border: 1px solid var(--line-strong);
  box-shadow: var(--shadow-lg);
  color: var(--text-1);
  font-size: 12.5px;
  display: flex;
  align-items: center;
  gap: 9px;
  overflow-wrap: anywhere;
  pointer-events: none;
}
.app-toast::before {
  content: '';
  flex: 0 0 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--success);
}
.app-toast.is-error::before { background: var(--danger); }
.app-toast.is-info::before { background: var(--brand); }
@media (prefers-reduced-motion: no-preference) {
  .app-toast { animation: toast-in .2s ease; }
  @keyframes toast-in {
    from { opacity: 0; transform: translateY(-14px) scale(.985); }
  }
}
</style>
