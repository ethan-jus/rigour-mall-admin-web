<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { listDictionaries, saveDictionary, type DictItem, type DictView } from '../api/dicts'
import { can } from '../router'
import { useTask } from '../task'
import PageTitle from '../components/PageTitle.vue'
import EditorDialog from '../components/EditorDialog.vue'

const { busy, error, notice, run } = useTask()
const groups = ref<DictView[]>([])
const selected = ref('supplier_type')
const search = ref('')
const keyword = ref('')
const status = ref('')
const match = (value: string, term: string) => value.toLowerCase().includes(term.trim().toLowerCase())
const filtered = computed(() => groups.value.filter(({ group }) => match(group.name + ' ' + group.code, search.value)))
const active = computed(() => filtered.value.find(v => v.group.code === selected.value) ?? filtered.value[0])
const items = computed(() => (active.value?.items ?? []).filter(i =>
  match(i.label + ' ' + i.code, keyword.value) && (!status.value || String(i.enabled) === status.value)))
const settlement = computed(() => active.value?.group.code === 'settlement_mode')
const dialog = ref<'字典' | '字典项' | ''>('')
const form = reactive({ id: '', code: '', name: '', remark: '', enabled: true, version: 0, sortOrder: 0, days: 0 })
const itemMode = computed(() => dialog.value === '字典项')
const codeLimit = computed(() => itemMode.value ? active.value?.codeLimit : 64)

function select(code: string) {
  selected.value = code
  keyword.value = status.value = ''
  notice.value = error.value = ''
}
async function load() {
  groups.value = await listDictionaries()
}
function open(kind: '字典' | '字典项', record?: DictItem | DictView['group']) {
  error.value = notice.value = ''
  dialog.value = kind
  const item = record && 'label' in record ? record : undefined
  Object.assign(form, {
    id: record?.id ?? '', code: record?.code ?? '', enabled: record?.enabled ?? true,
    version: record?.version, name: item?.label ?? (record && 'name' in record ? record.name : ''),
    remark: record && 'remark' in record ? record.remark ?? '' : '',
    sortOrder: item?.sortOrder ?? Math.min(999999, (active.value?.items.at(-1)?.sortOrder ?? 0) + 10),
    days: item?.days ?? 0,
  })
}
function close() {
  if (busy.value) return
  dialog.value = ''
  error.value = ''
}
function save() {
  void run(async () => {
    if (!form.name || !form.code) throw new Error('请填写名称和编码')
    const base = { code: form.code, enabled: form.enabled, version: form.version }
    const body = itemMode.value
      ? { ...base, label: form.name, sortOrder: form.sortOrder, days: settlement.value ? form.days : null }
      : { ...base, name: form.name, remark: form.remark }
    await saveDictionary(itemMode.value ? active.value.group.id : undefined, form.id, body)
    const code = itemMode.value ? active.value.group.code : form.code
    dialog.value = ''
    search.value = ''
    select(code)
    await load()
  }, '已保存')
}
function toggle(item?: DictItem) {
  const group = active.value.group
  const record = item ?? group
  const name = item?.label ?? group.name
  if (record.enabled && !window.confirm('停用「' + name + '」后，' + (item ? '该选项' : '该字典下的全部选项') + '将不能再选择，历史记录仍保留。确认停用？')) return
  void run(async () => {
    const { id, ...body } = record
    await saveDictionary(item ? group.id : undefined, id, { ...body, enabled: !record.enabled })
    await load()
  }, name + (record.enabled ? ' 已停用' : ' 已启用'))
}
onMounted(() => run(load))
</script>

