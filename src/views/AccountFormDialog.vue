<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DictOption } from '../api/dicts'
import { hasGlobalPermission } from '../router'
import { orderedRoles, type Account, type AccountForm, type Options } from '../api/system'
import EditorDialog from '../components/EditorDialog.vue'

const props = defineProps<{
  account?: Account
  options: Options
  statuses: DictOption[]
  busy: boolean
}>()
const emit = defineEmits<{
  close: []
  save: [account: AccountForm]
}>()
const roles = computed(() => {
  const available = props.options.roles
  const assigned = props.account?.roles.filter(r => !available.some(a => a.code === r.code)) ?? []
  return orderedRoles([...available, ...assigned])
})
const name = ref(props.account?.name ?? '')
const username = ref(props.account?.username ?? '')
const phone = ref(props.account?.phone ?? '')
const password = ref('')
const status = ref(props.account?.enabled === false ? 'DISABLED' : 'ENABLED')
const canSetStatus = computed(() => props.account
  ? props.account.actions.includes('accounts.status')
  : hasGlobalPermission('accounts.status'))
const selected = ref(props.account?.roles.map(r => r.code) ?? [])
const selectedNames = computed(() => roles.value.filter(r => selected.value.includes(r.code)).map(r => r.name).join('、'))
const roleButton = ref<HTMLButtonElement>()
const roleMissing = ref(false)

function positionOptions(event: Event) {
  if ((event as ToggleEvent).newState === 'closed') return
  const box = roleButton.value!.getBoundingClientRect()
  const panel = event.currentTarget as HTMLElement
  const above = window.innerHeight - box.bottom < 200 && box.top > window.innerHeight - box.bottom
  panel.style.width = box.width + 'px'
  panel.style.left = box.left + 'px'
  panel.style.top = above ? 'auto' : box.bottom + 4 + 'px'
  panel.style.bottom = above ? window.innerHeight - box.top + 4 + 'px' : 'auto'
}

function submit() {
  if (props.busy || props.statuses.length !== 2 || !props.statuses.some(item => item.code === status.value)) return
  if (!selected.value.length) {
    roleMissing.value = true
    roleButton.value?.focus()
    return
  }
  emit('save', {
    name: name.value, username: username.value, phone: phone.value,
    ...(!props.account && { password: password.value }),
    roles: selected.value, enabled: status.value === 'ENABLED',
  })
}
</script>

<template>
  <EditorDialog
    class="account-editor" size="lg"
    :eyebrow="account ? 'EDIT RECORD' : 'CREATE RECORD'"
    :title="account ? '编辑 · 系统账号管理' : '新增 · 系统账号管理'"
    :description="account ? '修改后点击「保存修改」，列表即时更新。' : '带 * 为必填项；标注「自动生成」的字段由后台写入，无需录入。'"
    @close="!busy && emit('close')"
  >
    <form id="account-form" @invalid.capture="roleMissing = !selected.length" @submit.prevent="submit">
      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no">1</span>
          <h4>系统账号管理信息</h4>
        </div>
        <div class="form-grid">
          <div class="form-item">
            <label for="account-name">姓名<span class="req">*</span></label>
            <input id="account-name" v-model.trim="name" required maxlength="80" />
          </div>
          <div class="form-item">
            <label for="account-username">登录账号<span class="req">*</span></label>
            <input id="account-username" v-model.trim="username" required minlength="2" maxlength="80" autocomplete="off" />
          </div>
          <div class="form-item">
            <label for="account-role">
              角色<span class="req">*</span>
            </label>
            <button
              id="account-role" ref="roleButton" type="button" popovertarget="account-roles"
              :class="{ placeholder: !selected.length }" :title="selectedNames"
              :aria-invalid="roleMissing && !selected.length"
              :aria-errormessage="roleMissing && !selected.length ? 'account-role-error' : undefined"
            >{{ selectedNames || '请选择角色' }}</button>
            <small v-if="roleMissing && !selected.length" id="account-role-error" class="field-feedback" role="alert">请至少选择一个角色</small>
            <div id="account-roles" popover role="group" aria-label="可选角色" @beforetoggle="positionOptions">
              <label v-for="r in roles" :key="r.code">
                <input v-model="selected" type="checkbox" :value="r.code" />{{ r.name }}
              </label>
            </div>
          </div>
          <div class="form-item">
            <label for="account-phone">手机号<span class="req">*</span></label>
            <input id="account-phone" v-model.trim="phone" type="tel" required minlength="5" maxlength="24" />
          </div>
          <div v-if="!account" class="form-item">
            <label for="account-password">初始密码<span class="req">*</span></label>
            <input
              id="account-password" v-model="password" type="password" autocomplete="new-password"
              placeholder="8–20 位，包含字母与数字" minlength="8" maxlength="20" required
              pattern="(?=.*[a-zA-Z])(?=.*[0-9]).{8,20}" title="8–20 位，包含字母与数字"
            />
          </div>
          <div class="form-item">
            <label for="account-status">状态<span class="req">*</span></label>
            <div class="status-field">
              <select id="account-status" v-model="status" required :disabled="!canSetStatus || statuses.length !== 2">
                <option v-if="statuses.length !== 2" :value="status" disabled>{{ busy ? '加载中…' : '状态暂不可用' }}</option>
                <template v-else>
                  <option v-for="item in statuses" :key="item.code" :value="item.code">{{ item.label }}</option>
                </template>
              </select>
            </div>
          </div>
        </div>
      </section>
    </form>
    <template #footer>
      <span class="hint">{{ account ? '记录 ID：' + account.id : '保存后自动写入列表第一行' }}</span>
      <button class="btn" :disabled="busy" @click="emit('close')">取消</button>
      <button class="btn btn-primary" type="submit" form="account-form" :disabled="busy || statuses.length !== 2">
        {{ account ? '保存修改' : '保存' }}
      </button>
    </template>
  </EditorDialog>
