<script setup lang="ts">
import { ref, useId } from 'vue'
import { saveDownload } from '../api/http'
import {
  downloadListingTemplate,
  importListings,
  type ListingDuplicateStrategy,
  type ListingImportDraft,
  type ListingImportMode,
  type ListingImportResult,
} from '../api/listings'
import EditorDialog from '../components/EditorDialog.vue'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'

const props = defineProps<{ canEdit: boolean }>()
const emit = defineEmits<{ close: []; imported: [] }>()

const maxFileBytes = 8 * 1024 * 1024
const formId = useId()
const uploadId = useId()
const file = ref<File | null>(null)
const dragging = ref(false)
const importMode = ref<ListingImportMode>('CREATE_ONLY')
const duplicateStrategy = ref<ListingDuplicateStrategy>('SKIP')
const result = ref<ListingImportResult | null>(null)
const { busy, error, notice, run } = useTask()
let attempt: { draft: ListingImportDraft; key: string } | undefined

function resetResult() {
  attempt = undefined
  result.value = null
  error.value = ''
  notice.value = ''
}

function selectFile(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  useWorkbook(files)
}

function dropFile(event: DragEvent) {
  dragging.value = false
  if (!busy.value) useWorkbook(Array.from(event.dataTransfer?.files ?? []))
}

function useWorkbook(files: File[]) {
  if (!files.length) return
  resetResult()
  file.value = null
  if (files.length !== 1) {
    error.value = '每次只能导入一份 Excel 工作簿。'
    return
  }
  const workbook = files[0]
  if (!workbook) return
  if (!/\.xlsx?$/i.test(workbook.name) || workbook.size < 1 || workbook.size > maxFileBytes) {
    error.value = '请选择不超过 8 MiB 且有内容的 .xls 或 .xlsx 文件。'
    return
  }
  file.value = workbook
}

function changeMode() {
  resetResult()
  if (importMode.value === 'CREATE_ONLY') duplicateStrategy.value = 'SKIP'
}

function submit() {
  const workbook = file.value
  if (!can('onSale.import') || !can('onSale.create') || !workbook || result.value || busy.value) return
  void run(async () => {
    const draft = {
      file: workbook,
      importMode: importMode.value,
      duplicateStrategy: duplicateStrategy.value,
    }
    const previous = attempt?.draft
    if (!attempt || previous?.file !== draft.file || previous.importMode !== draft.importMode
      || previous.duplicateStrategy !== draft.duplicateStrategy) {
      attempt = { draft, key: crypto.randomUUID() }
    }
    result.value = await importListings(draft, attempt.key)
    emit('imported')
  })
}

function downloadTemplate() {
  if (can('onSale.import') && can('onSale.create')) void run(downloadListingTemplate, '模板已下载。')
}

function downloadErrors() {
  if (!result.value?.errors.length) return
  const rows = result.value.errors.map(({ rowNumber, message }) => {
    const safeMessage = /^[\s=+\-@]/.test(message) ? "'" + message : message
    return `${rowNumber},"${safeMessage.replaceAll('"', '""')}"`
  })
  saveDownload(new Blob(['\ufeffExcel 行号,失败原因\r\n', rows.join('\r\n')], { type: 'text/csv;charset=utf-8' }), '在售商品导入失败明细.csv')
}

function close() {
  if (!busy.value) emit('close')
}
</script>

