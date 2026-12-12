<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { listFaqs, createFaq, setVisibility, type Faq, type NewFaq } from '../api/support'
import { can } from '../router'
import { useTask } from '../task'
import PageTitle from '../components/PageTitle.vue'
import EditorDialog from '../components/EditorDialog.vue'
import FaqEditor from '../views/FaqEditor.vue'
const rows = ref<Faq[]>([]),
  editing = ref(false)
const { busy, error, notice, run } = useTask()
async function load() {
  rows.value = await listFaqs()
}
onMounted(() => run(load))
function save(draft: NewFaq) {
  void run(async () => {
    await createFaq(draft)
    editing.value = false
    await load()
  }, '常见问题已启用')
}
function toggle(f: Faq) {
  void run(async () => {
    await setVisibility(f)
    await load()
  }, '状态已更新')
}
</script>
<template>
  <PageTitle eyebrow="CUSTOMER SERVICE" description="维护小程序帮助中心的常见问题与回答。" />
  <section class="panel">
    <div class="panel-heading">
      <h2>常见问题</h2>
      <div class="right">
        <button class="btn" @click="run(load)">刷新</button
        ><button v-if="can('customerService.create')" class="btn btn-primary" @click="editing = true">
          新增常见问题
        </button>
      </div>
    </div>
    <p v-if="error && !editing" class="error" role="alert">{{ error }}</p>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>分类</th>
            <th>问题</th>
            <th>回答</th>
            <th>状态</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in rows" :key="r.id">
            <td>{{ r.category }}</td>
            <td>
              <b>{{ r.question }}</b>
            </td>
            <td class="wrap-text">{{ r.answer }}</td>
            <td>{{ r.enabled ? '启用' : '停用' }}</td>
            <td>
              <button
                v-if="can('customerService.visibility')"
                class="op-btn"
                :disabled="busy"
                @click="toggle(r)"
              >
                {{ r.enabled ? '停用' : '启用' }}
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="!rows.length && !busy && !error" class="empty-state">暂无常见问题</p>
  </section>
  <EditorDialog v-if="editing" title="新增常见问题" @close="editing = false"
    ><p v-if="error" role="alert" class="error">{{ error }}</p>
    <FaqEditor :busy="busy" @cancel="editing = false" @save="save"
  /></EditorDialog>
</template>
