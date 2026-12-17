import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'
import { createSSRApp, effectScope } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { loadOrderLabels } from '../src/api/orderDisplay.ts'
import { useTask } from '../src/task.ts'
import { clearToast, currentToast } from '../src/toast.ts'
import { loadLinkedPlan, locateSource, planLink, scrollToSource, useLinkedDetail, useSourceOrder } from '../src/views/urgentPlan.ts'

const source = { sourceOrderNo: 'DD11', sourceItemKind: 'GIFT', sourceLineId: '9007199254740993' }
const sale = {
  itemKind: 'SALE', lineId: source.sourceLineId, productName: '球台毛刷', taskNo: 'T1',
  quantity: 4, reservedQty: 4, shortageQty: 0, shippedQty: 0,
}
const gift = {
  ...sale, itemKind: 'GIFT', productName: '巧粉夹', quantity: 5, reservedQty: 2, shortageQty: 3,
  urgentPlanNo: 'BH11', urgentPlanId: '9223372036854775807', urgentPlanView: 'stock-plans',
}
const order = {
  order: { orderNo: 'DD11' },
  items: [sale, gift].map(({ itemKind, lineId, productName }) => ({ itemKind, orderItemId: lineId, productName })),
  fulfillment: { stage: 'WAITING_STOCK', lines: [sale, gift] },
}

test('实购与赠品同号时只定位赠品，缺失、精度丢失、重复和撤销不推测来源', () => {
  const focus = locateSource(order, source)
  assert.equal(focus.item, order.items[1])
  assert.equal(focus.line, gift)
  assert.equal(focus.message, '')
  for (const invalid of [
    { sourceOrderNo: 'DD06' }, { sourceItemKind: null }, { sourceLineId: null },
    { sourceLineId: '9007199254740992' }, { sourceLineId: Number(source.sourceLineId) },
  ]) {
    const result = locateSource(order, { ...source, ...invalid })
    assert.ok(!result.item && !result.line)
    assert.match(result.message, /暂无法/)
  }
  const missing = locateSource({ ...order, fulfillment: null }, source)
  assert.equal(missing.item, order.items[1])
  assert.equal(missing.line, undefined)
  const duplicate = locateSource({ ...order, fulfillment: { lines: [gift, gift] } }, source)
  assert.equal(duplicate.line, undefined)
  const cancelled = locateSource({ ...order, fulfillment: { stage: 'CANCELLED', lines: [] } }, source)
  assert.equal(cancelled.line, undefined)
  assert.match(cancelled.message, /履约已撤销/)
})

test('长订单分别定位商品和履约行，弹窗空间不足时优先完整展示履约行', () => {
  for (const height of [420, 680]) {
    const body = { clientHeight: height, scrollTop: 0, getBoundingClientRect: () => ({ top: 80 }) }
    // 两个独立滚动区，模拟 11 行中的第 7 行，初始均在可见范围以外。
    function listRow(start, rowHeight, listHeight) {
      let scroll = 0
      const offset = rowHeight * 6
      return {
        scrollIntoView({ block }) {
          scroll = block === 'center' ? offset - (listHeight - rowHeight) / 2 : offset
          body.scrollTop = start + offset - scroll - (height - rowHeight) / 2
        },
        getBoundingClientRect() {
          const top = 80 + start + offset - scroll - body.scrollTop
          return { top, bottom: top + rowHeight }
        },
        visible() {
          const { top, bottom } = this.getBoundingClientRect()
          return scroll <= offset && offset + rowHeight <= scroll + listHeight && top >= 80 && bottom <= 80 + height
        },
      }
    }
    const item = listRow(500, 80, 336)
    const line = listRow(980, 110, 330)
    const rows = { '.source-row': item, '.source-line': line }
    scrollToSource({ parentElement: body, querySelector: selector => rows[selector] })
    assert.ok(line.visible())
    if (height === 680) assert.ok(item.visible())
  }
})

