import test from 'node:test'
import assert from 'node:assert/strict'
import { createRenderer, ref } from 'vue'
import { useFinanceOrder } from '../src/views/useFinanceOrder.ts'
import { clearToast, currentToast } from '../src/toast.ts'

function mount(t) {
  const allowed = ref(true)
  const pending = []
  t.mock.method(globalThis, 'fetch', (_url, { signal }) => {
    const reply = Promise.withResolvers()
    pending.push({ ...reply, signal })
    return reply.promise
  })
  const renderer = createRenderer({
    createComment: () => ({}), insert() {}, remove() {}, parentNode: () => null, nextSibling: () => null,
  })
  let state
  const app = renderer.createApp({
    setup() {
      state = useFinanceOrder(() => allowed.value)
      return () => null
    },
  })
  app.mount({})
  t.after(() => { app.unmount(); clearToast() })
  return { ...state, pending, allowed }
}

test('财务打开订单只标记目标单号，同一单去重，切换后忽略上一个请求的失败', async t => {
  const { pending, openingOrder, order, showOrder } = mount(t)
  const first = showOrder('A')
  assert.equal(openingOrder.value, 'A')
  await showOrder('A')
  assert.equal(pending.length, 1)
  const second = showOrder('B')
  assert(pending[0].signal.aborted)
  pending[0].reject(new Error('旧请求失败'))
  await first
  assert.equal(openingOrder.value, 'B')
  assert.equal(currentToast.value, undefined)
  pending[1].resolve(Response.json({}))
  await second
  assert.equal(order.value.no, 'B')
  assert.equal(openingOrder.value, '')
})

test('关闭账款、切换操作或撤权后，旧字典响应不能再打开订单', async t => {
  const { pending, allowed, openingOrder, order, showOrder, closeOrder } = mount(t)
  const first = showOrder('A')
  closeOrder()
  const next = showOrder('A')
  pending[0].resolve(Response.json({}))
  await first
  assert.equal(order.value, undefined)
  assert.equal(openingOrder.value, 'A')
  allowed.value = false
  assert(pending[1].signal.aborted)
  pending[1].resolve(Response.json({}))
  await next
  assert.equal(order.value, undefined)
  assert.equal(openingOrder.value, '')
  await showOrder('B')
  assert.equal(pending.length, 2)
})

test('加载字典遇业务错误可重试，权限失效关闭已打开的详情', async t => {
  const { pending, allowed, openingOrder, order, showOrder } = mount(t)
  const attempt = showOrder('A')
  pending[0].resolve(Response.json({ detail: '没有订单查看权限' }, { status: 403 }))
  await attempt
  assert.equal(openingOrder.value, '')
  assert.match(currentToast.value.message, /没有订单查看权限/)
  const retry = showOrder('A')
  pending[1].resolve(Response.json({}))
  await retry
  assert.equal(order.value.no, 'A')
  allowed.value = false
  assert.equal(order.value, undefined)
})
