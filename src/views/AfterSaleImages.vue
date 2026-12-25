<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from 'vue'
import EditorDialog from '../components/EditorDialog.vue'
import { safeFileUrl } from '../api/orderDisplay'

const props = defineProps<{ title: string; urls: string[]; removable?: boolean; renew?: (url: string) => Promise<string> }>()
const emit = defineEmits<{ remove: [index: number] }>()
const failed = ref(new Set<string>())
const preview = ref('')

const renewed = ref(new Map<string, string>())
let generation = 0
let selection = 0
function reset() {
  generation++
  selection++
  preview.value = ''
  renewed.value.clear()
  failed.value.clear()
}
watch(() => props.urls, reset)
onBeforeUnmount(reset)

async function refresh(url: string) {
  const current = generation
  const next = await props.renew?.(url).catch(() => '')
  if (generation !== current || !props.urls.includes(url)) return ''
  if (!safeFileUrl(next) || !next) {
    failed.value.add(url)
    return ''
  }
  renewed.value.set(url, next)
  failed.value.delete(url)
  return next
}

async function show(url: string) {
  const id = ++selection
  const next = props.renew ? await refresh(url) : url
  if (id === selection) preview.value = next
}

async function failedImage(url: string) {
  if (props.renew && !renewed.value.has(url)) {
    const next = await refresh(url)
    if (next && next !== url) return
  }
  failed.value.add(url)
}
</script>

<template>
  <div class="photos" :aria-label="title">
    <div v-for="(url, i) in urls" :key="url + i" class="photo">
      <button v-if="(removable ? url.startsWith('blob:') : safeFileUrl(url)) && (!failed.has(url) || renew)" type="button"
        :aria-label="'预览' + title + (i + 1)" @click="show(url)">
        <span v-if="failed.has(url)">点击重试</span>
        <img v-else :src="renewed.get(url) || url" :alt="title + (i + 1)" loading="lazy" referrerpolicy="no-referrer" @error="failedImage(url)" />
      </button>
      <span v-else>图片不可用</span>
      <button v-if="removable" type="button" class="remove" :aria-label="'移除' + title + (i + 1)" @click="emit('remove', i)">×</button>
    </div>
    <slot />
    <EditorDialog v-if="preview" size="lg" :title="title + '预览'" @close="preview = ''">
      <img class="preview" :src="preview" :alt="title" referrerpolicy="no-referrer" @error="preview = ''" />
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
