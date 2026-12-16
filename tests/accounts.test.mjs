import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { routeLocationKey } from 'vue-router'

async function accountServer(t) {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    plugins: [{
      name: 'account-test-session',
      enforce: 'pre',
      resolveId(id) { if (id === '../router') return 'virtual:account-test-session' },
      load(id) {
        if (id === 'virtual:account-test-session') return `
          export const staff = { value: { permissions: {}, roles: [] } }
          export const can = code => !!staff.value.permissions[code]
          export const hasGlobalPermission = code => staff.value.permissions[code] === 'ALL'
          export const reconcile = async () => {}
        `
      },
    }],
  })
  t.after(() => vite.close())
  return vite
}

test('系统账号主页面按权限展示两个操作入口，权限矩阵仅在打开弹窗后挂载', async t => {
  const vite = await accountServer(t)
  const { staff } = await vite.ssrLoadModule('virtual:account-test-session')
  const { default: Accounts } = await vite.ssrLoadModule('/src/pages/Accounts.vue')
  const render = () => renderToString(createSSRApp(Accounts).provide(routeLocationKey, { meta: {} }))
  staff.value.permissions = { accounts: 'ALL', roles: 'ALL', 'accounts.create': 'ALL', 'accounts.units': 'ALL' }
  const html = await render()
  assert.match(html, /角色权限配置.*新增账号/)
  assert.doesNotMatch(html, /role-permissions|ROLE PERMISSION MATRIX|<dialog|新增部门|重置密码/)
  assert.equal(html.match(/class="stat-card /g).length, 4)
  assert.match(html, /系统账号管理清单.*aria-current="page"/)
  assert.doesNotMatch(html, /所属部门 \/ 仓库/)
  assert.equal(html.match(/<th[ >]/g).length, 9)
  assert.match(html, /colspan="9"/)
  staff.value.permissions = { accounts: 'SELF' }
  const restricted = await render()
  assert.doesNotMatch(restricted, /角色权限配置|新增账号<\/button>|导出列表|全部后台账号/)
  assert.match(restricted, /当前数据范围/)

  const { default: Matrix } = await vite.ssrLoadModule('/src/components/GrantMatrix.vue')
  const catalog = {
    menus: [],
    capabilities: [
      { code: 'accounts', name: '账号管理', scopeKind: 'GLOBAL', viewKey: 'Accounts' },
      { code: 'accounts.edit', name: '编辑账号', pageCode: 'accounts', scopeKind: 'GLOBAL' },
    ],
  }
  const props = { catalog, grants: [{ code: 'accounts', scope: 'ALL' }], readonly: true }
  const compact = await renderToString(createSSRApp(Matrix, { ...props, moduleGrants: props.grants }))
  assert.match(compact, /全选其他页面.*checked.*disabled.*账号管理/)
  assert.doesNotMatch(compact, /编辑账号|<select/)
  const full = await renderToString(createSSRApp(Matrix, props))
  assert.match(full, /账号管理数据范围.*编辑账号/)

  // 接口的权限项按编码排列，弹窗按左侧菜单分组和页签的顺序展示。
  const menuCatalog = {
    menus: [
      { id: 'a', title: '运营看板', parentId: null },
      { id: 'b', title: '系统管理', parentId: null },
      { id: '1', title: '综合看板', parentId: 'a', permissionCode: 'overview' },
      { id: '2', title: '商城实时数据中心', parentId: 'a', permissionCode: 'mallDataCenter' },
      { id: '3', title: '账号管理', parentId: 'b', permissionCode: 'accounts' },
    ],
    capabilities: [
      ...catalog.capabilities,
      { code: 'mallDataCenter', name: '商城实时数据中心' },
      { code: 'overview', name: '综合看板' },
    ],
  }
  const matrix = await renderToString(createSSRApp(Matrix, { ...props, catalog: menuCatalog, moduleGrants: [] }))
  assert.match(matrix, /全选运营看板.*综合看板.*商城实时数据中心.*全选系统管理.*账号管理/)
})

test('新增账号六项必填，状态按字典展示，停用受全局启停权限限制', async t => {
  const vite = await accountServer(t)
  const { default: CreateAccount } = await vite.ssrLoadModule('/src/views/AccountFormDialog.vue')
  const roles = [{ code: 'SUPPORT', name: '客服专员' }, { code: 'SALES', name: '销售专员' }]
  const { staff } = await vite.ssrLoadModule('virtual:account-test-session')
  const statuses = [{ code: 'DISABLED', label: '已暂停' }, { code: 'ENABLED', label: '可登录' }]
  const render = () => renderToString(createSSRApp(CreateAccount, {
    options: { roles, units: [], filterRoles: [] }, statuses, busy: false, error: '',
  }))
  staff.value.permissions = { 'accounts.status': 'ALL' }
  const html = await render()
  assert.deepEqual([...html.matchAll(/<label for="account-(.*?)"/g)].map(m => m[1]),
    ['name', 'username', 'role', 'phone', 'password', 'status'])
  assert.equal(html.match(/class="req"[^>]*>\*/g).length, 6)
  assert.match(html, /<select id="account-status"[^>]*required[^>]*>.*已暂停.*value="ENABLED"[^>]*selected[^>]*>可登录/s)
  assert.doesNotMatch(html, /<select id="account-status"[^>]*disabled/)
  for (const permissions of [{}, { 'accounts.status': 'UNIT' }]) {
    staff.value.permissions = permissions
    assert.match(await render(), /<select id="account-status"[^>]*disabled/)
  }
  assert.match(html, /popovertarget="account-roles".*type="checkbox".*销售专员.*type="checkbox".*客服专员/s)
  assert.doesNotMatch(html, /所属部门|仓库|最后登录|创建时间/)
})

test('新增角色默认空权限，只能复制已启用且可转授的普通角色', async t => {
  const vite = await accountServer(t)
  const { staff } = await vite.ssrLoadModule('virtual:account-test-session')
  const { default: CreateRole } = await vite.ssrLoadModule('/src/views/CreateRoleDialog.vue')
  staff.value.permissions = { accounts: 'UNIT' }
  const roles = [
    { code: 'SUPER_ADMIN', name: '超级管理员', enabled: true, grants: [] },
    { code: 'OFF', name: '停用', enabled: false, grants: [] },
    { code: 'TEAM', name: '同范围', enabled: true, grants: [{ code: 'accounts', scope: 'UNIT' }] },
    { code: 'GLOBAL', name: '越权', enabled: true, grants: [{ code: 'accounts', scope: 'ALL' }] },
  ]
  const html = await renderToString(createSSRApp(CreateRole, { roles }))
  assert.match(html, /角色名称.*角色描述.*复制现有角色权限（可选）.*不复制（空权限）.*同范围.*保存并配置权限/s)
  assert.doesNotMatch(html, /角色编码|超级管理员|越权|停用/)
})

test('查看使用中文标签，编辑回填账号及角色，状态遵循行权限', async t => {
  const vite = await accountServer(t)
  const { default: Detail } = await vite.ssrLoadModule('/src/views/AccountDetailDialog.vue')
  const { default: Form } = await vite.ssrLoadModule('/src/views/AccountFormDialog.vue')
  const roles = [{ code: 'SALES', name: '销售专员' }]
  const account = {
    id: '9007199254740993', name: '张三', username: 'sales1', roles, phone: '13800000001',
    lastLogin: null, createdAt: '2026-12-01T01:02:03', enabled: false, actions: [],
  }
  const detail = () => renderToString(createSSRApp(Detail, { account, status: '停用' }))
  const edit = () => renderToString(createSSRApp(Form, {
    account, options: { roles, units: [], filterRoles: [] }, busy: false, error: '',
    statuses: [{ code: 'ENABLED', label: '启用' }, { code: 'DISABLED', label: '停用' }],
  }))
  const html = await detail()
  assert.deepEqual([...html.matchAll(/<dt[^>]*>(.*?)<\/dt>/g)].map(m => m[1]),
    ['记录 ID', '姓名', '登录账号', '角色', '手机号', '状态', '最后登录', '创建时间'])
  assert.match(html, /停用.*最后登录.*—.*2026-12-01 09:02</s)
  assert.doesNotMatch(html, /<input|编辑该记录|重置密码/)
  account.actions.push('accounts.edit')
  assert.match(await detail(), /编辑该记录/)
  const form = await edit()
  assert.match(form, /编辑 · 系统账号管理.*张三.*value="sales1".*销售专员.*13800000001/s)
  assert.doesNotMatch(form, /readonly|初始密码|所属部门|创建时间|最后登录/)
  assert.match(form, /id="account-status"[^>]*disabled.*value="DISABLED"[^>]*selected.*保存修改/s)
  account.actions.push('accounts.status')
  assert.doesNotMatch(await edit(), /id="account-status"[^>]*disabled/)
})
