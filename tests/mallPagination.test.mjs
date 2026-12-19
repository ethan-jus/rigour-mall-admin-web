import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveListPage } from '../src/api/listPage.ts'
import { getOrderList, getOrderView } from '../src/api/orders.ts'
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
  assert.deepEqual(calls, [['条件', 'CASH', 9, 10], ['条件', null, 1, 1], ['条件', 'CASH', 1, 10], ['条件', null, 1, 1]])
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

test('筛选订单增删后全量金额同步更新，稳定翻页不重复获取全量，主动重查刷新', async t => {
  const signal = new AbortController().signal
  let matched = 21
  let reads = 0
  t.mock.method(globalThis, 'fetch', async url => {
    const q = new URL(url, 'http://localhost').searchParams
    const full = !q.has('keyword')
    if (full) reads++
    const row = data(+q.get('page'), matched + Number(full))
    row.stats.totalPayableAmount = 10 * matched + (full ? 99 : 0)
    return Response.json(row)
  })
  const filters = { keyword: '测试' }
  let resets = 0
  let previous = { orderCount: 22, totalPayableAmount: 309 }
  for (const [before, after, expected, count] of [[21, 21, 309, 0], [21, 22, 319, 1], [22, 21, 309, 2]]) {
    matched = after
    const view = await getOrderView(filters, {}, 2, signal, { total: before, restart: () => resets++ }, previous)
    assert.equal(view.result.page, before === after ? 2 : 1)
    assert.equal(view.tabStats.totalPayableAmount, 10 * matched)
    assert.equal(view.overview.totalPayableAmount, expected)
    assert.equal(reads, count)
    assert.equal(resets, count)
    previous = view.overview
  }
  matched = 22
  const fresh = await getOrderView(filters, {}, 1, signal, undefined, previous)
  assert.equal(fresh.overview.totalPayableAmount, 319)
  assert.equal(reads, 3)
})

test('支付页签跳回首页时总数再次回落，全量、页签和明细都须读取新值', async t => {
  let groups = 0
  t.mock.method(globalThis, 'fetch', async url => {
    const q = new URL(url, 'http://localhost').searchParams
    const total = !q.has('keyword') ? 40 : q.has('settlementMode') ? (+q.get('page') === 2 ? 22 : 21) : 30 + ++groups
    return Response.json(data(+q.get('page'), total))
  })
  const view = await getOrderView({ keyword: '测试' }, { mode: 'CASH' }, 2, new AbortController().signal,
    { total: 21, restart() {} }, { orderCount: 39 })
  assert.deepEqual([view.result.total, view.tabStats.orderCount, view.overview.orderCount], [21, 32, 40])
})

test('增删后全量查询失败不发布混合结果，重试首页可恢复，过期响应不触发全量查询', async t => {
  const signal = new AbortController().signal
  let reads = 0
  t.mock.method(globalThis, 'fetch', async url => {
    const q = new URL(url, 'http://localhost').searchParams
    if (q.has('keyword')) return Response.json(data(+q.get('page'), 22))
    if (++reads === 1) return Response.json({ message: '全量暂不可用' }, { status: 503 })
    return Response.json(data(1, 23))
  })
  const filters = { keyword: '测试' }
  const turn = { total: 21, restart() {} }
  const old = { orderCount: 22 }
  await assert.rejects(getOrderView(filters, {}, 2, signal, turn, old))
  const fresh = await getOrderView(filters, {}, 1, signal, undefined, old)
  assert.equal(fresh.overview.orderCount, 23)
  const controller = new AbortController()
  await assert.rejects(getOrderView(filters, {}, 2, controller.signal, {
    total: 21, restart() { controller.abort() },
  }, old), { name: 'AbortError' })
  assert.equal(reads, 2)
})
