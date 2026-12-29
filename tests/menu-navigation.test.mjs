import assert from 'node:assert/strict'
import test from 'node:test'
import { navigationMenus, shouldReloadMenu } from '../src/menu-navigation.ts'

const url = 'https://mall.test/modules/users?club=1#details'
const failure = new TypeError('Failed to fetch dynamically imported module: https://mall.test/assets/Users-old.js')

test('菜单脚本或样式失效时可重新获取同源目标页', () => {
  for (const error of [failure, new Error('Importing a module script failed.'),
    new Error('error loading dynamically imported module: /assets/x.js'), new Error('Unable to preload CSS for /assets/users.css')]) {
    assert.equal(shouldReloadMenu(error, '/modules/users?club=1#details', url, false), true)
  }
})

test('首次打开失败时停止重载，普通业务错误与站外地址不触发重载', () => {
  assert.equal(shouldReloadMenu(failure, '/modules/users', url, true), false)
  assert.equal(shouldReloadMenu(new Error('接口错误'), '/modules/users', url, false), false)
  for (const path of ['//outside.test/', '/\\outside.test/', 'https://outside.test', 'javascript:alert(1)']) {
    assert.equal(shouldReloadMenu(failure, path, url, false), false)
  }
})

test('独立角色入口和别名不参与导航，保留账号入口并去掉空目录', () => {
  const system = { id: '1', parentId: null }
  const account = { id: '2', parentId: '1', permissionCode: 'accounts', path: '/users', viewKey: 'Accounts' }
  const role = { id: '3', parentId: '1', permissionCode: 'roles', path: '/system/roles', viewKey: 'Roles' }
  const alias = { ...role, id: '4', path: '/other', parentId: '5' }
  const group = { id: '5', parentId: '1' }
  assert.deepEqual(navigationMenus([system, role, account, group, alias]), [system, account])
  assert.deepEqual(navigationMenus([system, group, alias]), [])
})

test('菜单管理隐藏独立角色页，权限配置保留角色及其按钮', async t => {
  const { getCatalog, getGrantCatalog } = await import('../src/api/system.ts')
  const menus = [{ permissionCode: 'accounts' }, { permissionCode: 'roles' }]
  const capabilities = [
    { code: 'accounts' }, { code: 'accounts.edit', pageCode: 'accounts' },
    { code: 'roles' }, { code: 'roles.create', pageCode: 'roles' },
  ]
  t.mock.method(globalThis, 'fetch', async () => Response.json({ menus, capabilities }))
  assert.deepEqual(await getGrantCatalog(), { menus, capabilities })
  assert.deepEqual(await getCatalog(), { menus: menus.slice(0, 1), capabilities: capabilities.slice(0, 2) })
})
