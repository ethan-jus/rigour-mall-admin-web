<script setup lang="ts">
import { computed, ref } from 'vue'
import { mutate } from '../api/http'
import { sessionPath } from '../api/system'
import { can, clearSession, router, staff } from '../router'
import { useTask } from '../task'
import PageTitle from '../components/PageTitle.vue'
const old = ref(''),
  fresh = ref(''),
  confirm = ref('')
const { busy, error, run } = useTask()
const valid = computed(
  () =>
    fresh.value.length >= 8 &&
    fresh.value.length <= 20 &&
    /[A-Za-z]/.test(fresh.value) &&
    /\d/.test(fresh.value),
)
const strength = computed(() =>
  !fresh.value
    ? '未输入'
    : !valid.value
      ? '未达到要求'
      : /[A-Z]/.test(fresh.value) && /[^a-z0-9]/i.test(fresh.value)
        ? '强'
        : '中',
)
function reset() {
  old.value = ''
  fresh.value = ''
  confirm.value = ''
  error.value = ''
}
function submit() {
  void run(async () => {
    if (!valid.value) throw new Error('新密码须为 8–20 位，包含字母与数字')
    if (fresh.value !== confirm.value) throw new Error('两次输入的新密码不一致')
    await mutate(sessionPath + 'password', 'POST', { oldPassword: old.value, newPassword: fresh.value })
    reset()
    clearSession()
    await router.replace({ name: 'login', query: { changed: '1' } })
  })
}
</script>
<template>
  <PageTitle
    eyebrow="MODULE 26 · SECURITY"
    description="定期更新登录密码，密码强度与确认一致性在提交时校验。"
  />
  <div class="two-panels">
    <section class="panel">
      <div class="panel-heading">
        <div>
          <span class="eyebrow">ACCOUNT SECURITY</span>
          <h2>修改登录密码</h2>
          <p>建议每 90 天更换一次密码，勿与其他系统重复使用</p>
        </div>
      </div>
      <form class="form-stack pad" @submit.prevent="submit">
        <label class="field"
          ><span>当前登录密码 *</span
          ><input
            v-model="old"
            type="password"
            autocomplete="current-password"
            required
            placeholder="请输入当前密码"
        /></label>
        <label class="field"
          ><span>新密码 *</span
          ><input
            v-model="fresh"
            type="password"
            autocomplete="new-password"
            minlength="8"
            maxlength="20"
            required
            placeholder="8–20 位，包含字母与数字"
          /><small>密码强度 · {{ strength }}</small></label
        >
        <label class="field"
          ><span>确认新密码 *</span
          ><input
            v-model="confirm"
            type="password"
            autocomplete="new-password"
            required
            placeholder="请再次输入新密码"
        /></label>
        <p v-if="error" role="alert" class="error">{{ error }}</p>
        <div class="form-actions">
          <button type="button" class="btn" @click="reset">重置</button
          ><button v-if="can('password.change')" class="btn btn-primary" :disabled="busy">确认修改</button>
        </div>
      </form>
    </section>
    <section class="panel">
      <div class="panel-heading">
        <div>
          <span class="eyebrow">SECURITY TIPS</span>
          <h2>账号安全提示</h2>
        </div>
      </div>
      <div class="pad">
        <div class="timeline">
          <div
            v-for="[label, description] in [
              ['密码长度', '8–20 位字符，包含字母和数字'],
              ['定期更换', '建议每 90 天更新一次登录密码'],
              ['操作留痕', '密码修改会写入系统操作记录'],
              ['登录保护', '连续 5 次错误登录将临时冻结账号 30 分钟'],
            ]"
            :key="label"
            class="timeline-item done"
          >
            <span class="timeline-dot"></span>
            <div class="timeline-copy">
              <strong>{{ label }}</strong
              ><small>{{ description }}</small>
            </div>
          </div>
        </div>
        <p class="inline-note">
          当前登录账号 · {{ staff?.name }}（{{ staff?.username }}）。修改后需重新登录。
        </p>
      </div>
    </section>
  </div>
</template>