</template>

<style scoped>
.account-editor :deep(.reference-dialog-heading) { font-size: 16px; padding: 18px 22px 15px; }
#account-form .form-section { margin-bottom: 20px; }
.status-field { position: relative; }
#account-status { appearance: none; cursor: pointer; }
#account-status:disabled { color: var(--text-3); cursor: not-allowed; }
#account-role, #account-status {
  position: relative;
  min-width: 0;
  height: 35px;
  padding: 0 32px 0 11px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: var(--surface-2);
  color: var(--text-1);
  text-align: left;
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
#account-role::after, .status-field::after {
  pointer-events: none;
  content: '';
  position: absolute;
  right: 13px;
  top: 12px;
  width: 5px;
  height: 5px;
  border: solid var(--text-2);
  border-width: 0 1.5px 1.5px 0;
  transform: rotate(45deg);
}
#account-role.placeholder { color: var(--text-3); }
#account-role:hover, #account-status:enabled:hover { border-color: var(--line-strong); }
#account-role:focus-visible, #account-role:has(+ :popover-open), #account-status:focus {
  outline: none;
  border-color: var(--brand-2);
  box-shadow: 0 0 0 3px var(--brand-soft);
}
#account-role:has(+ :popover-open)::after, .status-field:has(select:open)::after {
  top: 15px;
  border-color: var(--brand);
  transform: rotate(225deg);
}
@supports (appearance: base-select) {
  #account-status, #account-status::picker(select) { appearance: base-select; }
  #account-status { align-items: center; }
  #account-status::picker-icon { display: none; }
  #account-status::picker(select) {
    position-area: bottom span-right;
    position-try-order: normal;
    position-try-fallbacks: flip-block;
    margin-block: 4px;
    padding: 5px;
    border: 1px solid var(--line-strong);
    border-radius: 11px;
    background: var(--surface);
    color: var(--text-2);
    box-shadow: var(--shadow);
    font-size: 12px;
  }
  #account-status option::checkmark { order: 1; margin-left: auto; }
}
#account-roles {
  margin: 0;
  max-height: min(192px, 40dvh);
  overflow: auto;
  overscroll-behavior: contain;
  padding: 5px;
  border: 1px solid var(--line-strong);
  border-radius: 11px;
  background: var(--surface);
  color: var(--text-2);
  box-shadow: var(--shadow);
  font-size: 12px;
}
#account-roles label, #account-status option {
  display: flex;
  align-items: center;
  gap: 9px;
  min-height: 30px;
  padding: 4px 9px;
  border-block: 1px solid transparent;
  border-radius: 7px;
  background-clip: padding-box;
  cursor: pointer;
  overflow-wrap: anywhere;
}
#account-roles label:hover, #account-status option:hover { background-color: var(--surface-hover); }
#account-roles label:has(:checked), #account-status option:checked {
  background-color: var(--brand-soft);
  color: var(--brand-ink);
  font-weight: 600;
}
#account-roles input {
  appearance: none;
  flex: 0 0 14px;
  height: 14px;
  margin: 0;
  padding: 0;
  border: 1px solid color-mix(in srgb, var(--line-strong) 75%, var(--text-3));
  border-radius: 4px;
  background: var(--surface-2);
  box-shadow: none;
  cursor: pointer;
}
#account-roles label:hover input { border-color: var(--brand-2); }
#account-roles input:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
#account-roles input:checked { border-color: transparent; background: var(--brand-grad) border-box; }
#account-roles input:checked::after {
  content: '';
  display: block;
  width: 3px;
  height: 7px;
  margin: 1px auto;
  border: solid white;
  border-width: 0 2px 2px 0;
  transform: rotate(45deg);
}
.hint { margin-right: auto; font-size: 11px; color: var(--text-3); }
@media (max-width: 620px) {
  .form-grid { grid-template-columns: 1fr; }
}
</style>
