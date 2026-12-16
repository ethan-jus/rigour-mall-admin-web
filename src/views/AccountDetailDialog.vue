<script setup lang="ts">
import { computed } from 'vue'
import { when, type Account } from '../api/system'
import EditorDialog from '../components/EditorDialog.vue'
import { staff } from '../router'

const props = defineProps<{ account: Account; status: string }>()
const emit = defineEmits<{ close: []; edit: []; reset: [] }>()
const fields = computed(() => [
  ['记录 ID', props.account.id],
  ['姓名', props.account.name],
  ['登录账号', props.account.username],
  ['角色', props.account.roles.map(r => r.name).join('、')],
  ['手机号', props.account.phone],
  ['状态', props.status],
  ['最后登录', when(props.account.lastLogin).slice(0, 16)],
  ['创建时间', when(props.account.createdAt).slice(0, 16)],
])
</script>

<template>
  <EditorDialog
    class="account-detail" size="lg" eyebrow="RECORD DETAIL · 系统账号管理"
    :title="'查看 · ' + account.name" @close="emit('close')"
  >
    <dl class="detail-grid">
      <div v-for="[label, value] in fields" :key="label" class="detail-cell">
        <dt>{{ label }}</dt>
        <dd>{{ value || '—' }}</dd>
      </div>
    </dl>
    <template #footer>
      <div class="hint">
        <span>记录 ID：{{ account.id }}</span>
        <slot />
        <button v-if="account.username !== staff?.username && account.actions.includes('accounts.reset')"
          class="op-btn" @click="emit('reset')">重置密码</button>
      </div>
      <button class="btn" @click="emit('close')">关闭</button>
      <button v-if="account.username !== staff?.username && account.actions.includes('accounts.edit')"
        class="btn btn-primary" @click="emit('edit')">编辑该记录</button>
    </template>
  </EditorDialog>
</template>

<style scoped>
.account-detail :deep(.reference-dialog-heading) { font-size: 16px; padding: 18px 22px 15px; }
.detail-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin: 0 0 18px;
  gap: 1px;
  border: 1px solid var(--line);
  border-radius: 12px;
  overflow: hidden;
  background: var(--line);
}
.detail-cell { background: var(--surface); padding: 12px 14px; }
.detail-cell:nth-child(4) { grid-column: span 2; }
dt { font-size: 10.5px; color: var(--text-3); }
dd { margin: 5px 0 0; font-size: 13px; font-weight: 700; word-break: break-all; }
.hint { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-right: auto; font-size: 11px; color: var(--text-3); }
@media (max-width: 620px) {
  .detail-grid { grid-template-columns: 1fr; }
  .detail-cell:nth-child(4) { grid-column: auto; }
}
</style>
