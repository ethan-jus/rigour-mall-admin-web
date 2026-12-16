<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { listingImportOptions, type ListingLabels } from '../api/listingDisplay'
import { newRequestKey, saveDownload } from '../api/http'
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

const props = defineProps<{ canEdit: boolean; labels: ListingLabels }>()
const options = computed(() => listingImportOptions(props.labels, props.canEdit))
const emit = defineEmits<{ close: []; imported: [] }>()

const maxFileBytes = 8 * 1024 * 1024
const formId = useId()
const picker = ref<HTMLInputElement>()
const file = ref<File | null>(null)
const dragging = ref(false)
const importMode = ref<ListingImportMode>('CREATE_ONLY')
const duplicateStrategy = ref<ListingDuplicateStrategy>('SKIP')
const result = ref<ListingImportResult | null>(null)
const { busy, error, run } = useTask()
let attempt: { draft: ListingImportDraft; key: string } | undefined

function resetResult() {
  attempt = undefined
  result.value = null
  error.value = ''
}

function selectFile(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  selectImportFile(files)
}

function dropFile(event: DragEvent) {
  dragging.value = false
  if (!busy.value) selectImportFile(Array.from(event.dataTransfer?.files ?? []))
}

function selectImportFile(files: File[]) {
  if (!files.length) return
  resetResult()
  file.value = null
  if (files.length !== 1) {
    error.value = '每次只能导入一个文件。'
    return
  }
  const workbook = files[0]
  if (!workbook) return
  if (!/\.(xlsx?|csv)$/i.test(workbook.name) || workbook.size < 1 || workbook.size > maxFileBytes) {
    error.value = '请选择不超过 8 MiB 且有内容的 .xlsx、.xls 或 .csv 文件。'
    return
  }
  file.value = workbook
}

function submit() {
  const workbook = file.value
  if (!can('onSale.import') || !can('onSale.create') || result.value || busy.value) return
  if (!workbook) {
    error.value ||= '请先选择或拖拽要导入的文件。'
    return
  }
  if (!options.value.modes.some(([code]) => code === importMode.value)
    || !options.value.strategies.some(([code]) => code === duplicateStrategy.value)) {
    error.value = '请选择有效的导入方式和重复数据处理方式。'
    return
  }
  void run(async () => {
    const draft = {
      file: workbook,
      importMode: importMode.value,
      duplicateStrategy: duplicateStrategy.value,
    }
    const previous = attempt?.draft
    if (!attempt || previous?.file !== draft.file || previous.importMode !== draft.importMode
      || previous.duplicateStrategy !== draft.duplicateStrategy) {
      attempt = { draft, key: newRequestKey() }
    }
    result.value = await importListings(draft, attempt.key)
    emit('imported')
  })
}

function downloadTemplate() {
  if (can('onSale.import') && can('onSale.create')) void run(downloadListingTemplate)
}

function downloadErrors() {
  if (!result.value?.errors.length) return
  const rows = result.value.errors.map(({ rowNumber, message }) => {
    const safeMessage = /^[\s=+\-@]/.test(message) ? "'" + message : message
    return `${rowNumber},"${safeMessage.replaceAll('"', '""')}"`
  })
  saveDownload(new Blob(['\ufeff文件行号,失败原因\r\n', rows.join('\r\n')], { type: 'text/csv;charset=utf-8' }), '在售商品导入失败明细.csv')
}

function close() {
  if (!busy.value) emit('close')
}
</script>

