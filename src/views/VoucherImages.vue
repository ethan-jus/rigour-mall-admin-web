<script setup lang="ts">
import { ref } from 'vue'
import { toast, useToastError } from '../toast'
import { useTask } from '../task'
import { uploadVoucher, voucherPreviewUrl, type Ledger, type VoucherImage } from '../api/ledgers'
import { imageTypes } from '../api/media'
import { checkInvoiceFile } from './invoiceFile'
import { safeFileUrl } from '../api/orderDisplay'
import EditorDialog from '../components/EditorDialog.vue'

const props = defineProps<{ kind: Ledger; no: string; images?: VoucherImage[]; disabled?: boolean }>()
const emit = defineEmits<{ blocked: [value: boolean]; uploading: [value: boolean] }>()
const keys = defineModel<string[]>({ default: () => [] })
const uploaded = ref<VoucherImage[]>([])
const preview = ref('')
const busy = ref(false)
const error = useToastError()
const viewer = useTask()
const label = props.kind === 'receivables' ? '收款凭证' : '付款凭证'

function open(image: VoucherImage) {
  void viewer.run(async () => {
    // 本次选中的新附件还未绑定账款，只有上传时签发的链接。
    const url = props.images ? await voucherPreviewUrl(props.kind, props.no, image.file_key) : safeFileUrl(image.url)
    if (!url) throw new Error('未找到可预览的凭证，请重新上传')
    preview.value = url
  })
}

function previewFailed() {
  preview.value = ''
  toast(props.images ? '凭证加载失败，请重新预览' : '凭证加载失败，请重新上传', 'error')
}

async function select(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (!files.length || busy.value || props.disabled || props.images) return
  busy.value = true
  emit('uploading', true)
  emit('blocked', true)
  error.value = ''
  try {
    if (uploaded.value.length + files.length > 10) throw new Error('每笔最多上传 10 张凭证')
    // 先验证本次选择的全部图片，避免末张损坏时前几张已提交。
    for (const file of files) await checkInvoiceFile(file, true, '凭证')
    for (const file of files) {
      uploaded.value.push(await uploadVoucher(props.kind, props.no, file))
      keys.value = uploaded.value.map(image => image.file_key)
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '上传失败，请重新选择凭证'
  } finally {
    busy.value = false
    emit('uploading', false)
    emit('blocked', !!error.value)
  }
}

function remove(index: number) {
  uploaded.value.splice(index, 1)
  keys.value = uploaded.value.map(image => image.file_key)
}
</script>

<template>
  <div class="vouchers">
    <label v-if="!images" class="upload">
      <input type="file" :aria-label="'上传' + label + '图片，最多 10 张'" :disabled="busy || disabled || uploaded.length === 10" multiple :accept="imageTypes.join(',')" @change="select" />
      <b>{{ busy ? '正在上传…' : uploaded.length === 10 ? '已达到 10 张上限' : '＋ 上传' + label }}</b>
      <small role="status">已上传 {{ uploaded.length }} / 10 张 · JPG、PNG、WebP · 每张不超过 8 MB</small>
      <small>可追加、移除和预览。请在上传后 30 分钟内提交。</small>
    </label>
    <button v-if="error" type="button" class="link-btn" @click="error = ''; emit('blocked', false)">忽略未上传的文件</button>
    <div class="photos">
      <div v-for="(img, index) in images ?? uploaded" :key="img.file_key">
        <button v-if="images || safeFileUrl(img.url)" type="button" class="photo" :aria-label="'预览' + label + ' ' + (index + 1)" :disabled="viewer.busy.value" @click="open(img)">
          <img v-if="safeFileUrl(img.url)" :src="img.url" :alt="label + ' ' + (index + 1)" loading="lazy" referrerpolicy="no-referrer" />
          <span>{{ label }} {{ index + 1 }} · 点击预览</span>
        </button>
        <span v-else>暂无预览</span>
        <button v-if="!images" type="button" class="link-btn" :aria-label="'移除' + label + ' ' + (index + 1)" :disabled="busy || disabled" @click="remove(index)">移除</button>
      </div>
    </div>
    <EditorDialog v-if="preview" :title="label + '预览 · ' + no" size="lg" @close="preview = ''">
      <img class="preview" :src="preview" :alt="label + '原图'" referrerpolicy="no-referrer" @error="previewFailed" />
      <template #footer><button class="btn" type="button" @click="preview = ''">关闭预览</button></template>
    </EditorDialog>
  </div>
</template>

<style scoped>
.upload { display: grid; gap: 6px; position: relative; padding: 18px; text-align: center; color: var(--brand-ink); background: var(--surface-2); border: 1px dashed var(--line-strong); border-radius: 12px; }
.upload:focus-within { outline: 2px solid var(--brand); }
.upload small { color: var(--text-3); }
.upload input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.photos { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.photos:not(:empty) { margin-top: 14px; }
.photos div { display: grid; min-width: 0; gap: 5px; }
.photo { padding: 8px; min-width: 0; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); color: var(--text-2); cursor: zoom-in; }
.photo img { display: block; width: 100%; height: 120px; object-fit: contain; background: white; border-radius: 6px; }
.photo span { display: block; margin-top: 7px; font-size: 12px; }
.photo:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
@media (max-width: 760px) { .photos { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.preview { display: block; margin: auto; max-width: 100%; max-height: 58dvh; }
</style>
