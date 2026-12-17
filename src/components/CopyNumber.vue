<script setup lang="ts">
import { toast } from '../toast'

const { value } = defineProps<{ value?: string | null }>()
async function copy(event: MouseEvent) {
  const button = event.currentTarget as HTMLButtonElement
  if (!value) return
  try {
    await navigator.clipboard.writeText(value)
    toast('单号已复制')
  } catch {
    // 普通 HTTP 环境可能没有剪贴板权限，保留手动复制的途径。
    const range = document.createRange()
    range.selectNodeContents(button)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    toast('请按 Ctrl+C 或使用系统菜单复制单号', 'info')
  }
}
</script>

<template>
  <button v-if="value" type="button" class="copy-no" :title="'复制单号 ' + value" @click="copy">{{ value }}</button>
  <span v-else>—</span>
</template>

<style scoped>
.copy-no {
  color: inherit;
  font: inherit;
  text-align: left;
  white-space: normal;
  overflow-wrap: anywhere;
  padding: 0;
  border: 0;
  background: none;
  cursor: copy;
  user-select: text;
}
.copy-no:hover, .copy-no:focus-visible { color: var(--brand); text-decoration: underline; }
</style>
