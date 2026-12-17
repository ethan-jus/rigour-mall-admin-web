import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { exportWarehouses, listWarehouses } from '../src/api/warehouses.ts'

async function server(t) {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    plugins: [{
      name: 'warehouse-test-session',
      enforce: 'pre',
      resolveId(id) { if (id === '../router') return 'virtual:warehouse-test-session' },
      load(id) {
        if (id === 'virtual:warehouse-test-session') return `
          export const staff = { value: { permissions: {}, menus: [] } }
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

test('仓库列表新筛选与导出传相同条件，导出不受分页影响且受权限控制', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async url => {
    const { pathname, searchParams } = new URL(url, 'http://localhost')
    requests.push(Object.fromEntries(searchParams))
    if (pathname.endsWith('/export')) return Response.json({}, { status: 403 })
    return Response.json({ items: [], page: 2, total: 0, size: 50 })
  })
  const filters = { keyword: '区域 A', warehouseType: 'REGIONAL', hasStock: 'false', full: 'true' }
  await listWarehouses(filters, 2, 50)
  await assert.rejects(exportWarehouses(filters), error => error.status === 403)
  assert.deepEqual(requests, [{ ...filters, page: '2', size: '50' }, filters])
})

test('仓库建仓受全局权限约束，导出仅显示一个入口，受限员工可以筛选', async t => {
  const vite = await server(t)
  const { staff } = await vite.ssrLoadModule('virtual:warehouse-test-session')
  const { default: Warehouses } = await vite.ssrLoadModule('/src/pages/Warehouses.vue')
  async function render(permissions) {
    staff.value.permissions = permissions
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: Warehouses }] })
    await router.push('/')
    return renderToString(createSSRApp(RouterView).use(router))
  }
  const all = await render({ warehouses: 'ALL', 'warehouses.create': 'ALL', 'warehouses.export': 'ALL' })
  assert.match(all, /新增仓库/)
  assert.equal(all.match(/导出/g).length, 1)
  const limited = await render({ warehouses: 'UNIT', 'warehouses.create': 'ALL' })
  assert.doesNotMatch(limited, /新增仓库|导出/)
  assert.match(limited, /仓库类型.*有库存.*无库存/s)
})

test('分页支持数字页和选择条数，忙碌时锁定跳页，空结果不显示无效跳转', async t => {
  const vite = await server(t)
  const { default: Pager } = await vite.ssrLoadModule('/src/components/Pager.vue')
  const render = props => renderToString(createSSRApp(Pager, { page: 2, size: 8, total: 22, ...props }))
  const legacy = await render({})
  assert.match(legacy, /上一页.*2 \/ 3.*下一页/)
  assert.doesNotMatch(legacy, /<select|跳转/)
  const selectable = await render({ selectable: true })
  assert.match(selectable, /aria-current="page"[^>]*>2<\/button>/)
  assert.deepEqual([...selectable.matchAll(/<button[^>]*>(\d+)<\/button>/g)].map(m => +m[1]), [1, 2, 3])
  assert.deepEqual([...selectable.matchAll(/<option[^>]*>(\d+)<\/option>/g)].map(m => +m[1]), [8, 10, 20, 50, 100])
  const busy = await render({ selectable: true, busy: true, total: 2000 })
  assert.match(busy, /跳转页码/)
  for (const [control] of busy.matchAll(/<(?:button|input|select)\b[^>]*>/g)) assert.match(control, /disabled/)
  const empty = await render({ selectable: true, total: 0, page: 1 })
  assert.doesNotMatch(empty, /跳转/)
  assert.match(empty, /aria-current="page"[^>]*>1<\/button>/)
})

test('无分母或实签依据时不拼单位，零值保留单位，统计卡按各自入口渲染', async t => {
  const vite = await server(t)
  const { default: StatStrip } = await vite.ssrLoadModule('/src/components/StatStrip.vue')
  const cards = [
    { label: '完成率', unit: '%', tone: 'cyan', icon: '', foot: '' },
    { label: '已售', unit: '件', tone: 'green', icon: '', foot: '' },
    { label: '本地仓', unit: '座', tone: 'violet', icon: '', foot: '', value: 0, onClick: () => {} },
  ]
  const html = await renderToString(createSSRApp(StatStrip, { cards }))
  assert.doesNotMatch(html, /%|件/)
  assert.match(html, /0<small[^>]*>座/)
  assert.equal(html.match(/<button /g).length, 1)
  const shared = await renderToString(createSSRApp(StatStrip, { cards, onSelect: () => {} }))
  assert.equal(shared.match(/<button /g).length, 3)
})
