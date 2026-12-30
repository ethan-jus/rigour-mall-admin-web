<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useToastError } from '../toast'
import { statusText, type OrderLabels } from '../api/orderDisplay'
import { formatCatalogTime } from '../api/catalogTime'
import { contractOptions, sameContractText } from './orderSettingsForm'
import { baseTerm, confirmContractTemplate, getContractTemplates, publishContractTemplate, type ContractTemplate, type TermOption } from '../api/orderSettings'
import { checkContractSeal } from './contractSeal'
import { previewText } from './contractPreview'
import { useOrderRead } from './useOrderRead'
import EditorDialog from '../components/EditorDialog.vue'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'

const props = defineProps<{ labels: OrderLabels; terms?: TermOption[]; remindDays?: number }>()
const emit = defineEmits<{ changed: [] }>()
const { busy: loading, error, run: read } = useTask()
const { busy: writing, run } = useTask()
const action = ref<'confirm' | 'publish'>()
const saving = computed(() => writing.value ? action.value : undefined)
const busy = computed(() => loading.value || writing.value)
const templates = ref<ContractTemplate[]>()
const choice = ref('')
const options = computed(() => contractOptions(props.terms, templates.value))
const selection = computed(() => {
  const rows = options.value
  if (!choice.value && !templates.value) return undefined
  const initial = templates.value?.find(item => !item.readOnly) ?? templates.value?.[0]
  return rows.find(item => item.key === choice.value)
    ?? rows.find(item => item.key === initial?.templateCode)
    ?? rows.find(item => item.mode?.termCode !== 'CASH') ?? rows[0]
})
const selected = computed(() => selection.value?.key ?? '')
const preview = ref(false)
const textarea = ref<HTMLTextAreaElement>()
const uploadError = useToastError()
interface Draft {
  /** 自编辑开始后保持原版本，防止列表刷新覆盖并发保护。 */
  version: number
  text: string
  sellerName: string
  file?: File | null
  localUrl?: string
}
const drafts = ref(new Map<string, Draft>())
const current = computed(() => selection.value?.template)
const term = computed(() => selection.value?.mode)
const cash = computed(() => term.value?.termCode === 'CASH')
const edition = computed(() => current.value?.candidate ?? current.value?.active)
const confirmedTime = computed(() => formatCatalogTime(edition.value?.confirmedAt))
const draft = computed(() => drafts.value.get(selected.value))
const stale = computed(() => !!draft.value && (current.value?.readOnly || draft.value.version !== current.value?.version))
const content = computed({
  get: () => draft.value?.text ?? edition.value?.content ?? '',
  set: text => updateDraft({ text }),
})
const savedSeller = computed(() => edition.value?.sellerName ?? '瑞盖体育商城')
const sellerName = computed({
  get: () => draft.value?.sellerName ?? savedSeller.value,
  set: sellerName => updateDraft({ sellerName }),
})
const sellerValid = computed(() => !!sellerName.value.trim() && sellerName.value.length <= 200
  && !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(sellerName.value))
const previewBody = computed(() => previewText(content.value, current.value?.variables, { days: term.value?.days, remindDays: props.remindDays }))
const sealUrl = computed(() => draft.value?.file === undefined ? edition.value?.sealUrl : draft.value.localUrl)
const hasSeal = computed(() => draft.value?.file === undefined ? !!edition.value?.sealFileKey : !!draft.value.file)
const editable = computed(() => can('orders.contractTemplates') && current.value && !current.value.readOnly && !stale.value)
const unsaved = computed(() => Array.from(drafts.value.keys(), code => {
  const item = templates.value?.find(entry => entry.templateCode === code)
  return '合同模块 · ' + (item ? item.title + '（' + code + '）' : code)
}))
// 选章失败时保留原草稿以供核对，必须重选或撤销，不能静默提交上一张章。
const sealChecks = ref(new Map<string, { pending: boolean; error?: string }>())
const sealCheck = computed(() => sealChecks.value.get(selected.value))
const canConfirm = computed(() => !!editable.value && !sealCheck.value && !!draft.value && sellerValid.value && !!content.value.trim()
  && (draft.value.file !== undefined || sellerName.value !== savedSeller.value || !sameContractText(content.value, edition.value?.content))
  && !busy.value)
