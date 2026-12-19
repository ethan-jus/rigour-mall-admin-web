import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveListPage } from '../src/api/listPage.ts'
import { getOrderList } from '../src/api/orders.ts'
import { clearToast, currentToast, toast } from '../src/toast.ts'
import { pageTurnFrom, useListTask } from '../src/views/useListTask.ts'

const data = (page, total) => ({ page, total, size: 10, items: [], stats: { orderCount: total } })

test('在售、订单与财务翻页发生增删时先重置重试目标，只补查一次首页', async () => {
  for (const [page, total] of [[2, 87], [2, 79], [9, 17], [9, 0]]) {
    const events = []
    const result = await resolveListPage(page, data(page, total), async target => {
      events.push(target)
      return data(target, total + 1)
    }, { total: 83, restart: () => events.push('reset') })
    assert.deepEqual(events, ['reset', 1])
    assert.deepEqual(result, data(1, total + 1))
  }
})

test('直接翻回首页发生变化只提示，条数不变、主动查询不误触发', async () => {
  const fail = () => assert.fail('多余的翻页请求')
  const turn = { total: 21, restart: fail }
  const second = data(2, 21)
  assert.equal(await resolveListPage(2, second, fail, turn), second)
  const first = data(1, 11)
  assert.equal(await resolveListPage(1, first, fail), first)
  let resets = 0
  assert.equal(await resolveListPage(1, first, fail, { total: 21, restart: () => resets++ }), first)
  assert.equal(resets, 1)
  assert.equal((await resolveListPage(5, data(5, 11), async page => data(page, 11))).page, 2)
})

test('条数变化后首页失败必须暴露异常，不能回显失效的目标页', async () => {
  let retry = 9
  const load = async page => {
    assert.equal(retry, 1)
    assert.equal(page, retry)
    throw new Error('首页暂不可用')
  }
  await assert.rejects(resolveListPage(9, data(9, 17), load, {
    total: 83, restart: () => { retry = 1 },
  }), /首页暂不可用/)
  assert.equal(retry, 1)
})

test('订单变更后按原关键词与支付页签重查首页，分组统计与明细独立', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async url => {
    const q = new URL(url, 'http://localhost').searchParams
    calls.push([q.get('keyword'), q.get('settlementMode'), +q.get('page'), +q.get('size')])
    return Response.json(data(+q.get('page'), q.has('settlementMode') ? 17 : 42))
  })
  let resets = 0
  const view = await getOrderList({ keyword: '条件' }, { mode: 'CASH' }, 9, undefined, {
    total: 83, restart: () => resets++,
  })
  assert.deepEqual(calls, [['条件', 'CASH', 9, 10], ['条件', null, 1, 1], ['条件', 'CASH', 1, 10]])
  assert.equal(resets, 1)
  assert.equal(view.tabStats.orderCount, 42)
  assert.equal(view.result.page, 1)
  assert.equal(view.result.total, 17)
})

test('过期的订单翻页请求即使返回不同总数，也不提示、不触发首页补查', async t => {
  const abort = new AbortController()
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    abort.abort()
    return Response.json(data(2, 12))
  })
  await assert.rejects(getOrderList({}, {}, 2, abort.signal, {
    total: 14, restart: () => assert.fail('旧请求错误重置了新查询'),
  }), { name: 'AbortError' })
  assert.equal(fetch.mock.callCount(), 1)
})

test('列表重试只清理自身报错，相同文案的新消息不能被误删', async t => {
  t.after(clearToast)
  const list = useListTask()
  const fail = async () => { throw new Error('首页暂不可用') }
  await list.run(fail)
  assert.equal(currentToast.value.message, '首页暂不可用')
  await list.run(async () => { assert.equal(currentToast.value, undefined) })
  assert.equal(list.error.value, '')
  await list.run(fail)
  toast('首页暂不可用', 'error')
  const newer = currentToast.value.id
  await list.run(async () => {})
  assert.equal(currentToast.value.id, newer)
})

test('变化提示只在总数不同的翻页出现，失败后下一次重试清除对应错误', async t => {
  t.after(clearToast)
  let target = 9
  const turn = pageTurnFrom(83, () => { target = 1 })
  const task = useListTask()
  await task.run(async () => {
    await resolveListPage(9, data(9, 17), async () => {
      assert.match(currentToast.value.message, /数据条数已变化/)
      throw new Error('首页暂不可用')
    }, turn)
  })
  assert.equal(target, 1)
  assert.equal(task.error.value, '首页暂不可用')
  await task.run(async () => {})
  assert.equal(currentToast.value, undefined)
})
