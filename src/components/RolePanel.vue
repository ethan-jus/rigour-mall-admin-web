<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { getCatalog, getRoles, remove, save, type Catalog, type Grant, type Role } from '../api/system'
import { can, reconcile, staff } from '../router'
import { useTask } from '../task'
import EditorDialog from './EditorDialog.vue'
import GrantMatrix from './GrantMatrix.vue'
const roles = ref<Role[]>([]),
  catalog = ref<Catalog>({ menus: [], capabilities: [] })
const current = ref(''),
  name = ref(''),
  code = ref(''),
  enabled = ref(true),
  grants = ref<Grant[]>([]),
  creating = ref(false),
  confirming = ref(false)
const original = computed(() => roles.value.find((r) => r.code === current.value))
const rootRole = computed(() => !creating.value && current.value === 'SUPER_ADMIN')
const writable = computed(() =>
  creating.value
    ? can('roles.create')
    : can('roles.edit') &&
      !rootRole.value &&
      (staff.value?.roles.some((r) => r.code === 'SUPER_ADMIN') ||
        !staff.value?.roles.some((r) => r.code === current.value)),
)
const { busy, error, notice, run } = useTask()
function select(r: Role) {
  error.value = ''
  notice.value = ''
  current.value = r.code
  name.value = r.name
  code.value = r.code
  enabled.value = r.enabled
  grants.value = r.grants.map((g) => ({ ...g }))
  creating.value = false
  confirming.value = false
}
async function load(preferred = current.value) {
  const [items, tree] = await Promise.all([getRoles(), getCatalog()])
  roles.value = items
  catalog.value = tree
  const item =
    items.find((r) => r.code === preferred) || items.find((r) => r.code === 'SUPER_ADMIN') || items[0]
  if (item) select(item)
}
onMounted(() => run(() => load()))
function start() {
  creating.value = true
  confirming.value = false
  code.value = ''
  name.value = ''
  enabled.value = true
  grants.value = catalog.value.capabilities
    .filter((c) => ['overview', 'password', 'password.change'].includes(c.code) && can(c.code))
    .map((c) => ({ code: c.code, scope: 'SELF' }))
  error.value = ''
  notice.value = ''
}
function submit() {
  void run(async () => {
    if (!name.value.trim() || (!code.value.trim() && creating.value)) throw new Error('请填写角色名称与编码')
    const key = code.value.trim().toUpperCase()
    await save('roles', creating.value ? null : current.value, {
      code: key,
      name: name.value.trim(),
      enabled: enabled.value,
      version: creating.value ? 0 : original.value?.version,
      grants: grants.value,
    })
    await reconcile()
    await load(key)
  }, '角色权限已保存')
}
function destroy() {
  void run(async () => {
    await remove('roles', current.value, original.value!.version)
    confirming.value = false
    await load('')
  }, '自定义角色已删除')
}
</script>
<template>
  <section class="panel" id="role-permissions">
    <header class="panel-heading">
      <div>
        <span class="eyebrow">ROLE PERMISSION MATRIX</span>
        <h2>角色模块权限配置</h2>
        <p>选择角色后配置可访问的页面、按钮及数据范围，保存后对该角色下的员工生效。</p>
      </div>
      <div class="right">
        <button v-if="can('roles.create')" class="btn btn-soft btn-sm" :disabled="busy" @click="start">
          新增角色</button
        ><button
          v-if="!creating && original && !original.builtin && can('roles.delete')"
          class="btn btn-danger btn-sm"
          @click="confirming = true"
        >
          删除当前角色
        </button>
        <button v-if="writable" class="btn btn-primary btn-sm" :disabled="busy" @click="submit">
          保存权限配置</button
        ><button v-if="!creating" class="btn btn-sm" :disabled="busy" @click="run(() => load())">刷新</button>
      </div>
    </header>
    <div class="pad">
      <div class="role-chips">
        <button
          v-for="r in roles"
          :key="r.code"
          :class="['role-chip', { 'is-active': !creating && current === r.code }]"
          @click="select(r)"
        >
          {{ r.name }}<small v-if="!r.enabled"> · 停用</small>
        </button>
      </div>
      <p v-if="error && !confirming" role="alert" class="error">{{ error }}</p>
      <p v-if="notice" role="status" class="notice">{{ notice }}</p>
      <div v-if="original || creating" class="role-fields">
        <label v-if="creating" class="field"
          ><span>角色编码</span><input v-model="code" placeholder="例如 CITY_AUDITOR" maxlength="64"
        /></label>
        <label v-if="creating || !original?.builtin" class="field"
          ><span>角色名称</span><input v-model="name" :disabled="!writable" maxlength="80"
        /></label>
        <label v-if="creating || !original?.builtin" class="check"
          ><input v-model="enabled" type="checkbox" :disabled="!writable" />启用角色</label
        >
        <p v-if="original?.builtin && !creating" class="muted">
          {{
            rootRole ? '超级管理员拥有全部已接入页面和操作权限。' : '内置角色，可配置页面、按钮和数据范围。'
          }}
        </p>
        <button v-if="creating && original" class="btn btn-sm" @click="select(original)">取消新增</button>
      </div>
      <GrantMatrix
        v-if="original || creating"
        :catalog="catalog"
        :grants="grants"
        :root-role="rootRole"
        :readonly="!writable || busy"
        @change="grants = $event"
      />
    </div>
  </section>
  <EditorDialog v-if="confirming" title="删除自定义角色" @close="confirming = false"
    ><p>确认删除「{{ name }}」？已分配给员工的角色须先解除分配。</p>
    <p v-if="error" role="alert" class="error">{{ error }}</p>
    <div class="form-actions">
      <button class="btn" @click="confirming = false">取消</button
      ><button class="btn btn-danger" :disabled="busy" @click="destroy">确认删除</button>
    </div></EditorDialog
  >
</template>
