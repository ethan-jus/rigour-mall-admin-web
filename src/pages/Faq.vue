<script setup lang="ts">
import { ref } from 'vue'
import PageTitle from '../components/PageTitle.vue'
import { staff } from '../router'
import SupportFaq from '../views/SupportFaq.vue'
import SupportTickets from '../views/SupportTickets.vue'
import SupportSettings from '../views/SupportSettings.vue'

const tabs = ['工单与会话', '常见问题', '客服设置']
const active = ref(0)
const tickets = ref<InstanceType<typeof SupportTickets>>()
const other = ref<InstanceType<typeof SupportFaq | typeof SupportSettings>>()
function refresh() {
  if (active.value === 0) tickets.value?.refresh()
  else other.value?.refresh()
}
</script>

<template>
  <PageTitle title="客服" eyebrow="CUSTOMER SERVICE" description="受理客户工单、回复会话并维护常见问题和客服设置。" />
  <div class="cs-topbar">
    <div class="cs-tabs">
      <button v-for="(tab, i) in tabs" :key="tab" :aria-pressed="active === i" @click="active = i">{{ tab }}</button>
    </div>
    <div class="cs-tools">
      <label class="field">操作账号
        <select disabled><option>{{ staff?.name }}{{ staff?.roles.length ? ' · ' + staff.roles.map(r => r.name).join('、') : '' }}</option></select>
      </label>
      <button class="btn" @click="refresh">刷新工单</button>
    </div>
  </div>
  <SupportTickets v-show="active === 0" ref="tickets" :active="active === 0" />
  <SupportFaq v-if="active === 1" ref="other" />
  <SupportSettings v-if="active === 2" ref="other" />
</template>

<style scoped>
.cs-topbar, .cs-tabs, .cs-tools, label { display: flex; align-items: center; gap: 9px; }
.cs-topbar { justify-content: space-between; flex-wrap: wrap; gap: 18px; margin-bottom: 20px; }
.cs-tabs { gap: 7px; padding: 5px; background: var(--surface-2); border: 1px solid var(--line); border-radius: 12px; max-width: 100%; overflow: auto; }
.cs-tabs button { border: 0; background: transparent; color: var(--text-2); border-radius: 9px; white-space: nowrap; padding: 11px 19px; font-size: 13px; }
.cs-tabs button[aria-pressed=true] { background: var(--brand); color: white; }
.cs-tools { flex-wrap: wrap; }
.cs-tools label { font-size: 11px; color: var(--text-3); white-space: nowrap; flex-direction: row; }
.cs-tools select { width: 190px; }
@media(max-width:560px) { .cs-tabs button { font-size: 11px; padding: 10px 12px; } }
</style>
