<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import EditorDialog from './EditorDialog.vue'
import { useToastError } from '../toast'
import { photoUrl, uploadPhoto } from '../api/supply'

const props = defineProps<{ modelValue?: string[] | null; readonly?: boolean; required?: boolean; inlinePreview?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [string[]]; busy: [boolean] }>()
const images = ref<Record<string, string>>({})
const preview = ref('')
const busy = ref(false)
const error = useToastError()
let disposed = false
watch(() => props.modelValue, async (keys) => {
  if (!keys?.includes(preview.value)) preview.value = ''
  for (const [key, url] of Object.entries(images.value)) {
    if (!keys?.includes(key)) {
      URL.revokeObjectURL(url)
      delete images.value[key]
    }
  }
  for (const key of keys ?? []) {
    if (images.value[key]) continue
    try {
      const url = await photoUrl(key)
      if (disposed || !props.modelValue?.includes(key) || images.value[key]) URL.revokeObjectURL(url)
      else images.value[key] = url
    } catch {
      error.value = '部分凭证无法读取，请检查访问权限'
    }
  }
}, { immediate: true })
onUnmounted(() => {
  disposed = true
  Object.values(images.value).forEach(URL.revokeObjectURL)
  emit('busy', false)
})
async function select(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  const next = [...(props.modelValue ?? [])]
  if (next.length + files.length > 10 || files.some(f => f.size > 1024 * 1024 || !['image/jpeg', 'image/png'].includes(f.type))) {
    error.value = '最多 10 张 JPG 或 PNG 图片，每张不超过 1 MB'
    return
  }
  error.value = ''
  busy.value = true
  emit('busy', true)
  try {
    for (const file of files) {
      next.push(await uploadPhoto(file))
      if (disposed) return
      emit('update:modelValue', [...next])
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '上传失败'
  } finally {
    busy.value = false
    emit('busy', false)
  }
}
</script>

<template>
  <div class="evidence">
    <template v-if="!readonly && inlinePreview">
      <div class="upload">
        <label v-if="(modelValue?.length ?? 0) < 10" class="btn btn-soft">
          {{ busy ? '上传中…' : modelValue?.length ? '继续添加' : '＋ 上传凭证' }}
          <input type="file" multiple accept="image/jpeg,image/png" aria-label="上传凭证照片"
            :required="required && !modelValue?.length" :disabled="busy" @change="select">
        </label>
        <strong v-if="modelValue?.length" role="status">已上传 {{ modelValue.length }} 张</strong>
      </div>
      <small>最多 10 张 JPG / PNG，每张不超过 1 MB</small>
      <small v-if="error" class="failure">{{ error }}</small>
    </template>
    <template v-else-if="!readonly">
      <input type="file" multiple accept="image/jpeg,image/png" aria-label="上传凭证照片" :required="required && !modelValue?.length"
        :disabled="busy || (modelValue?.length ?? 0) >= 10" @change="select">
      <small>{{ busy ? '上传中…' : (required ? '必填，1 至 10 张' : '选填，最多 10 张') + ' JPG / PNG，每张不超过 1 MB' }}</small>
    </template>
    <span v-for="(key, index) of modelValue" :key="key">
      <button v-if="inlinePreview && images[key]" type="button" class="thumbnail"
        :aria-label="'查看凭证 ' + (index + 1)" @click="preview = key">
        <img :src="images[key]" :alt="'凭证照片 ' + (index + 1)" />
      </button>
      <a v-else-if="images[key]" :href="images[key]" target="_blank" rel="noopener noreferrer">
        <img :src="images[key]" :alt="'凭证照片 ' + (index + 1)">
      </a>
      <button v-if="!readonly" type="button" class="op-btn" :disabled="busy"
        @click="emit('update:modelValue', modelValue!.filter(k => k !== key))">移除</button>
    </span>
    <EditorDialog v-if="preview && images[preview]" size="lg" title="凭证预览" @close="preview = ''">
      <img class="original" :src="images[preview]" alt="凭证原图" />
      <template #footer>
        <button type="button" class="btn" @click="preview = ''">关闭</button>
      </template>
    </EditorDialog>
  </div>
</template>

<style scoped>
.evidence, .evidence span { display:flex; align-items:center; gap:8px; flex-wrap:wrap }
.upload { width: 100%; display: flex; align-items: center; gap: 10px; }
.upload label { position: relative; overflow: hidden; }
.upload label:focus-within { outline: 2px solid var(--brand); }
.upload input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.upload strong { color: var(--success); }
.upload ~ small { width: 100%; }
.failure { color: var(--danger); }
.thumbnail { display: flex; padding: 0; border: 0; border-radius: 6px; cursor: zoom-in; }
.original { display: block; max-width: 100%; max-height: 68dvh; margin: auto; }
.evidence > span img { width:62px; height:54px; object-fit:cover; border-radius:6px; vertical-align:middle }
.evidence input { max-width:100% }
</style>
