<script setup lang="ts">
import { reactive } from 'vue'
import EditorDialog from '../components/EditorDialog.vue'
import { categories, type Faq, type NewFaq } from '../api/support'

const props = defineProps<{ item?: Faq; busy: boolean; canToggle: boolean }>()
const emit = defineEmits<{ cancel: []; save: [draft: NewFaq] }>()
const draft = reactive<NewFaq>({
  question: props.item?.question ?? '', category: props.item?.category ?? categories[0],
  answer: props.item?.answer ?? '', enabled: props.item?.enabled ?? true, shortcut: props.item?.shortcut ?? false,
})
function save() {
  if (draft.question.trim() && draft.answer.trim()) {
    emit('save', { ...draft, question: draft.question.trim(), answer: draft.answer.trim() })
  }
}
</script>
<template>
  <EditorDialog size="lg" eyebrow="CUSTOMER FAQ" :title="item ? '编辑常见问题' : '新增常见问题'" @close="!busy && emit('cancel')">
    <form id="faq-editor" @submit.prevent="save">
      <div class="form-item">
        <label for="faq-question">问题</label><input id="faq-question" v-model="draft.question" maxlength="200" required />
      </div>
      <div class="form-item">
        <label for="faq-category">分类</label>
        <select id="faq-category" v-model="draft.category"><option v-for="c in categories" :key="c">{{ c }}</option></select>
      </div>
      <div class="form-item">
        <label for="faq-answer">回答</label><textarea id="faq-answer" v-model="draft.answer" rows="7" maxlength="6000" required />
      </div>
      <div class="flags">
        <label><input v-model="draft.enabled" type="checkbox" :disabled="!!item && !canToggle" />启用</label>
        <label><input v-model="draft.shortcut" type="checkbox" />设为快捷（启用快捷最多3个）</label>
      </div>
      <p>文字安全显示，不提供任意HTML。示例政策请按实际业务核对后修改。</p>
    </form>
    <template #footer>
      <button class="btn" :disabled="busy" @click="emit('cancel')">取消</button>
      <button class="btn btn-primary" form="faq-editor" type="submit" :disabled="busy || !draft.question.trim() || !draft.answer.trim()">保存问题</button>
    </template>
  </EditorDialog>
</template>
<style scoped>
form { display: grid; gap: 19px; }
.form-item textarea, .form-item input, .form-item select { font: inherit; font-size: 13px; line-height: 1.9; }
.flags { display: flex; gap: 8px; flex-wrap: wrap; }
.flags label { display: flex; align-items: center; gap: 5px; border: 1px solid var(--line); border-radius: 7px; padding: 8px; font-size: 11px; }
.flags input { width: 14px; height: 14px; accent-color: var(--brand); }
p { font-size: 11px; color: var(--text-3); line-height: 1.9; margin: 0; }
</style>
