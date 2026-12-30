<script setup lang="ts">
import BusinessDate from '../components/BusinessDate.vue'
import { onMounted, ref } from 'vue'
import { ApiError, settings, supportWriter, type ServiceSettings } from '../api/support'
import { can } from '../router'
import { useTask } from '../task'

const { busy, run } = useTask()
const form = ref<ServiceSettings>()
const stale = ref(false)
const writer = supportWriter()
async function load() {
  form.value = await settings()
  stale.value = false
}
const refresh = () => run(load)
defineExpose({ refresh })
onMounted(refresh)
function save() {
  const data = form.value
  if (!data) return
  void run(async () => {
    if (!data.nickname.trim() || !data.welcome.trim() || !data.responseNote.trim())
      throw new Error('请填写客服昵称、欢迎语和响应说明')
    if (!data.workStart || !data.workEnd || data.workStart === data.workEnd) throw new Error('请配置有效工作时段')
    try {
      await writer.save(data)
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) stale.value = true
      throw e
    }
    await load()
  }, '客服设置已保存')
}
</script>

<template>
  <section class="panel">
    <div class="panel-heading"><div>
      <span class="eyebrow">SERVICE SETTINGS</span><h2>客服设置</h2><p>欢迎昵称、展示时段和接待状态</p>
    </div></div>
    <form v-if="form" @submit.prevent="save">
      <fieldset :disabled="busy || !can('customerService.settings')">
        <div class="form-grid">
          <div class="form-item"><label for="csNickname">客服昵称</label><input id="csNickname" v-model="form.nickname" maxlength="40"></div>
          <div class="form-item"><label for="csOnline">接待状态</label>
            <select id="csOnline" v-model="form.online"><option :value="false">留言状态 · 待人工受理</option><option :value="true">接待中</option></select>
          </div>
          <div class="form-item"><label for="csWorkStart">服务展示开始时间</label><BusinessDate id="csWorkStart" v-model="form.workStart" type="time" /></div>
          <div class="form-item"><label for="csWorkEnd">服务展示结束时间</label><BusinessDate id="csWorkEnd" v-model="form.workEnd" type="time" /></div>
          <div class="form-item"><label for="csHotline">热线（展示，不自动拨号）</label><input id="csHotline" v-model="form.hotline" maxlength="60"></div>
        </div>
        <div class="form-item"><label for="csWelcome">欢迎语</label><textarea id="csWelcome" v-model="form.welcome" rows="3" maxlength="1000" /></div>
        <div class="form-item"><label for="csResponseNote">响应说明</label><textarea id="csResponseNote" v-model="form.responseNote" rows="3" maxlength="1000" /></div>
        <p v-if="stale" role="alert">客服设置已更新，请刷新后核对再保存，当前输入已保留。</p>
        <p v-else>当前版本 {{ form.version }}，手动接待状态不代表真实客服在线。</p>
        <p>服务时间仅用于展示，不承诺固定响应时间。提交的问题先进入待受理，需人工接单。</p>
        <button v-if="can('customerService.settings')" class="btn btn-primary" :disabled="stale">保存客服设置</button>
      </fieldset>
    </form>
  </section>
</template>

<style scoped>
fieldset { display: grid; gap: 20px; margin: 0; padding: 22px; min-width: 0; border: none; }
.form-item :is(input, select, textarea) { font-size: 13px; }
.form-item textarea { line-height: 1.9; }
fieldset p { margin: 0; font-size: 11px; color: var(--text-3); line-height: 1.9; }
fieldset p[role=alert] { color: var(--danger); }
button { justify-self: end; }
@media(max-width:560px) { .form-grid { grid-template-columns: 1fr; } }
</style>
