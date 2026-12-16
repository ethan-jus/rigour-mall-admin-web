<script setup lang="ts">
import { computed, ref } from 'vue'
import { orderedRoles, save, type Role, type RoleRef, type Scope } from '../api/system'
import EditorDialog from '../components/EditorDialog.vue'
import { staff } from '../router'
import { useTask } from '../task'

const props = defineProps<{ roles: Role[] }>()
const emit = defineEmits<{ close: []; created: [code: string] }>()
const { busy, run } = useTask()
const name = ref('')
const description = ref('')
const copyFrom = ref('')
const scopes: Scope[] = ['SELF', 'UNIT', 'ALL']
const sources = computed(() => {
  const actor = staff.value
  if (!actor) return []
  const root = actor.roles.some(r => r.code === 'SUPER_ADMIN')
  return orderedRoles(props.roles).filter(r => r.enabled && r.code !== 'SUPER_ADMIN' &&
    (root || r.grants.every(g => {
      const limit = actor.permissions[g.code]
      return limit && scopes.indexOf(limit) >= scopes.indexOf(g.scope)
    })))
})

function submit() {
  void run(async () => {
    if (!name.value) throw new Error('请填写角色名称')
    if (props.roles.some(r => r.name.toLowerCase() === name.value.toLowerCase()))
      throw new Error('角色名称已存在，请更换')
    const response = await save('roles', null, {
      name: name.value, description: description.value, copyFrom: copyFrom.value || undefined, enabled: true,
    })
    const role: RoleRef = await response.json()
    emit('created', role.code)
  }, `角色「${name.value}」已新增`)
}
</script>

<template>
  <EditorDialog
    class="role-create" size="sm" eyebrow="CREATE ROLE" title="新增角色"
    description="默认从空权限开始；也可复制现有角色，再单独配置当前实际模块。"
    @close="!busy && emit('close')"
  >
    <form id="role-create" class="form-grid cols-1" @submit.prevent="submit">
      <div class="form-item">
        <label for="newRoleName">角色名称<span class="req">*</span></label>
        <input id="newRoleName" v-model.trim="name" maxlength="80" placeholder="如：赛事运营专员" required />
      </div>
      <div class="form-item">
        <label for="newRoleDesc">角色描述</label>
        <textarea id="newRoleDesc" v-model.trim="description" maxlength="500" placeholder="负责模块与职责简述（可不填）"></textarea>
      </div>
      <div class="form-item">
        <label for="newRoleCopy">复制现有角色权限（可选）</label>
        <select id="newRoleCopy" v-model="copyFrom">
          <option value="">不复制（空权限）</option>
          <option v-for="role in sources" :key="role.code" :value="role.code">{{ role.name }}</option>
        </select>
        <span class="hint">不复制时不勾选任何模块，保存后进入新角色权限配置。</span>
      </div>
    </form>
    <template #footer>
      <button class="btn" :disabled="busy" @click="emit('close')">取消</button>
      <button class="btn btn-primary" type="submit" form="role-create" :disabled="busy">保存并配置权限</button>
    </template>
  </EditorDialog>
</template>

<style scoped>
.role-create :deep(.reference-dialog-heading) { font-size: 16px; padding: 18px 22px 15px; }
.hint { font-size: 10.5px; color: var(--text-3); }
</style>
