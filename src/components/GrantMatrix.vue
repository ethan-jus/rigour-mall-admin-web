<script setup lang="ts">
import { computed } from 'vue'
import { scopeNames, type Catalog, type Capability, type Grant, type Scope } from '../api/system'
import { staff } from '../router'
const props = defineProps<{ catalog: Catalog; grants: Grant[]; readonly?: boolean; rootRole?: boolean }>()
const emit = defineEmits<{ change: [Grant[]] }>()
const values = computed(() => new Map(props.grants.map((g) => [g.code, g.scope])))
const groups = computed(() => {
  const pages = props.catalog.capabilities.filter((c) => !c.pageCode)
  const grouped = new Map<string, Capability[]>()
  for (const c of pages) {
    const menu = props.catalog.menus.find((m) => m.permissionCode === c.code)
    const title = props.catalog.menus.find((m) => m.id === menu?.parentId)?.title || '其他页面'
    if (!grouped.has(title)) grouped.set(title, [])
    grouped.get(title)!.push(c)
  }
  return [...grouped]
})
const scopes: Scope[] = ['SELF', 'UNIT', 'ALL']
function allowed(c: Capability) {
  const base: Scope[] =
    c.scopeKind === 'GLOBAL'
      ? ['ALL']
      : c.scopeKind === 'PERSONAL'
        ? ['SELF']
        : c.scopeKind === 'ASSIGNED'
          ? ['UNIT', 'ALL']
          : scopes
  const root = staff.value?.roles.some((r) => r.code === 'SUPER_ADMIN')
  const ceiling = root ? 'ALL' : staff.value?.permissions[c.code]
  return base.filter((s) => ceiling && scopes.indexOf(s) <= scopes.indexOf(ceiling))
}
function set(c: Capability, scope: Scope | null) {
  const next = new Map(values.value)
  if (scope) {
    next.set(c.code, scope)
    if (
      c.pageCode &&
      (!next.has(c.pageCode) || scopes.indexOf(scope) > scopes.indexOf(next.get(c.pageCode)!))
    )
      next.set(c.pageCode, scope)
  } else next.delete(c.code)
  if (!c.pageCode)
    for (const child of props.catalog.capabilities.filter((k) => k.pageCode === c.code && next.has(k.code))) {
      if (!scope) next.delete(child.code)
      else if (scopes.indexOf(next.get(child.code)!) > scopes.indexOf(scope)) {
        const options = allowed(child).filter((s) => scopes.indexOf(s) <= scopes.indexOf(scope))
        if (options.length) next.set(child.code, options[options.length - 1]!)
        else next.delete(child.code)
      }
    }
  emit(
    'change',
    [...next].map(([code, scope]) => ({ code, scope })),
  )
}
function toggle(c: Capability, checked: boolean) {
  set(c, checked ? allowed(c)[0] || null : null)
}
</script>
<template>
  <div class="perm-tree">
    <section v-for="[title, pages] in groups" :key="title" class="perm-group">
      <div class="perm-group-head">{{ title }}</div>
      <div v-for="page in pages" :key="page.code" class="grant-page">
        <p v-if="page.code === 'hawkClubs'" class="inline-note">
          菜单启用后，全体后台员工均可查看台球俱乐部及设备。查看个人记录需另授「用户状态」权限，导出需单独授权。
        </p>
        <div
          v-for="cap in [page, ...catalog.capabilities.filter((c) => c.pageCode === page.code)]"
          :key="cap.code"
          :class="['grant-row', { 'grant-action': !!cap.pageCode }]"
        >
          <label
            ><input
              type="checkbox"
              :checked="rootRole || values.has(cap.code)"
              :disabled="readonly || !allowed(cap).length"
              @change="toggle(cap, ($event.target as HTMLInputElement).checked)"
            />{{ cap.name }}</label
          >
          <small v-if="!cap.pageCode && !cap.viewKey" class="muted">待接入</small>
          <select
            v-if="!rootRole && values.has(cap.code)"
            :aria-label="cap.name + '数据范围'"
            :value="values.get(cap.code)"
            :disabled="readonly || allowed(cap).length < 2"
            @change="set(cap, ($event.target as HTMLSelectElement).value as Scope)"
          >
            <option v-for="s in [...new Set([...allowed(cap), values.get(cap.code)!])]" :key="s" :value="s">
              {{ scopeNames[s] }}
            </option>
          </select>
        </div>
      </div>
    </section>
  </div>
</template>