<template>
  <EditorDialog title="批量导入 · 在售商品" eyebrow="BATCH IMPORT" size="sm" @close="close">
    <form :id="formId" class="import-form" @submit.prevent="submit">
      <p class="import-note">
        <span aria-hidden="true">⇧</span>
        <span>
          请先<button type="button" class="link-btn" :disabled="busy" @click="downloadTemplate">下载模板</button>。
          「商品名称」列填准确名称。同名或有多种规格时请填 SKU 编码。新模板导入为待发布，状态可留空。
          支持 .xls、.xlsx，单次最多 500 行、8 MiB。
        </span>
      </p>
      <label
        class="import-workbook" :class="{ 'is-dragging': dragging, 'is-disabled': busy }" :for="uploadId"
        @dragover.prevent="dragging = !busy" @dragleave="dragging = false" @drop.prevent="dropFile"
      >
        <input :id="uploadId" type="file" accept=".xls,.xlsx" :disabled="busy" aria-label="选择在售商品导入文件" @change="selectFile" />
        <span class="import-plus" aria-hidden="true">＋</span>
        <span>{{ file?.name ?? '点击选择或拖拽文件到此处' }}</span>
        <small>.xls、.xlsx</small>
      </label>
      <div class="form-grid">
        <label class="field">
          <span>导入方式</span>
          <select v-model="importMode" :disabled="busy" @change="changeMode">
            <option value="CREATE_ONLY">仅新增</option>
            <option v-if="props.canEdit" value="CREATE_OR_UPDATE">新增并更新已有数据</option>
          </select>
        </label>
        <label class="field">
          <span>重复数据处理</span>
          <select v-model="duplicateStrategy" :disabled="busy || importMode === 'CREATE_ONLY'" @change="resetResult">
            <option value="SKIP">跳过</option>
            <option v-if="props.canEdit" value="OVERWRITE">覆盖</option>
          </select>
        </label>
      </div>
      <p v-if="duplicateStrategy === 'OVERWRITE'" class="import-version-note">覆盖已有货架请使用原模板，填写 SKU 编码和当前版本。</p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    </form>

    <section v-if="result" class="import-result" aria-labelledby="listing-import-result">
      <h3 id="listing-import-result">导入结果</h3>
      <p role="status">
        新增 {{ result.createdCount }} 行 · 更新 {{ result.updatedCount }} 行 · 跳过 {{ result.skippedCount }} 行 ·
        失败 {{ result.failedCount }} 行
      </p>
      <template v-if="result.errors.length">
        <div class="import-results-table">
          <table class="data-table">
            <thead><tr><th scope="col">Excel 行号</th><th scope="col">失败原因</th></tr></thead>
            <tbody>
              <tr v-for="failure in result.errors" :key="failure.rowNumber">
                <td>{{ failure.rowNumber }}</td><td>{{ failure.message }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <button type="button" class="btn btn-sm" @click="downloadErrors">下载失败明细</button>
      </template>
    </section>
    <template #footer>
      <div class="import-actions">
        <button type="button" class="btn" :disabled="busy" @click="close">{{ result ? '关闭' : '取消' }}</button>
        <button type="submit" :form="formId" class="btn btn-primary" :disabled="busy || !file || !!result">
          {{ busy ? '处理中…' : '开始导入' }}
        </button>
      </div>
    </template>
  </EditorDialog>
</template>

<style scoped>
.import-form { display: grid; gap: 14px; }
.import-note { display: flex; align-items: flex-start; gap: 8px; margin: 0; padding: 10px 12px; border-radius: 8px; background: var(--brand-soft); color: var(--brand-ink); line-height: 1.6; }
.import-note .link-btn { font: inherit; font-weight: 700; text-decoration: underline; }
.import-workbook { position: relative; display: grid; place-items: center; gap: 4px; min-height: 86px; padding: 6px 12px; border: 1px dashed var(--line-strong); border-radius: 10px; background: var(--surface-2); color: var(--text-3); font-size: 11.5px; text-align: center; overflow-wrap: anywhere; cursor: pointer; }
.import-workbook input { position: absolute; inset: 0; width: 100%; opacity: 0; cursor: pointer; }
.import-workbook.is-dragging, .import-workbook:focus-within { outline: 2px solid var(--brand); outline-offset: 2px; }
.import-workbook.is-disabled, .import-workbook input:disabled { cursor: not-allowed; }
.import-plus { color: var(--brand); font-size: 20px; line-height: 1; }
.import-workbook small, .import-version-note { color: var(--text-3); font-size: 11px; }
.import-version-note { margin: 0; }
.import-form .field { min-width: 0; }
.import-actions { display: flex; justify-content: flex-end; gap: 9px; width: 100%; }
.import-result { margin-top: 16px; border-top: 1px solid var(--line); }
.import-results-table { max-height: 236px; margin-block: 8px; overflow: auto; }
.import-results-table .data-table { min-width: 0; }
.import-results-table td:last-child { white-space: normal; overflow-wrap: anywhere; }
</style>
