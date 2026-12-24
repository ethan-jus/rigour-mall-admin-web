<script setup lang="ts">
import { hasGlobalPermission as can } from '../router'

defineProps<{ permission: string; label: string; reason: string }>()
</script>

<template>
  <span v-if="can(permission)" class="unavailable-action" tabindex="0" :title="reason" :aria-label="label + '，不可用。' + reason" role="group">
    <button type="button" class="op-btn" disabled>{{ label }}</button>
    <span class="hint" aria-hidden="true">{{ reason }}</span>
  </span>
</template>

<style scoped>
.unavailable-action { display: inline-flex; cursor: not-allowed; }
.unavailable-action button { pointer-events: none; color: var(--text-3); opacity: 1; }
.hint { display: none; }
.unavailable-action:focus-visible .hint {
  display: block; position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%);
  max-width: min(360px, 85vw); padding: 8px 14px; border-radius: 8px;
  background: var(--text-1); color: var(--surface); font-size: 13px; white-space: normal; z-index: 20;
}
</style>