test('反查仅走授权详情，每次重读，缺失入口、跨仓失效和来源不符不打开', async t => {
  const calls = []
  let plan = { ...source, id: gift.urgentPlanId, planNo: gift.urgentPlanNo, status: 'APPROVED' }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method ?? 'GET', init.cache])
    return plan ? Response.json({ plan }) : new Response(null, { status: 404 })
  })
  for (const invalid of [
    sale, { ...gift, urgentPlanId: null }, { ...gift, urgentPlanId: Number(gift.urgentPlanId) },
    { ...gift, urgentPlanView: null }, { ...gift, urgentPlanView: '../orders' }, { ...gift, lineId: null },
  ]) {
    assert.equal(planLink(invalid), undefined)
    await assert.rejects(loadLinkedPlan('DD11', invalid), /缺少/)
  }
  assert.equal(calls.length, 0)
  for (const view of ['stock-plans', 'arrivals', 'stock-plans']) {
    const result = await loadLinkedPlan('DD11', { ...gift, urgentPlanView: view })
    assert.equal(result.arrivals, view === 'arrivals')
    assert.deepEqual(calls.at(-1), ['/api/admin/v1/' + view + '/' + plan.id, 'GET', 'no-store'])
  }
  assert.equal(calls.length, 3)
  const original = plan
  for (const invalid of [
    { id: '11' }, { planNo: 'BH110' }, { sourceOrderNo: 'DD02' }, { sourceLineId: '1' }, { sourceItemKind: 'SALE' },
  ]) {
    plan = { ...original, ...invalid }
    await assert.rejects(loadLinkedPlan('DD11', gift), /不匹配/)
  }
  plan = null
  await assert.rejects(loadLinkedPlan('DD11', gift), error => error.status === 404)
})

test('退出审批或订单时取消挂起的关联读取，迟到结果不覆盖新单，迟到错误不干扰当前页面', async t => {
  const scope = effectScope()
  const dialog = scope.run(() => useLinkedDetail())
  t.after(() => {
    scope.stop()
    clearToast()
  })
  const requests = []
  t.mock.method(globalThis, 'fetch', async (path, { signal }) => {
    const response = Promise.withResolvers()
    requests.push({ path, signal, ...response })
    return response.promise
  })
  const labels = dialog.open(loadOrderLabels)
  assert.match(requests[0].path, /system\/dicts/)
  dialog.close()
  assert.ok(requests[0].signal.aborted)
  await dialog.open(async () => '第二张单')
  requests[0].resolve(Response.json({}))
  await labels
  assert.equal(dialog.current.value, '第二张单')
  const plan = dialog.open(signal => loadLinkedPlan('DD11', gift, signal))
  assert.match(requests[1].path, /stock-plans\/9223372036854775807$/)
  scope.stop()
  assert.ok(requests[1].signal.aborted)
  requests[1].reject(new Error('迟到的错误'))
  await plan
  assert.equal(dialog.current.value, undefined)
  assert.equal(currentToast.value, undefined)
})

test('关闭或卸载原单后，旧正文的 404 和迟到成功不影响下一张订单，当前失败仍可重试', async t => {
  const previous = effectScope()
  const next = effectScope()
  t.after(() => {
    previous.stop()
    next.stop()
    clearToast()
  })
  const requests = []
  t.mock.method(globalThis, 'fetch', async (path, { signal }) => {
    const request = Promise.withResolvers()
    requests.push({ path, signal, ...request })
    return request.promise
  })
  const first = previous.run(() => useSourceOrder('DD11'))
  const old = useTask().run(first.load)
  first.close()
  assert.ok(requests[0].signal.aborted)
  const second = next.run(() => useSourceOrder('DD02'))
  const current = useTask()
  const loading = current.run(second.load)
  assert.match(requests[1].path, /orders\/DD02$/)
  requests[0].resolve(Response.json({ detail: '前一订单已失效' }, { status: 404 }))
  await old
  assert.equal(currentToast.value, undefined)
  requests[1].resolve(Response.json({ detail: '当前订单加载失败' }, { status: 503 }))
  await loading
  assert.equal(currentToast.value.message, '当前订单加载失败')
  const retry = second.load()
  requests[2].resolve(Response.json({ order: { orderNo: 'DD02' } }))
  assert.equal((await retry).order.orderNo, 'DD02')
  const late = second.load()
  next.stop()
  assert.ok(requests[3].signal.aborted)
  requests[3].resolve(Response.json(order))
  assert.equal(await late, undefined)
})

