<script setup lang="ts">
import { hasGlobalPermission } from '../router'
import { shallowRef, ref } from 'vue'
import { importSuppliers } from '../api/suppliers'
import EditorDialog from '../components/EditorDialog.vue'
import { useTask } from '../task'
import { toast } from '../toast'

const emit = defineEmits<{ close: []; imported: [] }>()
const canEdit = hasGlobalPermission('suppliers.edit')
const mode = ref<'CREATE' | 'UPSERT'>('CREATE')
const duplicate = ref<'SKIP' | 'OVERWRITE'>('SKIP')
const file = shallowRef<File>()
const { busy, run, error } = useTask()

function select(files: FileList | null) {
  if (busy.value) return
  file.value = files?.length === 1 ? files[0] : undefined
  error.value = file.value ? '' : '请一次选择一个文件'
}

function submit() {
  void run(async () => {
    if (!file.value) throw new Error('请先选择导入文件')
    const { created, updated, skipped } = await importSuppliers(file.value, mode.value, duplicate.value)
    toast('批量导入完成，新增 ' + created + ' 家，更新 ' + updated + ' 家，跳过 ' + skipped + ' 行')
    emit('imported')
  })
}
</script>

<template>
  <EditorDialog size="sm" title="批量导入 · 供应商列表" eyebrow="BATCH IMPORT" @close="!busy && emit('close')">
    <div class="inline-note"><span class="note-ico">⇧</span>请先下载模板并按字段填写，支持 .xlsx / .xls / .csv，单次最多导入 500 行。</div>
    <label class="upload-box" @dragover.prevent @drop.prevent="select($event.dataTransfer?.files ?? null)">
      <input type="file" accept=".xlsx,.xls,.csv" :disabled="busy" @change="select(($event.target as HTMLInputElement).files)" />
      <span class="plus">＋</span><span>{{ file?.name || '点击选择或拖拽文件到此处' }}</span><small>.xlsx / .xls / .csv</small>
    </label>
    <div class="form-grid">
      <div class="form-item"><label for="supplier-mode">导入方式</label>
        <select id="supplier-mode" v-model="mode" :disabled="busy" @change="duplicate = mode === 'CREATE' ? 'SKIP' : 'OVERWRITE'">
          <option value="CREATE">仅新增</option><option value="UPSERT" :disabled="!canEdit">新增并更新已有数据</option>
        </select>
      </div>
      <div class="form-item"><label for="supplier-dup">重复数据处理</label>
        <select id="supplier-dup" v-model="duplicate" :disabled="busy" @change="mode = duplicate === 'SKIP' ? 'CREATE' : 'UPSERT'">
          <option value="SKIP">跳过</option><option value="OVERWRITE" :disabled="!canEdit">覆盖</option>
        </select>
      </div>
    </div>
    <template #footer>
      <button class="btn" :disabled="busy" @click="emit('close')">取消</button>
      <button class="btn btn-primary" :disabled="busy" @click="submit">开始导入</button>
    </template>
  </EditorDialog>
</template>

<style scoped>
.inline-note { margin-bottom: 14px; }
.note-ico { margin-right: 8px; }
.upload-box { position: relative; overflow-wrap: anywhere; margin-bottom: 14px; }
.upload-box input { position: absolute; inset: 0; height: 100%; width: 100%; opacity: 0; cursor: pointer; }
.upload-box { height: 86px; border: 1px dashed var(--line-strong); border-radius: 10px; background: var(--surface-2); display: grid; place-items: center; color: var(--text-3); font-size: 11.5px; text-align: center; gap: 4px; cursor: pointer; }
.upload-box:hover { border-color: var(--brand); color: var(--brand); }
.upload-box .plus { font-size: 20px; line-height: 1; }
</style>
