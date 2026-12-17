import type { Link } from './api/system'

// 角色权限仍由服务端校验，导航只展示独立页面及其上级目录。
export function navigationMenus(menus: Link[]) {
  const parents = new Map(menus.map(m => [m.id, m.parentId]))
  const visible = new Set<string>()
  for (const menu of menus) {
    if (!menu.path || menu.permissionCode === 'roles' || menu.viewKey === 'Roles') continue
    let id: string | null | undefined = menu.id
    while (id && !visible.has(id)) {
      visible.add(id)
      id = parents.get(id)
    }
  }
  return menus.filter(m => visible.has(m.id))
}

// 旧标签页可能仍引用发布前的哈希文件。首次加载已取过入口，再失败就交给重试页，避免刷新循环。
export function shouldReloadMenu(error: unknown, path: string, current: string, initial: boolean) {
  if (initial || !(error instanceof Error) || !path.startsWith('/')) return false
  const assetFailure = /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|unable to preload css/i
  return assetFailure.test(error.message) && new URL(path, current).origin === new URL(current).origin
}