test('切换目标只采纳最后一次响应，当前请求失败仍提示并允许重试', async t => {
  const scope = effectScope()
  const dialog = scope.run(() => useLinkedDetail())
  t.after(() => {
    scope.stop()
    clearToast()
  })
  const first = Promise.withResolvers()
  const late = dialog.open(() => first.promise)
  await dialog.open(async () => { throw new Error('当前计划不可见') })
  assert.equal(currentToast.value.message, '当前计划不可见')
  await dialog.open(async () => '已重试')
  first.resolve('旧计划')
  await late
  assert.equal(dialog.current.value, '已重试')
})

test('关联弹窗只读展示准确的来源、批次和分次验收，不逐行请求', async t => {
  const vite = await createServer({
    server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  async function render(name, props) {
    const { default: view } = await vite.ssrLoadModule('/src/views/' + name + '.vue')
    return renderToString(createSSRApp(view, props))
  }
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}))
  const compact = { ...source, sourceShortageQty: 3, requestedQty: 3 }
  const list = await render('StockOrderSource', { plan: compact, openable: true })
  assert.match(list, /订单加急 · 赠品.*<button[^>]*>DD11 ↗.*缺货申请 3 件.*订单行还缺 3 件/)
  assert.match(list, /title="DD11 · 赠品行 9007199254740993"/)
  assert.doesNotMatch(list.replace(/<[^>]*>/g, ''), /9007199254740993/)
  const textOnly = await render('StockOrderSource', { plan: { ...compact, sourceShortageQty: null } })
  assert.match(textOnly, /DD11.*缺口暂无法获取/)
  assert.doesNotMatch(textOnly, /<button|已补齐/)
  assert.doesNotMatch(await render('StockOrderSource', { plan: {}, openable: true }), /订单加急|原单|<button/)

  const props = { progress: order.fulfillment, status: 'PENDING_OUTBOUND', itemKinds: { GIFT: '赠品', SALE: '实购' } }
  const panel = await render('OrderFulfillmentPanel', { ...props, focus: locateSource(order, source) })
  assert.match(panel, /球台毛刷.*source-line.*巧粉夹.*本次加急商品.*客户已发/)
  assert.equal(panel.match(/本次加急商品/g).length, 1)
  assert.doesNotMatch(panel, /<button/)
  const denied = await render('OrderFulfillmentPanel', { ...props, hidePlans: true, canOpenPlan: () => true })
  assert.doesNotMatch(denied, /BH11|<button/)
  const clickable = await render('OrderFulfillmentPanel', { ...props, canOpenPlan: planLink })
  assert.match(clickable, /<button[^>]*>BH11 ↗/)
  const cloth = {
    ...gift, itemKind: 'SALE', lineId: '2', productName: '台呢', warehouseName: '洛阳仓', taskNo: 'T2',
    quantity: 8, reservedQty: 2, shortageQty: 6, urgentPlanNo: 'BH06',
  }
  const shipped = [sale, gift].map(row => ({
    ...row, warehouseName: '郑州仓', shippedQty: row.quantity, reservedQty: 0, shortageQty: 0,
  }))
  const progress = { stage: 'PARTIAL_SHIPPED', lines: [...shipped, cloth] }
  const focus = locateSource({
    order: { orderNo: 'DD06' }, fulfillment: progress, items: [...order.items, { itemKind: 'SALE', orderItemId: '2' }],
  }, { sourceOrderNo: 'DD06', sourceItemKind: 'SALE', sourceLineId: '2' })
  const multiple = await render('OrderFulfillmentPanel', { ...props, progress, focus })
  assert.match(multiple, /郑州仓.*郑州仓.*source-line.*台呢.*洛阳仓.*BH06/)
  assert.deepEqual([...multiple.matchAll(/<dd[^>]*>(\d+)<\/dd>/g)].map(m => Number(m[1])),
    [4, 0, 0, 4, 5, 0, 0, 5, 8, 2, 6, 0])
  assert.equal(fetch.mock.callCount(), 0)

  const actions = ['stockPlans.review', 'stockPlans.export', 'stockPlans.purchase', 'arrivals.ship', 'arrivals.receive']
  const quantities = { requestedQty: 16, approvedQty: 16, shippedQty: 10, qualifiedQty: 5, rejectedQty: 1, pendingQty: 4, remainingQty: 7 }
  const plan = { ...source, ...quantities, sourceShortageQty: 11, actions, status: 'APPROVED', progress: 'PARTIAL', planNo: 'BH18' }
  const detail = {
    plan,
    items: [{ ...quantities, id: '1', productName: '巧粉夹', categoryName: '配件', receivingWarehouseName: '郑州仓', actions }],
    reviews: [{ decision: 'APPROVED', comment: '模拟审批意见' }],
    deliveries: [{ id: '2', deliveryNo: 'F01', status: 'PARTIAL_RECEIVED', trackingNo: 'TRACK01', shippedOn: '2026-12-17' }],
    deliveryItems: [{ ...quantities, deliveryId: '2', id: '3', planItemId: '1' }],
    receipts: [{ id: '4', deliveryId: '2', receiptNo: 'YS1' }, { id: '5', deliveryId: '2', receiptNo: 'YS2' }],
    receiptItems: [
      { receiptId: '4', deliveryItemId: '3', qualifiedQty: 3, rejectedQty: 0 },
      { receiptId: '5', deliveryItemId: '3', qualifiedQty: 2, rejectedQty: 1 },
    ],
  }
  for (const arrivals of [false, true]) {
    const html = await render('StockPlanDetail', { detail, mode: 'linked', arrivals, canViewOrder: true })
    const body = html.replace(/<[^>]*>/g, ' ')
    assert.match(body, /原申请 16 件.*订单行还缺 11 件.*采购待验\s+4 件.*可继续采购发货\s+7 件/)
    assert.match(body, /已批准.*部分到货.*F01.*TRACK01.*2026-12-17.*验收历史（2 次）.*YS1.*本次合格 3 件.*YS2.*本次拒收 1 件/)
    assert.equal(body.includes('模拟审批意见'), !arrivals)
    assert.doesNotMatch(html, /下载.*Excel|登记采购发货|采购分批发货|到货验收|整单批准|<textarea|↗/)
    assert.match(body, /返回订单/)
  }
  const filled = {
    ...plan, requestedQty: 6, approvedQty: 6, qualifiedQty: 0, sourceShortageQty: 0, remainingQty: 0,
    shippedQty: 0, rejectedQty: 0, pendingQty: 0, progress: 'WAITING',
  }
  const empty = { ...detail, plan: filled, items: [{ ...detail.items[0], ...filled }], deliveries: [], deliveryItems: [], receipts: [], receiptItems: [] }
  const result = await render('StockPlanDetail', { detail: empty, mode: 'linked', arrivals: false })
  assert.match(result, /原申请 6 件.*订单行已补齐.*当前缺口 0 件.*待发货.*合格 0 \/ 6 件/)
  assert.doesNotMatch(result, /已到齐/)
  const pending = {
    ...filled, productName: '蓝色巧粉', sourceOrderNo: 'DD02', sourceItemKind: 'SALE', status: 'PENDING_REVIEW',
    requestedQty: 40, approvedQty: 0, sourceShortageQty: 40,
  }
  const review = { ...empty, plan: pending, items: [{ ...empty.items[0], ...pending }], reviews: [] }
  const approval = await render('StockPlanDetail', { detail: review, mode: 'review', arrivals: false, canViewOrder: true })
  assert.match(approval, /实购商品.*DD02 ↗.*蓝色巧粉.*原申请 40 件.*订单行还缺 40 件.*审批意见.*<textarea.*整单批准/)
  for (const status of ['CLOSED', 'APPROVED']) {
    const cancelled = { ...empty, plan: { ...filled, status, sourceCancelled: true, sourceShortageQty: null } }
    const html = await render('StockPlanDetail', { detail: cancelled, mode: 'view', arrivals: false })
    assert.match(html, /原单履约已撤销/)
    assert.match(html, status === 'CLOSED' ? /已停止/ : /已批准/)
    assert.doesNotMatch(html, /已补齐|原订单已撤销|当前缺口 0 件|↗/)
  }
})
