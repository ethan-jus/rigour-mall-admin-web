<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { getCatalog, getRoles, orderedRoles, save, type Catalog, type Grant, type Role } from '../api/system'
import { can, reconcile, staff } from '../router'
import { useTask } from '../task'
import CreateRoleDialog from '../views/CreateRoleDialog.vue'
import GrantMatrix from './GrantMatrix.vue'
defineProps<{ roleCounts: Map<string, number | undefined> }>()
const emit = defineEmits<{ changed: [] }>()
const roles = ref<Role[]>([]),
  catalog = ref<Catalog>({ menus: [], capabilities: [] })
const current = ref(''),
  grants = ref<Grant[]>([]),
  creating = ref(false)
const original = computed(() => roles.value.find((r) => r.code === current.value))
const rootRole = computed(() => current.value === 'SUPER_ADMIN')
const writable = computed(() =>
  !!original.value &&
    can('roles.edit') &&
    !rootRole.value &&
    (staff.value?.roles.some((r) => r.code === 'SUPER_ADMIN') ||
      !staff.value?.roles.some((r) => r.code === current.value)),
)
const showSave = computed(() => !!original.value && can('roles.edit'))
const { busy, error, run } = useTask()
const drafts = new Map<string, Grant[]>()
function updateGrants(next: Grant[]) {
  grants.value = next
  drafts.set(current.value, next)
}
function select(r: Role) {
  current.value = r.code
  grants.value = drafts.get(r.code) ?? r.grants.map((g) => ({ ...g }))
  creating.value = false
}
async function load(preferred = current.value) {
  const [items, tree] = await Promise.all([getRoles(), getCatalog()])
  for (const r of items) {
    if (roles.value.find((old) => old.code === r.code)?.version !== r.version) drafts.delete(r.code)
  }
  roles.value = orderedRoles(items)
  catalog.value = tree
  const item =
    items.find((r) => r.code === preferred) || items.find((r) => r.code === 'SUPER_ADMIN') || items[0]
  if (item) select(item)
}
onMounted(() => run(() => load()))
function created(code: string) {
  creating.value = false
  emit('changed')
  void run(() => load(code))
}
function submit() {
  const role = original.value
  if (!writable.value || !role) return
  void run(async () => {
    const key = role.code
    await save('roles', key, {
      name: role.name,
      enabled: role.enabled,
      version: role.version,
      grants: grants.value,
    })
    drafts.delete(key)
    emit('changed')
    await reconcile()
    await load(key)
  }, `角色「${role.name}」权限配置已保存并同步至全部账号`)
}
defineExpose({ rootRole, creating, writable, showSave, busy, submit })
</script>
<template>
  <section class="panel" id="role-permissions">
    <header class="panel-heading">
      <div>
        <span class="eyebrow">ROLE PERMISSION MATRIX</span>
        <h2>角色模块权限配置</h2>
        <p>可新增自定义角色；选择角色后配置当前实际模块，保存后该角色下账号继承相同权限</p>
      </div>
      <div class="right">
        <button v-if="can('roles.create')" class="btn btn-soft btn-sm" :disabled="busy" @click="creating = true">
          新增角色
        </button>
        <button
          v-if="showSave" class="btn btn-primary btn-sm" :disabled="busy || !writable"
          :title="rootRole ? '超级管理员权限受保护，只可查看' : undefined" @click="submit"
        >
          保存权限配置
        </button>
        <button v-if="error && !original" class="btn btn-sm" :disabled="busy" @click="run(() => load())">刷新</button>
      </div>
    </header>
    <div class="role-dialog-body">
      <div class="role-chips">
        <div v-for="r in roles" :key="r.code" class="role-chip-wrap">
          <button
            type="button" :title="r.description || r.name"
            :class="['role-chip', { 'is-active': current === r.code }]"
            :disabled="busy" @click="select(r)"
          >
            {{ r.name }}<template v-if="roleCounts.get(r.code) != null">（{{ roleCounts.get(r.code) }}）</template><small v-if="!r.enabled"> · 停用</small>
          </button>
        </div>
      </div>
      <GrantMatrix
        v-if="original"
        :catalog="catalog"
        :grants="grants"
        :root-role="rootRole"
        :module-grants="original.grants"
        :readonly="!writable || busy"
        @change="updateGrants"
      />
    </div>
  </section>
  <Teleport to="body">
    <CreateRoleDialog
      v-if="creating && can('roles.create')" :roles="roles" @close="creating = false" @created="created"
    />
  </Teleport>
</template>
<style scoped>
.role-dialog-body { padding: 16px 18px; }
</style>