const canPublish = computed(() => !!editable.value && !sealCheck.value && !draft.value && !!current.value?.candidate && !busy.value)
const hint = computed(() => {
  if (cash.value) return '现金即时支付无需合同'
  if (loading.value) return '正在加载合同模板…'
  if (!current.value) return '未取得合同模板'
  if (current.value.readOnly) return '历史模板只读'
  if (stale.value) return '请先核对新版合同与草稿'
  if (!sellerValid.value) return '请填写有效的乙方（供货方）名称'
  if (sealCheck.value) return sealCheck.value.pending ? '正在读取并校验 PNG 电子章…' : '请重新选择电子章或撤销电子章修改'
  if (canPublish.value) return '已确认，点击生效后用于新合同'
  return draft.value ? '确认后需单独生效' : '修改乙方、正文或电子章后可确认'
})
const status = computed(() => {
  if (current.value?.readOnly) return '历史模板 · 只读'
  if (draft.value) return '草稿预览 · 尚未确认'
  if (!edition.value) return '编辑预览 · 未生效'
  return statusText(props.labels.templateStatus, edition.value.status)
})

function discardDraft(code: string) {
  sealChecks.value.delete(code)
  clearDraft(code)
}

function clearDraft(code: string) {
  const url = drafts.value.get(code)?.localUrl
  if (url) URL.revokeObjectURL(url)
  drafts.value.delete(code)
}

function updateDraft(changes: Partial<Draft>) {
  if (!editable.value || busy.value || !current.value) return
  const next: Draft = { version: current.value.version, text: content.value, sellerName: sellerName.value, ...draft.value, ...changes }
  if (next.localUrl !== draft.value?.localUrl) clearDraft(selected.value)
  if (next.file === undefined && next.sellerName === savedSeller.value && sameContractText(next.text, edition.value?.content)) clearDraft(selected.value)
  else drafts.value.set(selected.value, next)
}

// 档位保存可能与初始读取交叠。撤销在途请求，即使旧请求失败也要刷新已保存的档位。
const templateRead = useOrderRead()
let reload = false
function refresh() {
  if (!can('orders.contractTemplates')) return
  if (loading.value) {
    reload = true
    templateRead.cancel()
    return
  }
  return read(async () => {
    do {
      reload = false
      const list = await templateRead.load(getContractTemplates)
      if (list && !reload) {
        templates.value = list
        choice.value = selected.value
      }
    } while (reload)
  })
}

function optionLabel({ mode, template, key }: typeof options.value[number]) {
  const draftMark = drafts.value.has(key) ? ' · 未保存' : ''
  if (!mode) return template!.title + ' · ' + key + (template!.readOnly ? '（历史只读）' : '') + draftMark
  const name = baseTerm(mode.termCode) ? props.labels.creditRuleType[mode.termCode!] || mode.name : mode.name
  const termLabel = mode.termCode === 'CASH' ? ' · 无需合同' : name.includes(mode.days + '天') ? '' : ' · ' + mode.days + '天'
  return name + termLabel + (mode.enabled ? '' : '（已停用）') + draftMark
}

function selectTemplate(code: string) {
  if (writing.value) return
  choice.value = code
  preview.value = false
  uploadError.value = ''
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
  action.value = 'confirm'
  return run(async () => {
    saved(await confirmContractTemplate(item, content.value, draft.value?.file, sellerName.value))
  }, '合同已确认并保存，点击「生效」后用于后续合同。')
}

function publishTemplate() {
  const item = current.value
  const candidate = item?.candidate
  if (!item || !candidate || !canPublish.value) return
  action.value = 'publish'
  return run(async () => {
    saved(await publishContractTemplate(item, candidate))
  }, '合同版本已生效，已生成的订单合同保留原版本。')
}

function resetSeal(remove: boolean) {
  if (!editable.value || busy.value) return
  sealChecks.value.delete(selected.value)
  updateDraft({ file: remove && edition.value?.sealFileKey ? null : undefined, localUrl: undefined })
  uploadError.value = ''
}

