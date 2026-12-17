<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useToastError } from '../toast'
import { statusText, type OrderLabels } from '../api/orderDisplay'
import { formatCatalogTime } from '../api/catalogTime'
import { confirmContractTemplate, getContractTemplates, publishContractTemplate, type ContractTemplate, type TermOption } from '../api/orderSettings'
import EditorDialog from '../components/EditorDialog.vue'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'

const props = defineProps<{ labels: OrderLabels; terms?: TermOption[] }>()
const emit = defineEmits<{ changed: [] }>()
const { busy, error, run } = useTask()
const templates = ref<ContractTemplate[]>()
const selected = ref('')
const preview = ref(false)
const textarea = ref<HTMLTextAreaElement>()
const uploadError = useToastError()
interface Draft {
  /** 自编辑开始后保持原版本，防止列表刷新覆盖并发保护。 */
  version: number
  text: string
  file?: File | null
  localUrl?: string
}
const drafts = ref(new Map<string, Draft>())
const current = computed(() => templates.value?.find(item => item.templateCode === selected.value))
const term = computed(() => props.terms?.find(item => item.templateCode === selected.value))
const edition = computed(() => current.value?.candidate ?? current.value?.active)
const draft = computed(() => drafts.value.get(selected.value))
const stale = computed(() => !!draft.value && draft.value.version !== current.value?.version)
const content = computed({
  get: () => draft.value?.text ?? edition.value?.content ?? '',
  set: text => updateDraft({ text }),
})
const sealUrl = computed(() => draft.value?.file === undefined ? edition.value?.sealUrl : draft.value.localUrl)
const hasSeal = computed(() => draft.value?.file === undefined ? !!edition.value?.sealFileKey : !!draft.value.file)
const editable = computed(() => can('orders.contractTemplates') && current.value && !current.value.readOnly && !stale.value)
const dirty = computed(() => drafts.value.size > 0)
const canConfirm = computed(() => !!editable.value && !!draft.value && !!content.value.trim() && !busy.value)
const canPublish = computed(() => !!editable.value && !draft.value && !!current.value?.candidate && !busy.value)
const status = computed(() => {
  if (current.value?.readOnly) return '历史模板 · 只读'
  if (draft.value) return '草稿预览 · 尚未确认'
  if (!edition.value) return '编辑预览 · 未生效'
  return statusText(props.labels.templateStatus, edition.value.status)
})

function clearDraft(code: string) {
  const url = drafts.value.get(code)?.localUrl
  if (url) URL.revokeObjectURL(url)
  drafts.value.delete(code)
}

function updateDraft(changes: Partial<Draft>) {
  if (!editable.value || busy.value || !current.value) return
  const next: Draft = { version: current.value.version, text: content.value, ...draft.value, ...changes }
  if (next.localUrl !== draft.value?.localUrl) clearDraft(selected.value)
  if (next.file === undefined && next.text === (edition.value?.content ?? '')) clearDraft(selected.value)
  else drafts.value.set(selected.value, next)
  error.value = ''
}

function refresh() {
  if (!can('orders.contractTemplates')) return
  return run(async () => {
    const list = await getContractTemplates()
    templates.value = list
    for (const entry of list) if (entry.readOnly) clearDraft(entry.templateCode)
    if (!list.some(item => item.templateCode === selected.value)) {
      selected.value = (list.find(item => !item.readOnly) ?? list[0])?.templateCode ?? ''
    }
  })
}

function selectTemplate(code: string) {
  if (busy.value && templates.value) return
  selected.value = code
  uploadError.value = error.value = ''
  if (!current.value) void refresh()
}

function saved(profile: ContractTemplate) {
  templates.value = templates.value?.map(entry => entry.templateCode === profile.templateCode ? profile : entry)
  clearDraft(profile.templateCode)
  uploadError.value = ''
  emit('changed')
}

function confirmTemplate() {
  const item = current.value
  if (!item || !canConfirm.value) return
  return run(async () => {
    saved(await confirmContractTemplate(item, content.value, draft.value?.file))
  }, '合同已确认并保存，点击「生效」后用于后续合同。')
}

function publishTemplate() {
  const item = current.value
  const candidate = item?.candidate
  if (!item || !candidate || !canPublish.value) return
  return run(async () => {
    saved(await publishContractTemplate(item, candidate))
  }, '合同版本已生效，已生成的订单合同保留原版本。')
}

function chooseSeal(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || !editable.value || busy.value) return
  if (!file.size || file.type !== 'image/png' || !/\.png$/i.test(file.name) || file.size > 8 * 1024 ** 2) {
    uploadError.value = '请选择单张不大于 8 MiB 的 PNG 图片。'
    return
  }
  uploadError.value = ''
  updateDraft({ file, localUrl: URL.createObjectURL(file) })
}

