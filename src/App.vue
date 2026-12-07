<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ElButton } from 'element-plus'
import { ApiError, createFaq, listFaqs, logout, setVisibility, type Faq, type NewFaq } from './api/support'
import LoginView from './views/LoginView.vue'
import FaqEditor from './views/FaqEditor.vue'

const screen = ref<'loading' | 'login' | 'staff' | 'unavailable'>('loading')
const faqs = ref<Faq[]>([])
const editing = ref(false)
const busy = ref(false)
const error = ref('')
const notice = ref('')

function showLogin() {
  faqs.value = []
  editing.value = false
  error.value = ''
  notice.value = ''
  screen.value = 'login'
}

async function refresh() {
  faqs.value = await listFaqs()
  screen.value = 'staff'
}

async function openStaff() {
  screen.value = 'loading'
  error.value = ''
  try {
    await refresh()
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 401) showLogin()
    else screen.value = 'unavailable'
  }
}

async function action(work: () => Promise<void>) {
  busy.value = true
  error.value = notice.value = ''
  try {
    await work()
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 401) {
      showLogin()
    } else if (cause instanceof ApiError && cause.status === 409) {
      error.value = '另一位同事已更新这条记录，请刷新列表后再操作。'
    } else {
      error.value = '请求未完成，请刷新列表核对当前状态。'
    }
  } finally {
    busy.value = false
  }
}

function save(draft: NewFaq) {
  return action(async () => {
    await createFaq(draft)
    editing.value = false
    await refresh()
    notice.value = '问题已保存并启用。'
  })
}

function toggle(faq: Faq) {
  return action(async () => {
    await setVisibility(faq)
    await refresh()
    notice.value = faq.enabled ? '问题已停用。' : '问题已启用。'
  })
}

function signOut() {
  return action(async () => { await logout(); showLogin() })
}

onMounted(openStaff)
</script>

<template>
  <LoginView v-if="screen === 'login'" @signed-in="openStaff" />
  <main v-else-if="screen !== 'staff'" class="connection" aria-live="polite">
    <span v-if="screen === 'loading'">正在连接管理后台…</span>
    <template v-else><h1>暂时无法连接服务</h1><ElButton @click="openStaff">重新连接</ElButton></template>
  </main>
  <template v-else>
    <header class="topbar">
      <div class="brand"><span class="brand-mark" aria-hidden="true">R</span>瑞盖体育商城<span class="product-name">运营管理台</span></div>
      <button class="text-button" :disabled="busy" @click="signOut">退出登录</button>
    </header>
    <main class="workspace">
      <p class="eyebrow">客户服务 / 知识库</p>
      <div class="page-heading">
        <h1>常见问题</h1>
        <ElButton v-if="!editing" type="primary" :disabled="busy" @click="editing = true">新增问题</ElButton>
      </div>
      <p class="subtext">启用的问题会展示在客户服务页。停用后，客户将无法查看该问答。</p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-if="notice" class="notice" role="status">{{ notice }}</p>
      <FaqEditor v-if="editing" :busy="busy" @save="save" @cancel="editing = false" />
      <section class="directory" aria-labelledby="list-title">
        <div class="list-heading">
          <h2 id="list-title">问题列表 <span class="count">{{ faqs.length }}</span></h2>
          <button class="text-button" :disabled="busy" @click="action(refresh)">刷新列表</button>
        </div>
        <p v-if="!faqs.length" class="empty">暂无常见问题</p>
        <article v-for="faq in faqs" :key="faq.id" class="faq">
          <div class="faq-content">
            <div class="meta">{{ faq.category }}<span :class="['status', { enabled: faq.enabled }]">{{ faq.enabled ? '已启用' : '已停用' }}</span></div>
            <h3>{{ faq.question }}</h3><p class="answer">{{ faq.answer }}</p>
          </div>
          <button class="text-button" :disabled="busy" @click="toggle(faq)">{{ faq.enabled ? '停用' : '启用' }}</button>
        </article>
      </section>
    </main>
  </template>
</template>