async function chooseSeal(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || !editable.value || busy.value || !current.value || sealCheck.value?.pending) return
  const code = selected.value
  const version = current.value.version
  sealChecks.value.set(code, { pending: true })
  const request = sealChecks.value.get(code)
  try {
    await checkContractSeal(file)
    if (request !== sealChecks.value.get(code)) return
    if (selected.value !== code || current.value?.version !== version || !editable.value || busy.value) {
      sealChecks.value.set(code, { pending: false, error: '模板已切换或更新，请重新选择电子章。' })
      return
    }
    updateDraft({ file, localUrl: URL.createObjectURL(file) })
    sealChecks.value.delete(code)
    uploadError.value = ''
  } catch (err) {
    if (request !== sealChecks.value.get(code)) return
    sealChecks.value.set(code, { pending: false, error: err instanceof Error ? err.message : '电子章校验失败。' })
  }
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
onBeforeUnmount(() => {
  reload = false
  sealChecks.value.clear()
  drafts.value.forEach((_draft, code) => clearDraft(code))
})
// 刷新中或刷新失败时保留编辑草稿，但不能用旧版本判定档位可以启用。
const verifiedTemplates = computed(() => loading.value || error.value ? undefined : templates.value)
defineExpose({ templates: verifiedTemplates, confirmTemplate, publishTemplate, canConfirm, canPublish, saving, hint, unsaved, selectTemplate, refresh })
</script>