function insertVariable(name: string) {
  const field = textarea.value
  const tag = '{{' + name + '}}'
  if (!field || field.value.length - (field.selectionEnd - field.selectionStart) + tag.length > 50000) return
  field.setRangeText(tag, field.selectionStart, field.selectionEnd, 'end')
  content.value = field.value
  void nextTick(() => field.focus())
}

onMounted(refresh)
onBeforeUnmount(() => drafts.value.forEach((_draft, code) => clearDraft(code)))
defineExpose({ templates, confirmTemplate, publishTemplate, canConfirm, canPublish, busy, dirty, selectTemplate, refresh })
</script>

<template>
  <section aria-label="合同模块" :aria-busy="busy">
    <p v-if="!templates && busy" role="status">正在加载合同模板…</p>
    <button v-if="error && !templates" type="button" class="btn btn-sm" :disabled="busy" @click="refresh">刷新</button>
    <p v-if="templates?.length === 0" role="status">暂无合同模板。</p>
    <div v-if="current" class="contract-settings">
      <div class="contract-editor">
        <label class="field"><span>合同模板</span>
          <select :value="selected" :disabled="busy" @change="selectTemplate(($event.target as HTMLSelectElement).value)">
            <option v-for="item in templates" :key="item.templateCode" :value="item.templateCode">{{ item.title }} · {{ item.templateCode }}{{ item.readOnly ? '（历史只读）' : '' }}</option>
          </select>
        </label>
        <p v-if="!current.readOnly" class="notice">账期按北京时间下单日起算，按自然日计算。生效前请核对起算日和到期日条款。订单未留存的字段会保留变量原文。</p>
        <p v-if="current.readOnly" class="notice">历史或已退役账期的模板仅供查阅，保留原条款、版本和电子章。</p>
        <p v-if="stale" class="alert">模板已更新，请核对当前草稿。<button type="button" class="btn btn-sm" @click="clearDraft(selected)">放弃草稿并读取新版</button></p>
        <div class="version-line"><span class="chip chip-brand">{{ status }}</span><small>配置修订 {{ current.version }}</small>
          <button class="btn btn-sm" type="button" :disabled="busy" @click="refresh">刷新模板和电子章</button>
        </div>
        <dl class="metadata">
          <div><dt>模板编号</dt><dd>{{ selected }}</dd></div>
          <div><dt>已确认版本</dt><dd>{{ edition ? 'V' + edition.versionNo : '尚未确认' }}</dd></div>
          <div><dt>当前生效版本</dt><dd>{{ current.active ? 'V' + current.active.versionNo : '—' }}</dd></div>
          <div><dt>生效时间</dt><dd>{{ formatCatalogTime(current.active?.activatedAt) }}</dd></div>
        </dl>
        <div>
          <label class="field"><span>合同正文 <span v-if="editable" class="required">*</span></span>
            <textarea ref="textarea" v-model="content" rows="17" maxlength="50000" :readonly="!editable || busy" placeholder="按纯文本编辑合同条款" />
          </label>
          <details v-if="editable && current.variables.length">
            <summary>可用合同变量</summary>
            <button v-for="variable in current.variables" :key="variable" class="btn btn-sm" type="button" :disabled="busy" @click="insertVariable(variable)">{{ variable }}</button>
          </details>
        </div>
        <section class="seal">
          <h4>电子章 <small>选填 · 1 张 PNG</small></h4>
          <label v-if="editable" class="upload"><strong>＋ 上传 PNG 电子章</strong>
            <input type="file" accept="image/png" :disabled="busy" @change="chooseSeal" /><small>保留原图，单张不超过 8 MiB</small>
          </label>
          <div v-if="hasSeal" class="seal-actions">
            <button v-if="sealUrl" class="thumbnail" type="button" aria-label="预览电子章原图" @click="preview = true">
              <img :src="sealUrl" referrerpolicy="no-referrer" alt="电子章缩略图" @error="uploadError = '电子章无法预览，请核对图片或刷新链接。'" />
            </button>
            <span v-else>已保存电子章，预览地址暂不可用。</span>
            <button v-if="editable" class="btn btn-sm" type="button" :disabled="busy" @click="updateDraft({ file: edition?.sealFileKey ? null : undefined, localUrl: undefined }); uploadError = ''">移除电子章</button>
          </div>
          <small v-else>{{ draft?.file === null ? '确认后从新版本中移除电子章' : '未配置电子章' }}</small>
          <button v-if="editable && draft?.file !== undefined" class="btn btn-sm" type="button" :disabled="busy" @click="updateDraft({ file: undefined, localUrl: undefined }); uploadError = ''">撤销电子章修改</button>
        </section>
      </div>
      <aside class="preview">
        <header><strong>合同预览</strong><span>{{ status }}</span></header>
        <div class="paper">
          <h3>{{ current.title }}</h3>
          <small>合同编号　————　　 关联订单　————</small>
          <small class="template-line">模板　{{ current.templateCode }} · {{ edition ? 'V' + edition.versionNo : '待确认' }}{{ term ? ' · 账期 ' + term.days + ' 天' : '' }}</small>
          <div class="parties">
            <div><small>甲方（采购方）</small><strong>待下单确认</strong></div>
            <div><small>乙方（销售方）</small><strong>以生效合同为准</strong></div>
          </div>
          <pre>{{ content || '暂无已配置的合同正文。' }}</pre>
          <img v-if="sealUrl" :src="sealUrl" referrerpolicy="no-referrer" alt="乙方电子章" />
        </div>
        <small v-if="editable">确认仅保存待生效版本，点击「生效」后用于后续合同。</small>
      </aside>
    </div>
    <EditorDialog v-if="preview && sealUrl" title="合同电子章 · 原图预览" size="lg" @close="preview = false">
      <img class="original" :src="sealUrl" referrerpolicy="no-referrer" alt="合同电子章原图" />
    </EditorDialog>
  </section>