<template>
  <PageTitle eyebrow="SYSTEM MANAGEMENT" description="统一维护业务表单中的选项。修改名称后，历史记录也会显示新名称。">
    <div class="actions">
      <button class="btn" :disabled="busy" @click="run(load)">刷新</button>
      <button v-if="can('dictionaries.create')" class="btn btn-primary" :disabled="busy" @click="open('字典')">＋ 新增字典</button>
    </div>
  </PageTitle>
  <p v-if="error && !dialog" class="error" role="alert">{{ error }}</p>
  <p v-if="notice" class="notice" role="status">{{ notice }}</p>
  <div class="dictionary-layout">
    <aside class="panel">
      <div class="panel-heading"><h2>字典目录</h2><span class="muted">{{ filtered.length }} 个</span></div>
      <div class="filter-panel">
        <label class="field"><input v-model="search" type="search" aria-label="搜索字典" placeholder="搜索字典名称或编码" @input="select('')" /></label>
      </div>
      <div class="directory">
        <button v-for="{ group, items: rows } in filtered" :key="group.id" :aria-pressed="active?.group.id === group.id"
          :disabled="busy" @click="select(group.code)">
          <span>{{ group.name }}<small>{{ group.code }}</small></span>
          <span class="chip" :class="group.enabled ? 'chip-brand' : 'chip-muted'">{{ group.enabled ? rows.length : '停用' }}</span>
        </button>
        <p v-if="!filtered.length" class="sub-empty">{{ busy ? '正在加载…' : '没有匹配的字典' }}</p>
      </div>
    </aside>
    <section v-if="active" class="panel">
      <div class="panel-heading">
        <div><h2>{{ active.group.name }}</h2><p>{{ active.group.code }} · {{ active.group.remark || '暂无备注' }}</p></div>
        <div class="right">
          <button v-if="can('dictionaries.edit')" class="btn btn-sm" :disabled="busy" @click="open('字典', active.group)">编辑字典</button>
          <button v-if="can('dictionaries.status') && !active.fixed" class="btn btn-sm" :disabled="busy" @click="toggle()">{{ active.group.enabled ? '停用' : '启用' }}字典</button>
        </div>
      </div>
      <p v-if="!active.group.enabled" class="notice">此字典已停用，所有选项均不可选。重新启用后恢复各项原有状态。</p>
      <p v-else-if="active.fixed" class="notice">系统流程使用的选项，仅可调整名称和排序。</p>
      <div class="filter-panel filters">
        <label class="field"><input v-model="keyword" aria-label="搜索字典项" type="search" placeholder="搜索选项名称或编码" /></label>
        <label class="field"><select v-model="status" aria-label="选项状态"><option value="">全部状态</option><option value="true">启用</option><option value="false">停用</option></select></label>
        <button v-if="can('dictionaries.create') && !active.fixed" class="btn btn-primary btn-sm" :disabled="busy || !active.group.enabled" @click="open('字典项')">＋ 新增字典项</button>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>排序</th><th>选项名称</th><th>选项编码</th><th v-if="settlement">账期（天）</th><th>状态</th><th>操作</th></tr></thead>
          <tbody>
            <tr v-for="item in items" :key="item.id">
              <td>{{ item.sortOrder }}</td><td class="wrap-cell strong">{{ item.label }}</td><td class="wrap-cell">{{ item.code }}</td>
              <td v-if="settlement">{{ item.days }}</td>
              <td><span :class="['chip', item.enabled ? 'chip-success' : 'chip-muted']">{{ item.enabled ? '启用' : '停用' }}</span></td>
              <td>
                <button v-if="can('dictionaries.edit')" class="op-btn" :disabled="busy" @click="open('字典项', item)">编辑</button>
                <button v-if="can('dictionaries.status') && !active.fixed" class="op-btn" :class="{danger:item.enabled}" :disabled="busy" @click="toggle(item)">{{ item.enabled ? '停用' : '启用' }}</button>
                <span v-if="!can('dictionaries.edit') && (active.fixed || !can('dictionaries.status'))">—</span>
              </td>
            </tr>
            <tr v-if="!items.length"><td :colspan="settlement ? 6 : 5" class="sub-empty">{{ active.items.length ? '没有匹配的选项' : '暂无字典项' }}</td></tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
  <EditorDialog v-if="dialog" size="sm" :title="(form.id ? '编辑' : '新增') + dialog"
    :description="itemMode ? active.group.name : '编码保存后不可修改'" @close="close">
    <form id="dictionary-edit" class="form-grid" @submit.prevent="save">
      <div class="form-item span-2"><label for="dict-name">{{ dialog }}名称<span class="req">*</span></label>
        <input id="dict-name" v-model.trim="form.name" :maxlength="itemMode ? 128 : 80" required /></div>
      <div class="form-item span-2"><label for="dict-code">{{ dialog }}编码<span class="req">*</span></label>
        <input id="dict-code" v-model.trim="form.code" required :readonly="!!form.id" :maxlength="codeLimit"
          :pattern="itemMode ? undefined : '[a-z]([a-z0-9_.]|-)*'" :placeholder="itemMode ? '组内唯一，保存后不可修改' : '小写字母开头，可含数字、点、下划线和短横线'" /></div>
      <div v-if="itemMode" class="form-item"><label for="dict-sort">排序<span class="req">*</span></label>
        <input id="dict-sort" v-model.number="form.sortOrder" type="number" min="0" max="999999" required /></div>
      <div v-if="itemMode && settlement" class="form-item"><label for="dict-days">账期（天）<span class="req">*</span></label>
        <input id="dict-days" v-model.number="form.days" type="number" min="0" max="3650" required /></div>
      <div v-if="!itemMode" class="form-item span-2"><label for="dict-remark">备注</label>
        <textarea id="dict-remark" v-model.trim="form.remark" maxlength="255"></textarea></div>
    </form>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <template #footer>
      <button class="btn" :disabled="busy" @click="close">取消</button>
      <button class="btn btn-primary" :disabled="busy" form="dictionary-edit" type="submit">保存</button>
    </template>
  </EditorDialog>
</template>

<style scoped>
.dictionary-layout { display:grid; grid-template-columns: minmax(230px, 25%) minmax(0,1fr); gap:16px; align-items:start; }
.directory { overflow:auto; max-height:calc(100vh - 310px); min-height:160px; padding:0 8px 8px; }
.directory button { display:flex; justify-content:space-between; align-items:center; gap:8px; width:100%; background:none; border:none; border-radius:8px; color:var(--text-1); padding:10px 12px; text-align:left; font-size:13px; font-weight:600; cursor:pointer; }
.directory button:hover { background:var(--surface-hover); }
.directory button[aria-pressed=true] { background:var(--brand-soft); color:var(--brand); }
.directory small { display:block; font-weight:400; font-size:11px; color:var(--text-3); margin-top:4px; }
.directory span, .wrap-cell, .panel-heading div { overflow-wrap:anywhere; }
.actions, .filters, .panel-heading { display:flex; gap:10px; flex-wrap:wrap; }
.filters button { margin-left:auto; }
.field:first-child { flex:1; }
.data-table { min-width:520px; }
@media(max-width:850px) {
  .dictionary-layout { grid-template-columns:minmax(0,1fr); }
  .directory { max-height:200px; }
}
</style>