<template>
  <EditorDialog class="listing-import" title="批量导入 · 在售商品" eyebrow="BATCH IMPORT" size="sm" @close="close">
    <form :id="formId" class="import-form" @submit.prevent="submit">
      <p class="import-note">
        <span class="note-ico" aria-hidden="true">⇧</span>
        <span>请先<button type="button" :disabled="busy" @click="downloadTemplate">下载模板</button>并按字段填写，支持 .xlsx / .xls / .csv，单次最多导入 500 行。</span>
      </p>
      <input ref="picker" type="file" hidden accept=".xlsx,.xls,.csv" :disabled="busy" aria-label="选择在售商品导入文件" @change="selectFile" />
      <button
        type="button" class="import-workbook" :class="{ 'is-dragging': dragging }" :disabled="busy"
        @click="picker?.click()" @dragover.prevent="dragging = !busy" @dragleave="dragging = false" @drop.prevent="dropFile"
      >
        <span class="import-plus" aria-hidden="true">＋</span>
        <span>{{ file?.name ?? '点击选择或拖拽文件到此处' }}</span>
        <small>.xlsx / .xls / .csv</small>
      </button>
      <div class="form-grid">
        <label class="field">
          <span>导入方式</span>
          <select v-model="importMode" required :disabled="busy" @change="resetResult">
            <option v-for="[code, label] in options.modes" :key="code" :value="code">{{ label }}</option>
          </select>
        </label>
        <label class="field">
          <span>重复数据处理</span>
          <select v-model="duplicateStrategy" required :disabled="busy" @change="resetResult">
            <option v-for="[code, label] in options.strategies" :key="code" :value="code">{{ label }}</option>
          </select>
        </label>
      </div>
      <p v-if="importMode === 'CREATE_OR_UPDATE' && duplicateStrategy === 'OVERWRITE'" class="import-version-note">
        按商品名称匹配，多规格请填 SKU 编码。重复 SKU 取最后一条有效记录。新增商品待发布。
        十列模板仅更新单位方式（{{ labels.unit.SINGLE }}或{{ labels.unit.CASE }}）和状态，留空保留原值，图文、箱规和价格不变。
        {{ can('onSale.status') ? '发布前请补齐图片和描述。' : '当前账号无权变更商品状态。' }}
        原 SKU 模板覆盖须填写当前版本。
      </p>
      <p v-else-if="duplicateStrategy === 'OVERWRITE'" class="import-version-note">
        {{ labels.importMode.CREATE_ONLY }}时跳过已有商品，同一文件中重复的 SKU 取最后一条有效记录。
      </p>
      <p v-else-if="importMode === 'CREATE_OR_UPDATE'" class="import-version-note">
        已有商品将跳过。<template v-if="labels.duplicate.OVERWRITE">如需更新，请将重复数据处理改为「{{ labels.duplicate.OVERWRITE }}」。</template>
      </p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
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
            <thead><tr><th scope="col">文件行号</th><th scope="col">失败原因</th></tr></thead>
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
        <button type="submit" :form="formId" class="btn btn-primary" :disabled="busy || !!result">
          {{ busy ? '处理中…' : '开始导入' }}
        </button>
      </div>
    </template>
  </EditorDialog>
</template>

<style scoped>
.listing-import:focus { outline: none; }
.listing-import :deep(.reference-dialog-heading) { padding-top: 18px; font-size: 16px; }
.import-form { display: grid; gap: 14px; }
.import-note {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  margin: 0 0 2px;
  padding: 11px 13px;
  border: 1px solid var(--line-strong);
  border-radius: 10px;
  background: var(--brand-soft);
  color: var(--text-2);
  font-size: 11.5px;
  line-height: 1.7;
}
.note-ico {
  display: grid;
  place-items: center;
  flex: 0 0 18px;
  height: 18px;
  border-radius: 6px;
  background: var(--brand-grad);
  color: #fff;
  font-size: 10px;
  font-weight: 800;
}
.import-note button { padding: 0; border: 0; color: inherit; background: none; }
.import-note button:hover, .import-note button:focus-visible { text-decoration: underline; color: var(--brand-ink); }
.import-workbook {
  display: grid;
  place-items: center;
  gap: 4px;
  min-height: 86px;
  padding: 0;
  border: 1px dashed var(--line-strong);
  border-radius: 10px;
  background: var(--surface-2);
  color: var(--text-3);
  font-size: 11.5px;
  overflow-wrap: anywhere;
}
.import-workbook.is-dragging, .import-workbook:hover { color: var(--brand); border-color: var(--brand); }
.import-workbook span, .import-workbook small { pointer-events: none; }
.import-plus { font-size: 20px; line-height: 1; }
.import-workbook small { font-size: 10px; }
.import-version-note { margin: 0; color: var(--text-2); font-size: 11px; }
.import-form .field { min-width: 0; }
.import-form .field > span { font-size: 11.5px; }
.import-form .field select { height: 35px; padding-inline: 11px; }
.import-form .error { margin: 0; }
@media (max-width: 400px) {
  .import-form .form-grid { grid-template-columns: 1fr; }
}
.import-actions { display: flex; justify-content: flex-end; gap: 9px; width: 100%; }
.import-result { margin-top: 16px; border-top: 1px solid var(--line); }
.import-results-table { max-height: 236px; margin-block: 8px; overflow: auto; }
.import-results-table .data-table { min-width: 0; }
.import-results-table td:last-child { white-space: normal; overflow-wrap: anywhere; }
</style>
