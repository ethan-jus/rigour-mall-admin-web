<script setup lang="ts">
import { ref, watch } from 'vue'
import { isCosImageKey, resolvePublicImageUrl, uploadPublicImage } from '../api/media'

const props = defineProps<{
  modelValue: string
  disabled?: boolean
  hint?: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const previewUrl = ref('')
const uploading = ref(false)
const uploadError = ref('')
const fileInput = ref<HTMLInputElement | null>(null)

watch(
  () => props.modelValue,
  async (val) => {
    previewUrl.value = ''
    if (!val || !isCosImageKey(val)) return
    try {
      previewUrl.value = await resolvePublicImageUrl(val)
    } catch {
      previewUrl.value = ''
    }
  },
  { immediate: true },
)

async function onSelect(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  uploadError.value = ''
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    uploadError.value = '仅支持 JPG、PNG、WebP 格式图片'
    return
  }
  if (file.size > 8 * 1024 * 1024) {
    uploadError.value = '图片不能超过 8 MiB'
    return
  }
  uploading.value = true
  try {
    const uploaded = await uploadPublicImage(file)
    previewUrl.value = uploaded.url
    emit('update:modelValue', uploaded.fileKey)
  } catch (err) {
    uploadError.value = err instanceof Error ? err.message : '图片上传失败，请重试'
  } finally {
    uploading.value = false
  }
}

function clear() {
  previewUrl.value = ''
  uploadError.value = ''
  emit('update:modelValue', '')
}
</script>

<template>
  <div class="master-upload">
    <div v-if="previewUrl" class="upload-preview">
      <img :src="previewUrl" alt="已上传图片预览" class="thumb thumb-lg" />
      <div class="upload-actions">
        <button type="button" class="btn btn-sm" :disabled="disabled || uploading" @click="fileInput?.click()">
          {{ uploading ? '上传中…' : '更换图片' }}
        </button>
        <button type="button" class="btn btn-sm btn-danger" :disabled="disabled || uploading" @click="clear">
          移除
        </button>
      </div>
    </div>
    <div v-else class="upload-empty">
      <button type="button" class="btn btn-soft btn-sm" :disabled="disabled || uploading" @click="fileInput?.click()">
        {{ uploading ? '正在上传…' : '⇧ 上传图片' }}
      </button>
      <span class="upload-hint">{{ hint || '支持 JPG / PNG / WebP，最大 8 MiB' }}</span>
    </div>
    <input
      ref="fileInput"
      type="file"
      accept="image/jpeg,image/png,image/webp"
      hidden
      @change="onSelect"
    />
    <p v-if="uploadError" class="upload-err" role="alert">{{ uploadError }}</p>
  </div>
</template>

<style scoped>
.master-upload { display: grid; gap: 6px; }
.upload-preview { display: flex; align-items: center; gap: 12px; }
.upload-actions { display: flex; gap: 8px; }
.upload-empty { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; min-height: 35px; }
.upload-hint { font-size: 11px; color: var(--text-3); }
.upload-err { margin: 0; font-size: 11.5px; color: var(--danger); }
</style>
