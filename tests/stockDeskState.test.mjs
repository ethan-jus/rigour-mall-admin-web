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

test('翻页失败时重试原请求页，改变筛选后从第一页重新查', async t => {
  const requests = []
  const state = await mountDesk(t, url => {
    const page = Number(url.searchParams.get('page'))
    requests.push(page)
    if ([2, 4].includes(requests.length)) throw new TypeError('network failure')
    return { page, total: 30, items: [] }
  })
  state.refresh(2)
  await setImmediate()
  assert.match(state.error, /网络/)
  assert.equal(state.page, 1)
  state.refresh()
  await setImmediate()
  assert.deepEqual(requests, [1, 2, 2])
  assert.equal(state.page, 2)
  state.refresh(3)
  await setImmediate()
  assert.match(state.error, /网络/)
  state.query.keyword = '新运单'
  state.refresh()
  await setImmediate()
  assert.deepEqual(requests, [1, 2, 2, 3, 1])
  assert.equal(state.page, 1)
  assert.equal(state.applied.keyword, '新运单')
})

test('验完一批后保留结果，明确选择才打开下一批，分次验收仍定位原批次', t => checkReceipt(t, false))
test('验收发生版本冲突后只重读原批次，其他人已验完时不自动切换到另一批', t => checkReceipt(t, true))

async function checkReceipt(t, conflict) {
  const actions = ['arrivals', 'arrivals.receive']
  const plan = { id: '10', planNo: 'BH10', status: 'APPROVED', actions }
  const batches = ['1', '2'].map(id => ({
    planId: plan.id, planNo: plan.planNo, deliveryId: id, deliveryNo: 'FH' + id, pendingQty: 5,
  }))
  let pending = batches
  let failRefresh = false
  const state = await mountDesk(t, url => {
    if (url.pathname.endsWith('/batches')) {
      if (failRefresh) {
        failRefresh = false
        throw new TypeError('network failure')
      }
      const page = Number(url.searchParams.get('page'))
      const size = Number(url.searchParams.get('size'))
      return { page, total: pending.length, items: pending.slice((page - 1) * size, page * size) }
    }
    return {
      plan, items: [{ id: '100', actions, receivingWarehouseId: '7' }],
      deliveries: batches.map(row => ({ id: row.deliveryId, deliveryNo: row.deliveryNo })),
      deliveryItems: batches.map(row => ({ ...row, id: row.deliveryId, planItemId: '100' })),
      receipts: [], receiptItems: [],
    }
  })
  state.search('PENDING')
  await setImmediate()
  assert.equal(state.selected, '1')
  state.inspect()
  if (conflict) state.invalidate('FH1 版本冲突')
  else state.completed('FH1 部分验收')
  await setImmediate()
  assert.equal(state.detail.batch.batch.deliveryNo, 'FH1')
  state.inspect()
  pending = [batches[1]]
  const result = conflict ? 'FH1 版本冲突' : 'FH1 已验完'
  if (conflict) state.invalidate(result)
  else state.completed(result)
  await setImmediate()
  assert.equal(state.feedback, result)
  assert.equal(state.detail, undefined)
  assert.equal(state.selected, '')
  assert.equal(state.rows.length, 1)
  state.refresh()
  await setImmediate()
  assert.equal(state.selected, '')
  assert.equal(state.feedback, result)
  failRefresh = true
  state.refresh()
  await setImmediate()
  assert.match(state.error, /网络/)
  state.refresh()
  await setImmediate()
  assert.equal(state.error, '')
  assert.equal(state.detail, undefined)
  assert.equal(state.feedback, result)
  const more = Array.from({ length: 10 }, (_, i) => ({
    ...batches[1], deliveryId: String(i + 3), deliveryNo: 'FH' + (i + 3),
  }))
  pending = [...more, batches[1]]
  state.refresh()
  await setImmediate()
  state.refresh(2)
  await setImmediate()
  assert.equal(state.page, 2)
  assert.equal(state.rows[0].number, 'FH2')
  assert.equal(state.selected, '')
  assert.equal(state.detail, undefined)
  assert.equal(state.feedback, result)
  state.inspect()
  assert.equal(state.operation, undefined)
  state.choose(state.rows[0])
  await setImmediate()
  assert.equal(state.detail.batch.batch.deliveryNo, 'FH2')
  assert.equal(state.feedback, '')
  state.inspect()
  pending = []
  state.completed('FH2 已验完')
  await setImmediate()
  assert.equal(state.detail, undefined)
  assert.equal(state.rows.length, 0)
  pending = [{ ...batches[0], pendingQty: 0 }]
  state.search('COMPLETED')
  await setImmediate()
  assert.equal(state.feedback, '')
  assert.equal(state.detail.batch.batch.deliveryNo, 'FH1')
}
