<script setup lang="ts">
import { onMounted, ref } from 'vue'
defineProps<{ title: string }>()
const emit = defineEmits<{ close: [] }>()
const element = ref<HTMLDialogElement>()
onMounted(() => element.value?.showModal())
</script>
<template>
  <dialog class="editor-dialog" ref="element" :aria-label="title" @cancel.prevent="emit('close')">
    <div class="dialog-heading">
      <h2>{{ title }}</h2>
      <button type="button" class="btn btn-ghost" aria-label="关闭" @click="emit('close')">×</button>
    </div>
    <slot />
  </dialog>
</template>
