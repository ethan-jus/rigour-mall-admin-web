<script setup lang="ts">
import { ref } from 'vue'
import { ElButton, ElInput } from 'element-plus'
import { categories, type Category, type NewFaq } from '../api/support'

defineProps<{ busy: boolean }>()
const emit = defineEmits<{ cancel: []; save: [draft: NewFaq] }>()
const category = ref<Category>('订单与支付')
const question = ref('')
const answer = ref('')

function save() {
  if (question.value.trim() && answer.value.trim()) {
    emit('save', { question: question.value.trim(), answer: answer.value.trim(), category: category.value })
  }
}
</script>

<template>
  <form class="editor" aria-labelledby="editor-heading" @submit.prevent="save">
    <h2 id="editor-heading">新增常见问题</h2>
    <label for="faq-category">分类</label>
    <select id="faq-category" v-model="category"><option v-for="item in categories" :key="item">{{ item }}</option></select>
    <label for="faq-question">问题</label>
    <ElInput id="faq-question" v-model="question" maxlength="200" required />
    <label for="faq-answer">回答</label>
    <ElInput id="faq-answer" v-model="answer" type="textarea" :rows="4" maxlength="6000" required />
    <div class="form-actions">
      <ElButton native-type="button" :disabled="busy" @click="emit('cancel')">取消</ElButton>
      <ElButton native-type="submit" type="primary" :loading="busy" :disabled="!question.trim() || !answer.trim()">保存并启用</ElButton>
    </div>
  </form>
</template>
