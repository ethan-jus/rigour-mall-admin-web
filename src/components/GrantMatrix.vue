<script setup lang="ts">
import { computed } from 'vue'
import type { Catalog, Capability, Grant, Scope } from '../api/system'
import { staff } from '../router'
const props = defineProps<{
  catalog: Catalog
  grants: Grant[]
  readonly?: boolean
  rootRole?: boolean
  moduleGrants: Grant[]
}>()
const emit = defineEmits<{ change: [Grant[]] }>()
const values = computed(() => new Map(props.grants.map((g) => [g.code, g.scope])))
const groups = computed(() => {
  const pages = props.catalog.capabilities.filter((c) => !c.pageCode)
  const grouped = new Map<string, Capability[]>()
  const { menus } = props.catalog
  // 菜单接口已按显示顺序返回，权限项的顺序与菜单不同。
  const order = new Map(menus.map((menu, index) => [menu.permissionCode, index]))
  for (const menu of menus) {
    if (menu.parentId == null && !menu.permissionCode) grouped.set(menu.title, [])
  }
  pages.sort((a, b) => (order.get(a.code) ?? menus.length) - (order.get(b.code) ?? menus.length))
  for (const c of pages) {
    const menu = menus.find((m) => m.permissionCode === c.code)
    const title = menus.find((m) => m.id === menu?.parentId)?.title || '其他页面'
    if (!grouped.has(title)) grouped.set(title, [])
    grouped.get(title)!.push(c)
  }
  return [...grouped].filter(([, items]) => items.length)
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
function selected(page: Capability) {
  return props.rootRole || values.value.has(page.code)
}
function toggleModules(pages: Capability[], checked: boolean) {
  if (props.readonly) return
  const next = new Map(values.value)
  for (const page of pages) {
    const scope = allowed(page)[0]
    if (!scope || selected(page) === checked) continue
    const codes = new Set([page.code, ...props.catalog.capabilities.filter(c => c.pageCode === page.code).map(c => c.code)])
    if (checked) {
      // 新勾选只授予页面的最小范围。撤销后重新勾选时恢复原有范围及按钮。
      next.set(page.code, scope)
      for (const grant of props.moduleGrants) {
        if (codes.has(grant.code)) next.set(grant.code, grant.scope)
      }
    } else {
      for (const code of codes) next.delete(code)
    }
  }
  emit('change', [...next].map(([code, scope]) => ({ code, scope })))
}
</script>
<template>
  <div class="perm-tree">
    <section v-for="[title, pages] in groups" :key="title" class="perm-group">
      <div class="perm-group-head">
        <input
          type="checkbox" class="chk" :aria-label="'全选' + title"
          :checked="pages.every(selected)" :indeterminate="pages.some(selected) && !pages.every(selected)"
          :disabled="readonly || !pages.some(page => allowed(page).length)"
          @change="toggleModules(pages, ($event.target as HTMLInputElement).checked)"
        />
        {{ title }}
      </div>
      <div class="perm-items">
        <label v-for="page in pages" :key="page.code">
          <input
            type="checkbox" :checked="selected(page)" :disabled="readonly || !allowed(page).length"
            @change="toggleModules([page], ($event.target as HTMLInputElement).checked)"
          />{{ page.name }}
        </label>
      </div>
    </section>
  </div>
</template>
