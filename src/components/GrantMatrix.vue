<script setup lang="ts">
import { computed } from 'vue'
import type { Catalog, Capability, Grant, Scope } from '../api/system'
import { grantOptions, within } from '../views/roleGrants'
import GrantControl from './GrantControl.vue'
import { staff } from '../router'
const props = defineProps<{
  catalog: Catalog
  grants: Grant[]
  readonly?: boolean
  rootRole?: boolean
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
    grouped.get(title)!.push(menu?.title ? { ...c, name: menu.title } : c)
  }
  return [...grouped].filter(([, items]) => items.length)
})
const buttons = computed(() => {
  const result = new Map<string, Capability[]>()
  for (const item of props.catalog.capabilities) {
    if (!item.pageCode) continue
    if (!result.has(item.pageCode)) result.set(item.pageCode, [])
    result.get(item.pageCode)!.push(item)
  }
  return result
})
// 同一角色本次编辑中，撤销页面再勾回时恢复最近的选择，避免恢复已取消的按钮。
const removed = new Map<string, Grant[]>()
function actions(page: Capability) {
  return buttons.value.get(page.code) ?? []
}
function selected(item: Capability) {
  return props.rootRole || values.value.has(item.code)
}
function options(item: Capability) {
  return grantOptions(item, staff.value, values.value)
}
function allSelected(pages: Capability[]) {
  const available = props.readonly ? pages : pages.filter(page => options(page).length)
  return !!props.rootRole || (available.length > 0 && available.every(selected))
}
// 这些页面的批量导入会新增记录，入口同时校验新增权限。
const importsRequiringCreate = new Set(['clubs.import', 'categories.import', 'products.import', 'suppliers.import'])
function unavailableReason(item: Capability) {
  const widestPage = new Map<string, Scope>([[item.pageCode!, 'ALL']])
  return grantOptions(item, staff.value, widestPage).length ? '需扩大页面范围' : '不可转授'
}
function coversActions(item: Capability, scope: Scope) {
  return actions(item).every(button => {
    const assigned = values.value.get(button.code)
    return !assigned || within(assigned, scope)
  })
}
function blockedScopes(page: Capability) {
  return options(page).filter(scope => !coversActions(page, scope))
}
function change(next: Map<string, Scope>) {
  emit('change', [...next].map(([code, scope]) => ({ code, scope })))
}
function toggle(items: Capability[], checked: boolean, restore = true) {
  if (props.readonly || props.rootRole) return
  const next = new Map(values.value)
  for (const item of items) {
    const scope = options(item)[0]
    if (!scope || selected(item) === checked) continue
    if (checked) {
      next.set(item.code, scope)
      if (restore) {
        for (const grant of removed.get(item.code) ?? []) next.set(grant.code, grant.scope)
      }
      removed.delete(item.code)
    } else if (item.pageCode) {
      next.delete(item.code)
    } else {
      const codes = new Set([item.code, ...actions(item).map(c => c.code)])
      removed.set(item.code, props.grants.filter(g => codes.has(g.code)))
      for (const code of codes) next.delete(code)
    }
  }
  change(next)
}
function setScope(item: Capability, scope: Scope) {
  if (props.readonly || props.rootRole || !selected(item) || !options(item).includes(scope) || !coversActions(item, scope)) return
  change(new Map(values.value).set(item.code, scope))
}
</script>
<template>
  <div class="perm-tree">
    <section v-for="[title, pages] in groups" :key="title" class="perm-group">
      <div class="perm-group-head">
        <div class="page-head">
          <strong>{{ title }}</strong>
          <label>
            <input
              type="checkbox" :aria-label="'全选' + title + (title.endsWith('页面') ? '' : '页面')"
              :checked="allSelected(pages)" :indeterminate="pages.some(selected) && !allSelected(pages)"
              :disabled="readonly || rootRole || !pages.some(page => options(page).length)"
              @change="toggle(pages, ($event.target as HTMLInputElement).checked, false)"
            />全选页面
          </label>
        </div>
        <span>按钮权限</span>
      </div>
      <div v-for="page in pages" :key="page.code" class="perm-items">
        <div class="page-grant">
          <GrantControl
            :item="page" :scope="values.get(page.code)" :options="options(page)"
            :readonly="readonly" :root-role="rootRole" :blocked="blockedScopes(page)"
            @toggle="toggle([page], $event)" @scope-change="setScope(page, $event)"
          />
          <small v-if="!readonly && !rootRole && blockedScopes(page).length">
            缩小范围前，请先调整按钮范围
          </small>
          <small v-if="page.code === 'roles' && selected(page) && !rootRole && !values.has('accounts')">
            需勾选系统账号管理才能进入
          </small>
        </div>
        <div class="button-grants" role="group" :aria-label="page.name + '按钮权限'">
          <small v-if="!actions(page).length">无独立按钮权限</small>
          <GrantControl
            v-for="item in actions(page)" :key="item.code"
            :item="item" :scope="values.get(item.code)" :options="options(item)"
            :readonly="readonly" :root-role="rootRole"
            @toggle="toggle([item], $event)" @scope-change="setScope(item, $event)"
          >
            <small v-if="!readonly && !rootRole && selected(page) && !options(item).length">
              {{ unavailableReason(item) }}
            </small>
            <small v-if="importsRequiringCreate.has(item.code) && values.has(item.code) && !values.has(page.code + '.create') && !rootRole">
              批量导入还需新增权限
            </small>
            <small v-if="item.code === 'accounts.create' && !rootRole && values.get(item.code) === 'UNIT'">
              后台新增账号需全部数据权限
            </small>
          </GrantControl>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.perm-tree { display: grid; gap: 12px; font-size: 12px; color: var(--text-2); }
.perm-group { min-width: 0; border: 1px solid var(--line); border-radius: 11px; overflow: hidden; }
.perm-group-head, .perm-items { display: grid; grid-template-columns: 198px minmax(0, 1fr); }
.perm-group-head { background: var(--surface-2); align-items: center; }
.page-head, .perm-group-head > span, .page-grant, .button-grants { padding: 9px 14px; }
.page-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.page-head strong { color: var(--text-1); font-size: 13px; overflow-wrap: anywhere; }
.page-head label { display: flex; align-items: center; gap: 6px; white-space: nowrap; font-size: 11.5px; }
.page-head label:has(:enabled) { cursor: pointer; }
.page-head input { margin: 0; }
.perm-items { border-top: 1px solid var(--line); }
.page-grant { display: grid; align-content: start; gap: 4px; }
.page-grant :deep(label) { font-weight: 600; color: var(--text-1); }
.button-grants, .perm-group-head > span { border-left: 1px solid var(--line); }
.button-grants { display: flex; align-content: start; align-items: center; flex-wrap: wrap; gap: 6px 14px; }
.button-grants :deep(label:has(input:disabled:not(:checked))) { color: var(--text-3); }
small { color: var(--text-3); font-size: 11px; }
@media (max-width: 700px) {
  .perm-group-head, .perm-items { grid-template-columns: clamp(122px, 40%, 198px) minmax(0, 1fr); }
  .page-head { flex-wrap: wrap; }
  .page-head, .perm-group-head > span, .page-grant, .button-grants { padding: 8px; }
  .perm-items :deep(select) { padding-inline: 1px; font-size: 11px; }
}
</style>
