<script setup lang="ts">
defineOptions({ inheritAttrs: false })
</script>

<template>
  <section class="inline-trace" aria-label="物流轨迹">
    <slot />
    <div class="form-actions"><slot name="footer" /></div>
  </section>
</template>

<style scoped>
.inline-trace { margin-block: 8px; padding: 12px; border: 1px solid var(--line); border-radius: 8px; }
</style>
