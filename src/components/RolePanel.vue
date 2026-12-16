<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { getCatalog, getRoles, orderedRoles, remove, save, type Catalog, type Grant, type Role } from '../api/system'
import { can, reconcile, staff } from '../router'
import { useTask } from '../task'
import EditorDialog from './EditorDialog.vue'
import CreateRoleDialog from '../views/CreateRoleDialog.vue'
import GrantMatrix from './GrantMatrix.vue'
const props = defineProps<{ inDialog?: boolean; roleCounts?: Map<string, number | undefined> }>()
const emit = defineEmits<{ changed: [] }>()
const roles = ref<Role[]>([]),
  catalog = ref<Catalog>({ menus: [], capabilities: [] })
const current = ref(''),
  name = ref(''),
  nameMissing = ref(false),
  enabled = ref(true),
  grants = ref<Grant[]>([]),
  creating = ref(false),
  confirming = ref(false)
const original = computed(() => roles.value.find((r) => r.code === current.value))
const rootRole = computed(() => current.value === 'SUPER_ADMIN')
const writable = computed(() =>
  !!original.value &&
    can('roles.edit') &&
    !rootRole.value &&
    (staff.value?.roles.some((r) => r.code === 'SUPER_ADMIN') ||
      !staff.value?.roles.some((r) => r.code === current.value)),
)
const showSave = computed(() => writable.value || (props.inDialog && !!original.value && can('roles.edit')))
const { busy, error, run } = useTask()
const drafts = new Map<string, Grant[]>()
function updateGrants(next: Grant[]) {
  grants.value = next
  if (props.inDialog) drafts.set(current.value, next)
}
function select(r: Role) {
  current.value = r.code
  nameMissing.value = false
  name.value = r.name
  enabled.value = r.enabled
  grants.value = drafts.get(r.code) ?? r.grants.map((g) => ({ ...g }))
  creating.value = false
  confirming.value = false
}
async function load(preferred = current.value) {
  const [items, tree] = await Promise.all([getRoles(), getCatalog()])
  for (const r of items) {
    if (roles.value.find((old) => old.code === r.code)?.version !== r.version) drafts.delete(r.code)
  }
  roles.value = props.inDialog ? orderedRoles(items) : items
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
  if (!writable.value) return
  nameMissing.value = !name.value.trim()
  if (nameMissing.value) return
  void run(async () => {
    const key = current.value
    await save('roles', key, {
      name: name.value.trim(),
      enabled: enabled.value,
      version: original.value?.version,
      grants: grants.value,
    })
    drafts.delete(key)
    emit('changed')
    await reconcile()
    await load(key)
  }, `角色「${name.value.trim()}」权限配置已保存并同步至全部账号`)
}
function destroy() {
  void run(async () => {
    await remove('roles', current.value, original.value!.version)
    confirming.value = false
    await load('')
  }, '自定义角色已删除')
}
defineExpose({ rootRole, creating, writable, showSave, busy, submit })
</script>
<template>
  <section class="panel" id="role-permissions">
    <header class="panel-heading">
      <div>
        <span class="eyebrow">ROLE PERMISSION MATRIX</span>
        <h2>角色模块权限配置</h2>
        <p v-if="inDialog">可新增自定义角色；选择角色后配置当前实际模块，保存后该角色下账号继承相同权限</p>
        <p v-else>选择角色后配置可访问的页面、按钮及数据范围，保存后对该角色下的员工生效。</p>
      </div>
      <div class="right">
        <button v-if="can('roles.create')" class="btn btn-soft btn-sm" :disabled="busy" @click="creating = true">
          新增角色</button
        ><button
          v-if="!inDialog && original && !original.builtin && can('roles.delete')"
          class="btn btn-danger btn-sm"
          @click="confirming = true"
        >
          删除当前角色
        </button>
        <button
          v-if="showSave" class="btn btn-primary btn-sm" :disabled="busy || !writable"
          :title="rootRole ? '超级管理员权限受保护，只可查看' : undefined" @click="submit"
        >
          保存权限配置</button
        ><button v-if="!inDialog || (error && !original)" class="btn btn-sm" :disabled="busy" @click="run(() => load())">刷新</button>
      </div>
    </header>
    <div :class="inDialog ? 'role-dialog-body' : 'pad'">
      <div class="role-chips">
        <div v-for="r in roles" :key="r.code" class="role-chip-wrap">
          <button
            type="button" :title="r.description || r.name"
            :class="['role-chip', { 'is-active': current === r.code }]"
            :disabled="busy" @click="select(r)"
          >
            {{ r.name }}<template v-if="roleCounts?.get(r.code) != null">（{{ roleCounts.get(r.code) }}）</template><small v-if="!r.enabled"> · 停用</small>
          </button>
        </div>
      </div>
      <div v-if="original && !inDialog" class="role-fields">
        <label v-if="!original.builtin" class="field"
        >
          <span>角色名称</span><input v-model="name" :disabled="!writable" maxlength="80" required @input="nameMissing = false" />
          <small v-if="nameMissing" class="field-feedback" role="alert">请填写角色名称</small>
        </label>
        <label v-if="!original.builtin" class="check"
          ><input v-model="enabled" type="checkbox" :disabled="!writable" />启用角色</label
        >
        <p v-if="original.builtin" class="muted">
          {{
            rootRole ? '超级管理员拥有全部已接入页面和操作权限。' : '内置角色，可配置页面、按钮和数据范围。'
          }}
        </p>
      </div>
      <GrantMatrix
        v-if="original"
        :catalog="catalog"
        :grants="grants"
        :root-role="rootRole"
        :module-grants="inDialog ? original.grants : undefined"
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
  <EditorDialog v-if="confirming" title="删除自定义角色" @close="confirming = false"
    ><p>确认删除「{{ name }}」？已分配给员工的角色须先解除分配。</p>
    <div class="form-actions">
      <button class="btn" @click="confirming = false">取消</button
      ><button class="btn btn-danger" :disabled="busy" @click="destroy">确认删除</button>
    </div></EditorDialog
  >
</template>
<style scoped>
.role-dialog-body { padding: 16px 18px; }
</style>
