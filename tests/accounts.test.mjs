import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'
import { createRenderer, createSSRApp, h, nextTick, reactive, ssrContextKey } from 'vue'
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
  staff.value.permissions = { accounts: 'UNIT', 'accounts.create': 'UNIT' }
  assert.doesNotMatch(await render(), /新增账号<\/button>/)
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
  const htmlMatrix = await renderToString(createSSRApp(Matrix, props))
  assert.match(htmlMatrix, /全选其他页面.*page-grant.*checked disabled[^>]*>账号管理.*button-grants.*type="checkbox" disabled[^>]*>编辑账号/s)
  const root = await renderToString(createSSRApp(Matrix, { ...props, grants: [], rootRole: true }))
  assert.match(root, /账号管理按钮权限.*checked disabled[^>]*>编辑账号/s)

  // 接口的权限项按编码排列，弹窗按左侧菜单分组和页签的顺序展示。
  const menuCatalog = {
    menus: [
      { id: 'a', title: '运营看板', parentId: null },
      { id: 'b', title: '系统管理', parentId: null },
      { id: '1', title: '经营看板', parentId: 'a', permissionCode: 'overview' },
      { id: '2', title: '商城实时数据中心', parentId: 'a', permissionCode: 'mallDataCenter' },
      { id: '3', title: '账号管理', parentId: 'b', permissionCode: 'accounts' },
    ],
    capabilities: [
      ...catalog.capabilities,
      { code: 'mallDataCenter', name: '商城实时数据中心' },
      { code: 'overview', name: '综合看板' },
      { code: 'report', name: '导出看板', pageCode: 'overview', scopeKind: 'GLOBAL' },
    ],
  }
  const matrix = await renderToString(createSSRApp(Matrix, { ...props, catalog: menuCatalog }))
  const rows = matrix.split('class="perm-items"').slice(1)
  assert.equal(rows.length, 3)
  assert.match(rows[0], /page-grant.*经营看板.*button-grants.*导出看板/s)
  assert.doesNotMatch(rows[0], /编辑账号|display:\s*none|aria-expanded/)
  assert.match(rows[1], /商城实时数据中心.*无独立按钮权限/s)
  assert.match(rows[2], /账号管理.*button-grants.*编辑账号/s)
  assert.doesNotMatch(rows[2], /导出看板/)
})

test('批量导入与新增权限单独保存，缺少新增时提示依赖', async t => {
  const vite = await accountServer(t)
  const { default: Matrix } = await vite.ssrLoadModule('/src/components/GrantMatrix.vue')
  const catalog = { menus: [], capabilities: [
    { code: 'clubs', name: '俱乐部列表', scopeKind: 'GLOBAL' },
    { code: 'clubs.import', name: '导入俱乐部', pageCode: 'clubs', scopeKind: 'GLOBAL' },
    { code: 'clubs.create', name: '新增俱乐部', pageCode: 'clubs', scopeKind: 'GLOBAL' },
  ] }
  const render = codes => renderToString(createSSRApp(Matrix, {
    catalog, grants: codes.map(code => ({ code, scope: 'ALL' })), readonly: true,
  }))
  assert.match(await render(['clubs', 'clubs.import']), /批量导入还需新增权限/)
  assert.doesNotMatch(await render(['clubs', 'clubs.import', 'clubs.create']), /批量导入还需新增权限/)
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

test('角色授权按页面独立选择按钮，限制数据范围并保留其他模块的授权', async t => {
  const vite = await accountServer(t)
  const { staff } = await vite.ssrLoadModule('virtual:account-test-session')
  const { default: Matrix } = await vite.ssrLoadModule('/src/components/GrantMatrix.vue')
  staff.value.permissions = { accounts: 'ALL', 'accounts.edit': 'UNIT', 'accounts.export': 'ALL', clubs: 'ALL', 'clubs.edit': 'ALL' }
  const page = { code: 'accounts', scopeKind: 'ORG' }
  const edit = { code: 'accounts.edit', pageCode: 'accounts', scopeKind: 'ASSIGNED' }
  const reset = { code: 'accounts.reset', pageCode: 'accounts', scopeKind: 'ASSIGNED' }
  const download = { code: 'accounts.export', pageCode: 'accounts', scopeKind: 'ORG' }
  const clubs = { code: 'clubs', scopeKind: 'GLOBAL' }
  const other = { code: 'logs', scope: 'SELF' }
  const props = reactive({
    catalog: { menus: [], capabilities: [page, edit, reset, download, clubs, { code: 'clubs.edit', pageCode: 'clubs', scopeKind: 'GLOBAL' }] },
    grants: [other], readonly: false, onChange: grants => { props.grants = grants },
  })
  const renderer = createRenderer({
    createComment: () => ({}), insert() {}, remove() {}, parentNode: () => null, nextSibling: () => null,
  })
  const view = { ...Matrix, render: () => null }
  const app = renderer.createApp({ render: () => h(view, props) })
  app.provide(ssrContextKey, { modules: new Set() })
  const state = app.mount({}).$.subTree.component.setupState
  t.after(() => app.unmount())
  const toggle = async (items, checked) => { state.toggle(items, checked); await nextTick() }
  await toggle([edit], true)
  assert.deepEqual(props.grants, [other])
  await toggle([page, clubs], true)
  assert.deepEqual(props.grants, [other, { code: 'accounts', scope: 'SELF' }, { code: 'clubs', scope: 'ALL' }])
  assert.equal(state.allSelected([page, clubs, { code: 'menus', scopeKind: 'GLOBAL' }]), true)
  assert.deepEqual(state.options(edit), [])
  state.setScope(page, 'ALL')
  await nextTick()
  assert.deepEqual(state.options(edit), ['UNIT'])
  assert.deepEqual(state.options(reset), [])
  await toggle([edit], true)
  await toggle([download], true)
  state.setScope(download, 'ALL')
  await nextTick()
  state.setScope(page, 'UNIT')
  await nextTick()
  assert.equal(state.values.get('accounts'), 'ALL')
  assert.equal(state.values.get('accounts.edit'), 'UNIT')
  await toggle([edit], false)
  await toggle([page], false)
  assert.deepEqual(props.grants, [other, { code: 'clubs', scope: 'ALL' }])
  await toggle([page], true)
  assert.equal(state.values.get('accounts.export'), 'ALL')
  assert.equal(state.values.has('accounts.edit'), false)
  await toggle([page, clubs], false)
  state.toggle([page, clubs], true, false)
  await nextTick()
  assert.deepEqual(props.grants, [other, { code: 'accounts', scope: 'SELF' }, { code: 'clubs', scope: 'ALL' }])
  await toggle([download], true)
  props.readonly = true
  await nextTick()
  await toggle([download], false)
  assert.equal(state.values.get('accounts.export'), 'SELF')
})
