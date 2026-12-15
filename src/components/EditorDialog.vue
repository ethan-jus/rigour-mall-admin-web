<script setup lang="ts">
import { onMounted, ref } from 'vue'
defineProps<{
  title: string
  eyebrow?: string
  description?: string
  size?: 'sm' | 'lg' | 'xl'
}>()
const emit = defineEmits<{ close: [] }>()
const element = ref<HTMLDialogElement>()
onMounted(() => element.value?.showModal())
</script>
<template>
  <dialog
    ref="element" class="editor-dialog" :class="size && ['reference-dialog', 'reference-dialog-' + size]"
    :aria-label="title" @cancel.prevent="emit('close')"
  >
    <header v-if="size" class="reference-dialog-heading">
      <span v-if="eyebrow" class="eyebrow">{{ eyebrow }}</span>
      <h2>{{ title }}</h2>
      <p v-if="description">{{ description }}</p>
      <button type="button" class="reference-dialog-close" aria-label="关闭弹窗" @click="emit('close')">×</button>
    </header>
    <div v-else class="dialog-heading">
      <div v-if="eyebrow || description">
        <span v-if="eyebrow" class="eyebrow">{{ eyebrow }}</span>
        <h2>{{ title }}</h2>
        <p v-if="description">{{ description }}</p>
      </div>
      <h2 v-else>{{ title }}</h2>
      <button type="button" class="btn btn-ghost" aria-label="关闭" @click="emit('close')">×</button>
    </div>
    <div v-if="size" class="reference-dialog-body"><slot /></div>
    <slot v-else />
    <footer v-if="$slots.footer" class="reference-dialog-footer"><slot name="footer" /></footer>
  </dialog>
</template>

<style scoped>
.reference-dialog {
  max-width: calc(100vw - 32px);
  max-height: 90dvh;
  padding: 0;
  overflow: hidden;
  border-radius: 18px;
}
.reference-dialog[open] { display: flex; flex-direction: column; }
.reference-dialog-sm { width: 430px; }
.reference-dialog-lg { width: 880px; }
.reference-dialog-xl { width: 1120px; }
.reference-dialog::backdrop { background: rgb(20 14 48 / .48); backdrop-filter: blur(5px); }
:global(body[data-theme='tech']) .reference-dialog::backdrop { background: rgb(2 3 12 / .72); }
.reference-dialog-heading {
  position: relative;
  flex: none;
  padding: 21px 60px 15px 22px;
  border-bottom: 1px solid var(--line);
  background: var(--surface-2);
}
.reference-dialog-heading::before {
  position: absolute;
  inset: 0 0 auto;
  height: 3px;
  background: var(--brand-grad);
  content: '';
}
.reference-dialog-heading .eyebrow { font-size: 10px; font-weight: 700; letter-spacing: .14em; color: var(--brand); }
.reference-dialog-heading h2 { margin: 5px 0 0; font-size: 16.5px; font-weight: 800; overflow-wrap: anywhere; }
.reference-dialog-heading p { margin: 6px 0 0; font-size: 11.5px; color: var(--text-3); }
.reference-dialog-close {
  position: absolute;
  top: 16px;
  right: 16px;
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text-2);
  font-size: 17px;
  line-height: 1;
}
.reference-dialog-close:hover { color: var(--danger); border-color: var(--danger); }
.reference-dialog-body { min-height: 0; flex: 1 1 auto; overflow: auto; padding: 20px 22px; }
.reference-dialog-footer {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 9px;
  padding: 14px 22px;
  border-top: 1px solid var(--line);
  background: var(--surface-2);
}
@media (max-width: 650px) {
  .reference-dialog-body, .reference-dialog-footer { padding-inline: 16px; }
  .reference-dialog-heading { padding-left: 16px; }
}
</style>
