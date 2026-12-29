import type { Capability, Grant, Scope, Session } from '../api/system'

const scopes: Scope[] = ['SELF', 'UNIT', 'ALL']
export const scopeNames = { SELF: '仅本人', UNIT: '所属部门 / 仓库', ALL: '全部数据' }

export function within(scope: Scope, limit?: Scope) {
  return !!limit && scopes.indexOf(scope) <= scopes.indexOf(limit)
}

export function canDelegate(actor: Session | null, grants: Grant[]) {
  return !!actor && (actor.roles.some(r => r.code === 'SUPER_ADMIN') ||
    grants.every(g => within(g.scope, actor.permissions[g.code])))
}

export function grantOptions(item: Capability, actor: Session | null, values: Map<string, Scope>) {
  const limit = actor?.roles.some(r => r.code === 'SUPER_ADMIN') ? 'ALL' : actor?.permissions[item.code]
  return scopes.filter(scope => {
    if (!within(scope, limit) || (item.pageCode && !within(scope, values.get(item.pageCode)))) return false
    switch (item.scopeKind) {
      case 'GLOBAL': return scope === 'ALL'
      case 'PERSONAL': return scope === 'SELF'
      case 'ASSIGNED': return scope !== 'SELF'
      case 'ORG': return true
      default: return false
    }
  })
}
