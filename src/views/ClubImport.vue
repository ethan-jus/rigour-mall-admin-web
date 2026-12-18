<script setup lang="ts">
import { shallowRef } from 'vue'
import { importClubs } from '../api/clubs'
import EditorDialog from '../components/EditorDialog.vue'
import { useTask } from '../task'
import { toast } from '../toast'

const emit = defineEmits<{ close: []; imported: [] }>()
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
    const created = await importClubs(file.value)
    toast(created ? '批量导入完成，新增 ' + created + ' 家俱乐部' : '重复数据已全部跳过')
    emit('imported')
  })
}
</script>

<template>
  <EditorDialog size="sm" title="批量导入 · 俱乐部列表" eyebrow="BATCH IMPORT" @close="!busy && emit('close')">
    <div class="inline-note"><span class="note-ico">⇧</span>请先下载模板并按字段填写，支持 .xlsx / .xls / .csv，单次最多导入 500 行。</div>
    <label class="upload-box" @dragover.prevent @drop.prevent="select($event.dataTransfer?.files ?? null)">
      <input type="file" accept=".xlsx,.xls,.csv" :disabled="busy" @change="select(($event.target as HTMLInputElement).files)" />
      <span class="plus">＋</span><span>{{ file?.name || '点击选择或拖拽文件到此处' }}</span><small>.xlsx / .xls / .csv</small>
    </label>
    <div class="form-grid">
      <div class="form-item"><label for="club-mode">导入方式</label>
        <select id="club-mode" disabled><option>仅新增</option></select>
      </div>
      <div class="form-item"><label for="club-dup">重复数据处理</label>
        <select id="club-dup" disabled><option>跳过</option></select>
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