</template>

<style scoped>
.contract-settings { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr); align-items: start; gap: 24px; }
.contract-editor { display: grid; gap: 18px; min-width: 0; grid-template-columns: minmax(0, 1fr); }
.field { display: grid; align-content: start; gap: 7px; }
.field textarea { min-height: 330px; width: 100%; font: inherit; line-height: 1.9; resize: vertical; }
details, small, dt { color: var(--text-3); line-height: 1.8; font-size: 12px; font-weight: 400; }
summary { margin-top: 9px; color: var(--brand-ink); cursor: pointer; }
details button { margin: 4px 4px 0 0; }
.metadata { margin: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); border: 1px solid var(--line); border-radius: 10px; }
.metadata div { padding: 10px 12px; overflow-wrap: anywhere; }
.metadata div:nth-child(odd) { border-right: 1px solid var(--line); }
.metadata div:nth-child(-n+2) { border-bottom: 1px solid var(--line); }
dd { margin: 0; font-size: 12px; }
.seal, .notice { padding: 16px; border-radius: 12px; border: 1px solid var(--line); background: var(--surface-2); }
.seal h4 { margin: 0 0 12px; }
.upload { display: grid; gap: 9px; padding: 15px; border: 1px dashed var(--line-strong); border-radius: 9px; background: var(--surface); color: var(--brand-ink); }
.seal-actions, .preview header { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; margin: 12px 0; }
.upload input { min-width: 0; max-width: 100%; }
.thumbnail { background: white; border: 1px solid var(--line); border-radius: 8px; cursor: zoom-in; }
.thumbnail img { display: block; width: 86px; height: 86px; object-fit: contain; }
.alert, .required { color: var(--red, #ca3131); }
.preview { position: sticky; top: 0; min-width: 0; border: 1px solid var(--line); background: var(--surface-2); border-radius: 12px; padding: 17px; }
.version-line { display: flex; align-items: center; justify-content: space-between; }
.template-line { display: block; padding-bottom: 12px; border-bottom: 2px solid #e6e2f0; }
.paper small { color: #777489; }
.parties { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px; margin: 13px 0; }
.parties div { display: grid; gap: 4px; padding: 10px; background: #f8f7ff; border-radius: 8px; border: 1px solid #e6e2f0; }
.upload { position: relative; cursor: pointer; }
.upload:focus-within { outline: 2px solid var(--brand); }
.upload input[type=file] { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.preview header { justify-content: space-between; margin-top: 0; }
.preview header span { padding: 5px 10px; background: var(--brand-soft); color: var(--brand-ink); font-size: 12px; border-radius: 99px; }
.paper { padding: 24px; background: white; color: #232335; min-height: min(570px, 49vh); max-height: min(720px, 59vh); font-size: 13px; overflow-wrap: anywhere; overflow: auto; border: 1px solid var(--line); border-radius: 12px; }
.paper h3 { text-align: center; margin: 0 0 10px; }
.paper pre { font: inherit; line-height: 1.9; white-space: pre-wrap; overflow-wrap: anywhere; }
.paper img { display: block; margin-left: auto; width: 140px; max-width: 100%; }
.original { display: block; margin: auto; max-width: 100%; max-height: 65vh; object-fit: contain; background: white; }
@media (max-width: 1000px) {
  .contract-settings { grid-template-columns: minmax(0, 1fr); }
  .preview { position: static; }
}
</style>