<template>
  <section aria-label="合同模块" :aria-busy="busy">
    <div class="contract-settings">
      <div class="contract-editor">
        <div v-if="options.length" class="contract-navigation">
          <label class="field">
            <span>{{ terms?.length ? '合同模板 · 支付方式' : '合同模板' }}</span>
            <select :value="selected" :disabled="writing" @change="selectTemplate(($event.target as HTMLSelectElement).value)">
              <option v-if="!selection" value="" disabled>请选择支付方式</option>
              <option v-for="row in options" :key="row.key" :value="row.key">{{ optionLabel(row) }}</option>
            </select>
          </label>
          <div class="binding" aria-live="polite">
            <strong v-if="cash">现金即时支付无需合同</strong>
            <template v-else-if="current">
              <strong>合同模板　{{ current.title }} · {{ current.templateCode }}</strong>
              <small v-if="term">按已保存的支付方式关联，切换不改变默认设置。</small>
              <small v-else-if="terms">该模板未关联当前支付方式。</small>
            </template>
            <strong v-else-if="!loading && templates">{{ term?.templateCode ? '未找到模板 ' + term.templateCode : '未关联合同模板' }}</strong>
          </div>
        </div>
        <p v-if="loading" role="status">正在加载合同模板…</p>
        <button v-else-if="error || (!current && !cash)" type="button" class="btn btn-sm" @click="refresh">重新加载合同模板</button>
        <p v-if="templates?.length === 0 && !cash" role="status">暂无合同模板。</p>
        <template v-if="current" :key="selected">
          <p v-if="!current.readOnly" class="notice">账期按北京时间下单日起算，按自然日计算。生效前请核对起算日和到期日条款。新单签署前无法确定签署时间、签收时间和自动签收小时，正文不能使用这三项。</p>
          <p v-if="current.readOnly" class="notice">历史或已退役账期的模板仅供查阅，保留原条款、版本和电子章。</p>
          <p v-if="stale" class="alert">模板已更新，请核对当前草稿。<button type="button" class="btn btn-sm" :disabled="busy" @click="discardDraft(selected)">放弃草稿并读取新版</button></p>
          <div class="version-line"><span class="chip chip-brand">{{ status }}</span><small>配置修订 {{ current.version }}</small>
            <button class="btn btn-sm" type="button" :disabled="busy" @click="refresh">刷新模板和电子章</button>
          </div>
          <dl class="metadata">
            <div><dt>模板编号</dt><dd>{{ selected }}</dd></div>
            <div><dt>已确认版本</dt><dd>{{ edition ? 'V' + edition.versionNo : '尚未确认' }}</dd></div>
            <div><dt>确认时间</dt><dd>{{ confirmedTime }}</dd></div>
            <div><dt>当前生效版本</dt><dd>{{ current.active ? 'V' + current.active.versionNo : '—' }}</dd></div>
            <div><dt>生效时间</dt><dd>{{ formatCatalogTime(current.active?.activatedAt) }}</dd></div>
          </dl>
          <label class="field">
            <span>乙方（供货方）<span v-if="editable" class="required">*</span></span>
            <input v-model.trim="sellerName" type="text" maxlength="200" required :readonly="!editable || busy"
              :aria-invalid="!sellerValid" placeholder="请输入乙方名称" />
          </label>
          <div>
            <label class="field"><span>合同正文 <span v-if="editable" class="required">*</span></span>
              <textarea ref="textarea" v-model="content" rows="17" maxlength="50000" :readonly="!editable || busy" placeholder="按纯文本编辑合同条款" />
            </label>
            <small v-if="editable">正文按纯文本保存，右侧实时预览。HTML 标签按原文展示。</small>
            <details v-if="editable && current.variables.length">
              <summary>可用合同变量</summary>
              <button v-for="variable in current.variables.filter(v => !['签署时间','签收时间','自动签收小时','账期额度','合同额度','已用金额','归属部门'].includes(v))" :key="variable" class="btn btn-sm" type="button" :disabled="busy" @click="insertVariable(variable)">{{ variable }}</button>
            </details>
          </div>
          <section class="seal">
            <h4>电子章 <small>选填 · 1 张 PNG</small></h4>
            <label v-if="editable" class="upload"><strong>＋ 上传 PNG 电子章</strong>
              <input type="file" accept="image/png" :disabled="busy || sealCheck?.pending" @change="chooseSeal" /><small>保留原图，单张不超过 8 MiB</small>
            </label>
            <small v-if="sealCheck?.pending" role="status">正在读取并校验 PNG 电子章…</small>
            <small v-else-if="sealCheck?.error" class="alert" role="alert">{{ sealCheck.error }}</small>
            <div v-if="hasSeal" class="seal-actions">
              <button v-if="sealUrl" class="thumbnail" type="button" aria-label="预览电子章原图" @click="preview = true">
                <img :src="sealUrl" referrerpolicy="no-referrer" alt="电子章缩略图" @error="uploadError = '电子章无法预览，请核对图片或刷新链接。'" />
              </button>
              <span v-else>已保存电子章，预览地址暂不可用。</span>
              <button v-if="editable" class="btn btn-sm" type="button" :disabled="busy || !!sealCheck" @click="resetSeal(true)">移除电子章</button>
            </div>
            <small v-else>{{ draft?.file === null ? '确认后从新版本中移除电子章' : '未配置电子章' }}</small>
            <button v-if="editable && (draft?.file !== undefined || sealCheck)" class="btn btn-sm" type="button" :disabled="busy" @click="resetSeal(false)">撤销电子章修改</button>
          </section>
        </template>
      </div>
      <aside v-if="current" class="preview">
        <header><strong>合同预览</strong><span>{{ status }}</span></header>
        <div class="paper">
          <h3>{{ current.title }}</h3>
          <small class="document-ids"><span>合同编号　————</span><span>关联订单　————</span></small>
          <small class="template-line">模板　{{ current.templateCode }} · {{ draft ? '编辑预览' : edition ? 'V' + edition.versionNo : '待确认' }}{{ term ? ' · 账期 ' + term.days + ' 天' : '' }}</small>
          <div class="parties">
            <div><small>甲方（采购方）</small><strong>待下单确认</strong></div>
            <div><small>乙方（供货方）</small><strong>{{ sellerValid ? sellerName : '待填写' }}</strong></div>
          </div>
          <pre>{{ previewBody || '暂无已配置的合同正文。' }}</pre>
          <div class="signature-preview">
            <div><strong>甲方签署</strong><small>签署时间　待签署</small></div>
            <div><strong>乙方电子章</strong>
              <img v-if="sealUrl" :src="sealUrl" referrerpolicy="no-referrer" alt="乙方电子章" />
              <small v-else>{{ hasSeal ? '已配置，预览暂不可用' : '未配置电子章' }}</small>
            </div>
          </div>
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
.contract-navigation { display: grid; gap: 8px; grid-template-columns: minmax(0, 1fr); }
.contract-navigation select { width: 100%; min-width: 0; text-overflow: ellipsis; }
.binding { min-width: 0; overflow-wrap: anywhere; font-size: 13px; display: grid; }
.binding strong { color: var(--brand-ink); }
button:disabled, select:disabled { cursor: not-allowed; opacity: .6; }
.contract-settings { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr); align-items: start; gap: 24px; }
.contract-editor { display: grid; gap: 12px; min-width: 0; grid-template-columns: minmax(0, 1fr); }
.field { display: grid; align-content: start; gap: 7px; }
.field input { min-width: 0; width: 100%; font: inherit; font-size: 14px; }
.field textarea { min-height: 330px; width: 100%; font: inherit; font-size: 14px; line-height: 1.9; resize: vertical; }
details, small, dt { color: var(--text-3); line-height: 1.8; font-size: 12px; font-weight: 400; }
summary { margin-top: 9px; color: var(--brand-ink); cursor: pointer; }
details button { margin: 4px 4px 0 0; }
.metadata { margin: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); border: 1px solid var(--line); border-radius: 10px; }
.metadata div { padding: 7px 12px; overflow-wrap: anywhere; }
.metadata div:first-child { grid-column: 1 / -1; }
.metadata div:nth-child(even) { border-right: 1px solid var(--line); }
.metadata div:nth-child(n+2) { border-top: 1px solid var(--line); }
dd { margin: 0; font-size: 12px; }
.seal, .notice { padding: 16px; border-radius: 12px; border: 1px solid var(--line); background: var(--surface-2); }
.notice { margin: 0; padding: 10px 12px; font-size: 11px; line-height: 1.7; }
.seal h4 { margin: 0 0 12px; }
.upload { display: grid; gap: 9px; padding: 15px; border: 1px dashed var(--line-strong); border-radius: 9px; background: var(--surface); color: var(--brand-ink); }
.seal-actions, .preview header { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; margin: 12px 0; }
.upload input { min-width: 0; max-width: 100%; }
.thumbnail { background: white; border: 1px solid var(--line); border-radius: 8px; cursor: zoom-in; }
.thumbnail img { display: block; width: 86px; height: 86px; object-fit: contain; }
.alert, .required { color: var(--red, #ca3131); }
.preview { position: sticky; top: 0; min-width: 0; border: 1px solid var(--line); background: var(--surface-2); border-radius: 12px; padding: 17px; }
.version-line { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; justify-content: space-between; }
.template-line { display: block; padding-bottom: 12px; border-bottom: 2px solid #e6e2f0; }
.paper small { color: #777489; font-size: 10.5px; }
.document-ids, .signature-preview { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 3px 16px; }
.signature-preview { margin-top: 24px; border-top: 1px solid #e7e5ee; padding-top: 12px; }
.signature-preview small { display: block; margin-top: 6px; }
.parties strong, .signature-preview strong { font-size: 12.5px; }
.parties { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px; margin: 13px 0; }
.parties div { display: grid; gap: 4px; padding: 10px; background: #f8f7ff; border-radius: 8px; border: 1px solid #e6e2f0; }
.upload { position: relative; cursor: pointer; }
.upload:focus-within { outline: 2px solid var(--brand); }
.upload input[type=file] { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.preview header { justify-content: space-between; margin-top: 0; }
.preview header span { color: var(--text-3); font-size: 11px; }
.preview header strong { font-size: 14px; }
.paper { padding: 25px; background: white; color: #232335; min-height: min(570px, 49vh); max-height: min(720px, 59vh); font-size: 13px; overflow-wrap: anywhere; overflow: auto; border: 1px solid #e7e5ee; border-radius: 7px; }
.paper h3 { font-size: 16px; line-height: 1.85; text-align: center; margin: 0 0 10px; }
.paper pre { font: inherit; line-height: 1.9; white-space: pre-wrap; overflow-wrap: anywhere; }
.paper img { display: block; margin-left: auto; width: 140px; max-width: 100%; }
.original { display: block; margin: auto; max-width: 100%; max-height: 65vh; object-fit: contain; background: white; }
@media (min-width: 1001px) {
  .paper { min-height: clamp(160px, 90dvh - 360px, 570px); max-height: clamp(220px, 90dvh - 350px, 720px); }
}
@media (max-width: 1000px) {
  .contract-settings, .contract-navigation { grid-template-columns: minmax(0, 1fr); }
  .preview { position: static; }
}
</style>
