import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createRenderer, ssrContextKey } from 'vue'
import { createServer } from 'vite'

async function mountDesk(t, fetch, view = 'arrivals') {
  const vite = await createServer({
    server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    plugins: [{
      name: 'stock-desk-session', enforce: 'pre',
      resolveId(id) { if (id === '../router') return 'virtual:stock-session' },
      load(id) {
        if (id === 'virtual:stock-session') return `
          export const staff = { value: { username: 'tester' } }
          export const hasGlobalPermission = () => false, can = () => false, linkFor = () => ''
        `
      },
    }],
  })
  t.after(() => vite.close())
  t.mock.method(globalThis, 'fetch', async path => {
    const url = new URL(path, 'http://localhost')
    if (url.pathname.endsWith('/warehouse-options')) return Response.json([{ id: '7', name: '示例仓' }])
    return Response.json(fetch(url))
  })
  const { default: Desk } = await vite.ssrLoadModule('/src/views/StockDesk.vue')
  const toast = await vite.ssrLoadModule('/src/toast.ts')
  const renderer = createRenderer({
    createComment: () => ({}), insert() {}, remove() {}, parentNode: () => null, nextSibling: () => null,
  })
  const app = renderer.createApp({ ...Desk, render: () => null }, { view })
  app.provide(ssrContextKey, { modules: new Set() })
  const vm = app.mount({})
  t.after(() => {
    app.unmount()
    toast.clearToast()
  })
  await setImmediate()
  return vm.$.setupState
}

test('切仓失败后刷新重试所选仓、来源和关键词，不得回到旧查询', async t => {
  const requests = []
  const state = await mountDesk(t, url => {
    requests.push(Object.fromEntries(url.searchParams))
    if (requests.length === 2) throw new TypeError('network failure')
    return { page: 1, total: 0, items: [] }
  }, 'stock-plans')
  Object.assign(state.query, { warehouseId: '7', source: 'URGENT', keyword: 'DD10' })
  state.search('RECEIVE')
  await setImmediate()
  assert.match(state.error, /网络/)
  assert.equal(state.applied.warehouseId, '')
  state.refresh()
  await setImmediate()
  assert.deepEqual(requests[2], { warehouseId: '7', source: 'URGENT', keyword: 'DD10', pendingOnly: 'true', page: '1', size: '10' })
  assert.equal(state.applied.warehouseId, '7')
  assert.equal(state.changed, false)
  assert.equal(state.error, '')
  state.resetQuery()
  await setImmediate()
  assert.deepEqual(requests[3], { page: '1', size: '10' })
})
