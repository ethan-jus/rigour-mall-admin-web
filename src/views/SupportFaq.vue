<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ApiError, listFaqs, createFaq, editFaq, deleteFaq, setVisibility, type Faq, type NewFaq } from '../api/support'
import { can } from '../router'
import { useTask } from '../task'
import EditorDialog from '../components/EditorDialog.vue'
import FaqEditor from '../views/FaqEditor.vue'

const rows = ref<Faq[]>([])
const editing = ref(false)
const current = ref<Faq>()
const removing = ref<Faq>()
const { busy, error, run } = useTask()
async function load() {
  rows.value = await listFaqs()
}
onMounted(() => run(load))
defineExpose({ refresh: () => run(load) })
function open(row?: Faq) {
  current.value = row
  editing.value = true
}
function perform(write: () => Promise<unknown>, message: string) {
  void run(async () => {
    try {
      await write()
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) await load()
      throw cause
    }
    editing.value = false
    removing.value = undefined
    await load()
  }, message)
}
function save(draft: NewFaq) {
  const row = current.value
  perform(() => row ? editFaq(row, draft) : createFaq(draft), '常见问题已保存')
}
function remove(row: Faq) {
  perform(() => deleteFaq(row), '常见问题已删除')
}
</script>
<template>
  <section class="panel">
    <div class="panel-heading">
      <div>
        <span class="eyebrow">CUSTOMER FAQ</span><h2>常见问题</h2>
        <p>最多3个启用快捷问题，其余按现有顺序展开</p>
      </div>
      <button v-if="can('customerService.create')" class="btn btn-primary right" :disabled="busy" @click="open()">＋ 新增问题</button>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>问题 / 分类</th><th>回答</th><th>状态 / 快捷</th><th>操作</th></tr></thead>
        <tbody>
          <tr v-for="r in rows" :key="r.id">
            <td><strong>{{ r.question }}</strong><small>{{ r.category }}</small><small>客服知识库</small></td>
            <td><div class="answer">{{ r.answer }}</div></td>
            <td><span class="faq-status">{{ r.enabled ? '启用' : '停用' }}</span><small>{{ r.shortcut ? '已设为快捷' : '展开后查看' }}</small></td>
            <td><div class="actions">
              <button v-if="can('customerService.edit')" class="btn btn-sm btn-soft" :disabled="busy" @click="open(r)">编辑</button>
              <button v-if="can('customerService.visibility')" class="btn btn-sm" :disabled="busy"
                @click="perform(() => setVisibility(r), '状态已更新')">{{ r.enabled ? '停用' : '启用' }}</button>
              <button v-if="can('customerService.delete')" class="btn btn-sm btn-danger" :disabled="busy" @click="removing = r">删除</button>
            </div></td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="!rows.length && !busy && !error" class="empty-state">暂无常见问题</p>
  </section>
  <FaqEditor v-if="editing" :item="current" :busy="busy" :can-toggle="can('customerService.visibility')"
    @cancel="editing = false" @save="save" />
  <EditorDialog v-if="removing" size="sm" title="删除常见问题" eyebrow="DELETE CONFIRMATION" @close="!busy && (removing = undefined)">
    <div class="confirm-box">
      <div class="confirm-icon" aria-hidden="true">!</div><h4>删除常见问题</h4>
      <p>确定删除“{{ removing.question }}”吗？</p>
    </div>
    <template #footer>
      <button class="btn" :disabled="busy" @click="removing = undefined">取消</button>
      <button class="btn btn-danger" :disabled="busy" @click="remove(removing)">确认删除</button>
    </template>
  </EditorDialog>
</template>
<style scoped>
table { width: 100%; border-collapse: collapse; text-align: left; font-size: 12px; line-height: 1.9; }
th { padding: 13px 17px; background: var(--surface-2); color: var(--text-2); white-space: nowrap; }
td { padding: 15px 17px; border-top: 1px solid var(--line); min-width: 85px; max-width: 400px; vertical-align: top; overflow-wrap: anywhere; }
small { display: block; font-size: 10px; color: var(--text-3); margin-top: 4px; }
.answer { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; white-space: pre-wrap; max-width: 400px; }
.actions { display: flex; gap: 7px; flex-wrap: wrap; margin-top: 12px; }
.faq-status { display: inline-flex; border-radius: 99px; border: 1px solid var(--line-strong); padding: 4px 8px; font-size: 10px; color: var(--brand-ink); background: var(--surface-2); }
.confirm-box { text-align: center; padding: 12px 8px 4px; }
.confirm-icon {
  width: 52px; height: 52px; margin: 0 auto 14px; border-radius: 50%;
  background: var(--danger-soft); color: var(--danger); display: grid; place-items: center; font-size: 24px;
}
.confirm-box h4 { margin: 0 0 8px; font-size: 15px; }
.confirm-box p { margin: 0; font-size: 12px; color: var(--text-2); line-height: 1.7; overflow-wrap: anywhere; }
</style>
