<script setup lang="ts">
import EditorDialog from './EditorDialog.vue'
defineProps<{ name: string; busy: boolean }>()
const emit = defineEmits<{ close: []; confirm: [] }>()
</script>
<template>
  <EditorDialog size="sm" title="删除确认" eyebrow="DELETE CONFIRMATION" @close="emit('close')">
    <div class="confirm-box">
      <div class="confirm-icon" aria-hidden="true">!</div>
      <h4>删除确认</h4>
      <p>确定删除「{{ name }}」吗？删除后该记录将从列表移除，操作不可恢复。</p>
    </div>
    <template #footer>
      <button type="button" class="btn" :disabled="busy" @click="emit('close')">取消</button>
      <button type="button" class="btn btn-danger" :disabled="busy" @click="emit('confirm')">确认删除</button>
    </template>
  </EditorDialog>
</template>
<style scoped>
.confirm-box { text-align: center; padding: 12px 8px 4px; }
.confirm-icon {
  width: 52px; height: 52px; margin: 0 auto 14px; border-radius: 50%;
  background: var(--danger-soft); color: var(--danger); display: grid; place-items: center; font-size: 24px;
}
.confirm-box h4 { margin: 0 0 8px; font-size: 15px; }
.confirm-box p { margin: 0; font-size: 12px; color: var(--text-2); line-height: 1.7; overflow-wrap: anywhere; }
</style>
