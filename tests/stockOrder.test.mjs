import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'

test('仓库查看订单不借用加急计划，强制只读且无全局订单权限时不发起查询', async t => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    plugins: [{
      name: 'warehouse-order-session',
      enforce: 'pre',
      resolveId(id) { if (id === '../router') return 'virtual:warehouse-order-session' },
      load(id) {
        if (id === 'virtual:warehouse-order-session') return `
          export const staff = { value: { permissions: { orders: 'UNIT' } } }
          export const hasGlobalPermission = code => staff.value.permissions[code] === 'ALL'
        `
      },
    }],
  })
  t.after(() => vite.close())
  const requests = t.mock.method(globalThis, 'fetch', async () => Response.json({}))
  const { default: OrderDetail } = await vite.ssrLoadModule('/src/views/OrderDetailDialog.vue')
  const render = options => renderToString(createSSRApp(OrderDetail, {
    orderNo: 'DD1', mode: 'edit', labels: {}, ...options,
  }))
  const readonly = await render({ readonly: true })
  assert.match(readonly, /订单详情（只读） · DD1/)
  assert.doesNotMatch(readonly, /编辑订单|保存本单销售设置|返回备货|原销售订单/)
  assert.match(await render({}), /编辑订单 · DD1/)
  assert.match(await render({ source: { sourceOrderNo: 'DD1' } }), /原销售订单（只读） · DD1/)

  const { default: StockOrder } = await vite.ssrLoadModule('/src/views/StockOrder.vue')
  const restricted = await renderToString(createSSRApp(StockOrder, { orderNo: 'DD1' }))
  assert.doesNotMatch(restricted, /<dialog|订单详情/)
  assert.equal(requests.mock.callCount(), 0)
})
