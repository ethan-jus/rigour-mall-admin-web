<script setup lang="ts">
import { ref } from 'vue'
import EditorDialog from '../components/EditorDialog.vue'
import { safeFileUrl } from '../api/orderDisplay'

defineProps<{ title: string; urls: string[]; removable?: boolean }>()
const emit = defineEmits<{ remove: [index: number] }>()
const failed = ref(new Set<string>())
const preview = ref('')

function failedImage(url: string) {
  failed.value.add(url)
  if (preview.value === url) preview.value = ''
}
</script>

<template>
  <div class="photos" :aria-label="title">
    <div v-for="(url, i) in urls" :key="url + i" class="photo">
      <button v-if="(removable ? url.startsWith('blob:') : safeFileUrl(url)) && !failed.has(url)" type="button"
        :aria-label="'预览' + title + (i + 1)" @click="preview = url">
        <img :src="url" :alt="title + (i + 1)" loading="lazy" referrerpolicy="no-referrer" @error="failedImage(url)" />
      </button>
      <span v-else>图片不可用</span>
      <button v-if="removable" type="button" class="remove" :aria-label="'移除' + title + (i + 1)" @click="emit('remove', i)">×</button>
    </div>
    <slot />
    <EditorDialog v-if="preview" size="lg" :title="title + '预览'" @close="preview = ''">
      <img class="preview" :src="preview" :alt="title" referrerpolicy="no-referrer" @error="failedImage(preview)" />
    </EditorDialog>
  </div>
</template>

<style scoped>
.photos { display: flex; flex-wrap: wrap; gap: 9px; }
.photo { position: relative; }
.photo > :first-child { display: grid; place-items: center; width: 62px; height: 62px; padding: 0; overflow: hidden;
  border: 1px solid var(--line); border-radius: 9px; background: var(--surface-2); font-size: 11px; color: var(--text-3); }
.photo button:first-child { cursor: zoom-in; }
.photo img { display: block; width: 100%; height: 100%; object-fit: cover; }
.remove { position: absolute; top: -5px; right: -5px; padding: 0; width: 19px; height: 19px;
  border: 1px solid var(--line); border-radius: 50%; color: var(--danger); background: var(--surface); }
.preview { display: block; max-width: 100%; max-height: 70dvh; margin: auto; }
</style>
