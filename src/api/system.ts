import { read, mutate, query } from './http.ts'
export type Scope = 'SELF' | 'UNIT' | 'ALL'
export interface RoleRef {
  code: string
  name: string
}
const roleOrder = ['SUPER_ADMIN', 'OPERATIONS', 'FINANCE', 'WAREHOUSE', 'SALES', 'SUPPORT']
export function orderedRoles<T extends RoleRef>(roles: T[]) {
  const rank = (role: T) => {
    const index = roleOrder.indexOf(role.code)
    return index === -1 ? roleOrder.length : index
  }
  return [...roles].sort((a, b) => rank(a) - rank(b))
}
export interface Unit {
  id: string
  name: string
  kind: 'DEPARTMENT' | 'WAREHOUSE'
}
export interface Grant {
  code: string
  scope: Scope
}
export interface Role extends RoleRef {
  description?: string | null
  builtin: boolean
  enabled: boolean
  version: number
  grants: Grant[]
}
export interface Link {
  id: string
  parentId: string | null
  title: string
  icon: string
  path: string | null
  viewKey: string | null
  permissionCode: string | null
  resourceId: string | null
}
export interface Session {
  username: string
  name: string
  roles: RoleRef[]
  permissions: Record<string, Scope>
  menus: Link[]
}
export interface Menu {
  id: string
  parentId: string | null
  title: string
  icon: string
  permissionCode: string | null
  routePath: string | null
  sortOrder: number
  enabled: boolean
  sourceType: string
  version: number
}
export interface Capability {
  code: string
  name: string
  pageCode: string | null
  viewKey: string | null
  sortOrder: number
  scopeKind: string
}
export interface Catalog {
  menus: Menu[]
  capabilities: Capability[]
}
export interface Account {
  id: string
  username: string
  name: string
  phone: string
  roles: RoleRef[]
  units: Unit[]
  enabled: boolean
  version: number
  createdAt: string
  lastLogin: string | null
  actions: string[]
}
export interface AccountForm {
  name: string
  username: string
  phone: string
  password?: string
  enabled: boolean
  roles: string[]
}
export interface Options {
  roles: RoleRef[]
  filterRoles: (RoleRef & { accountCount?: number })[]
  units: Unit[]
}
export interface Audit {
  id: number
  actorName: string
  roles: string
  area: string
  actionName: string
  target: string
  result: string
  ip: string
  occurredAt: string
  details?: string
}
export interface Page<T> {
  items: T[]
  total: number
  page: number
  size: number
}
export const system = '/api/admin/v1/system/'
export const sessionPath = '/api/admin/v1/session/'
export const getGrantCatalog = () => read<Catalog>(system + 'menu-catalog')
export async function getCatalog(): Promise<Catalog> {
  // 角色授权入口在账号页面内，菜单管理不提供独立角色页。
  const { menus, capabilities } = await getGrantCatalog()
  return {
    menus: menus.filter(m => m.permissionCode !== 'roles'),
    capabilities: capabilities.filter(c => c.code !== 'roles' && c.pageCode !== 'roles'),
  }
}
export const getRoles = () => read<Role[]>(system + 'roles')
export const getOptions = () => read<Options>(system + 'account-options')
export const getAccounts = (p: Record<string, string | number>) =>
  read<Page<Account>>(system + 'accounts?' + query(p))
export const save = (resource: string, id: string | null, body: unknown) =>
  mutate(system + resource + (id ? '/' + encodeURIComponent(id) : ''), id ? 'PUT' : 'POST', body)
export const remove = (resource: string, id: string, version: number) =>
  mutate(system + resource + '/' + encodeURIComponent(id) + '?version=' + version, 'DELETE')
const businessTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})
export const when = (stamp?: string | null) => (stamp ? businessTime.format(new Date(stamp + 'Z')) : '—')
