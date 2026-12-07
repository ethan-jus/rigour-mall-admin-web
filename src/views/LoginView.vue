<script setup lang="ts">
import { ref } from 'vue'
import { ElButton, ElInput } from 'element-plus'
import { ApiError, login } from '../api/support'

const emit = defineEmits<{ signedIn: [] }>()
const username = ref('')
const password = ref('')
const error = ref('')
const busy = ref(false)

async function submit() {
  error.value = ''
  busy.value = true
  try {
    await login(username.value.trim(), password.value)
    password.value = ''
    emit('signedIn')
  } catch (cause) {
    error.value = cause instanceof ApiError && cause.status === 401
      ? '账号或密码错误，请重新输入。' : '登录失败，请检查网络后重试。'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main class="login-wrap">
    <section class="login-card" aria-labelledby="login-title">
      <div class="brand"><span class="brand-mark" aria-hidden="true">R</span>瑞盖体育商城</div>
      <div class="login-heading"><p class="eyebrow">运营管理台</p><h1 id="login-title">员工登录</h1></div>
      <form @submit.prevent="submit">
        <label for="staff-id">账号</label>
        <ElInput id="staff-id" v-model="username" autocomplete="username" required placeholder="请输入员工账号" />
        <label for="staff-password">密码</label>
        <ElInput id="staff-password" v-model="password" type="password" show-password autocomplete="current-password" required />
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <ElButton class="sign-in" native-type="submit" type="primary" :loading="busy">登录</ElButton>
      </form>
    </section>
  </main>
</template>
