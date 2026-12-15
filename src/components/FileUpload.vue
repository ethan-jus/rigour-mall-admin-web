<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { attachmentTypes, imageTypes, resolvePublicImageUrl, uploadPublicImage, uploadSupplierCert } from '../api/media'

const props = defineProps<{
  modelValue: string
  disabled?: boolean
  purpose: 'image' | 'supplier-cert'
}>()
const emit = defineEmits<{
  'update:modelValue': [value: string]
  uploading: [active: boolean]
  preview: [key: string]
}>()

const input = ref<HTMLInputElement>()
const preview = ref('')
const error = ref('')
const busy = ref(false)
let disposed = false
onBeforeUnmount(() => { disposed = true })

watch(() => props.modelValue, async (key, _, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  preview.value = ''
  error.value = ''
  if (!key || props.purpose !== 'image') return
  const url = await resolvePublicImageUrl(key).catch(() => '')
  if (current) preview.value = url
}, { immediate: true })

async function selectFile(event: Event) {
  const field = event.target as HTMLInputElement
  const file = field.files?.[0]
  field.value = ''
  if (!file || busy.value || props.disabled) return
  busy.value = true
  error.value = ''
  emit('uploading', true)
  try {
    const upload = props.purpose === 'image' ? uploadPublicImage : uploadSupplierCert
    const result = await upload(file)
    if (!disposed) emit('update:modelValue', result.fileKey)
  } catch (e) {
    error.value = e instanceof Error ? e.message : '上传失败，请重试'
  } finally {
    busy.value = false
    if (!disposed) emit('uploading', false)
  }
}
</script>

<template>
  <div class="file-upload" :aria-busy="busy">
    <input ref="input" type="file" hidden :disabled="disabled || busy"
      :accept="(purpose === 'image' ? imageTypes : attachmentTypes).join(',')" @change="selectFile" />
    <div v-if="purpose === 'supplier-cert'" class="file-actions">
      <button type="button" class="link-btn" :disabled="disabled || busy" @click="input?.click()">
        {{ busy ? '上传中…' : modelValue ? '重新上传' : '上传' }}
      </button>
      <button v-if="modelValue" type="button" class="link-btn" :disabled="disabled || busy"
        @click="emit('preview', modelValue)">查看</button>
      <button v-if="modelValue" type="button" class="op-btn danger" :disabled="disabled || busy"
        @click="emit('update:modelValue', '')">移除附件</button>
    </div>
    <button v-else-if="!modelValue" class="upload-box" type="button" :disabled="disabled || busy" @click="input?.click()">
      <span class="plus" aria-hidden="true">＋</span><span>{{ busy ? '上传中…' : '点击上传' }}</span>
    </button>
    <div v-else class="file-actions">
      <a v-if="preview" :href="preview" target="_blank" rel="noopener noreferrer">
        <img :src="preview" alt="查看原图" class="thumb thumb-lg" @error="preview = ''" />
      </a>
      <span v-else class="muted">暂无预览</span>
      <button type="button" class="btn btn-sm" :disabled="disabled || busy" @click="input?.click()">
        {{ busy ? '上传中…' : '更换图片' }}
      </button>
      <button type="button" class="btn btn-sm btn-danger" :disabled="disabled || busy" @click="emit('update:modelValue', '')">移除</button>
    </div>
    <p v-if="error" class="upload-error" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.file-upload { min-width: 0; }
.file-upload input[hidden] { display: none; }
.upload-box { width: 100%; height: 86px; border: 1px dashed var(--line-strong); border-radius: 10px; background: var(--surface-2); display: grid; place-items: center; color: var(--text-3); font-size: 11.5px; gap: 4px; cursor: pointer; }
.upload-box:hover, .upload-box:focus-visible { border-color: var(--brand); color: var(--brand); }
.upload-box .plus { font-size: 20px; line-height: 1; }
.file-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.file-actions img { display: block; }
.upload-error { color: var(--danger); margin: 5px 0 0; font-size: 12px; white-space: normal; }
</style>
