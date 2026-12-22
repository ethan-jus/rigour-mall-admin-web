import assert from 'node:assert/strict'
import test from 'node:test'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { createServer } from 'vite'
import { ApiError } from '../src/api/http.ts'
import { uploadListingImages, importListings, downloadListingTemplate } from '../src/api/listings.ts'
import { getOrder, exportOrders } from '../src/api/orders.ts'
import { getPromotionRule } from '../src/api/promotions.ts'
import { getAccountRules, getOrderContract } from '../src/api/orderSettings.ts'
import { getInvoiceFile, invoiceWriter } from '../src/api/invoices.ts'
import { uploadVoucher } from '../src/api/ledgers.ts'
import { useTask } from '../src/task.ts'
import { clearToast, currentToast } from '../src/toast.ts'

const problem = (status, body) => Response.json(body, { status, headers: { 'Content-Type': 'application/problem+json' } })
const file = new File(['data'], 'example.png', { type: 'image/png' })

test('字段提示去重，保留具体原因、校验明细和追踪号，不展示字段代码', async t => {
  const detail = '发票抬头不能为空'
  const errors = [
    { field: 'title', code: 'NOT_BLANK', message: detail },
    { field: 'receiveEmail', code: 'EMAIL', message: '收票邮箱格式错误' },
  ]
  t.mock.method(globalThis, 'fetch', async () =>
    problem(400, { code: 'VALIDATION_FAILED', detail, errors, traceId: 'trace-01' }))
  await assert.rejects(invoiceWriter().edit('FP01', { version: 0 }), error => {
    assert.ok(error instanceof ApiError)
    assert.equal(error.status, 400)
    assert.equal(error.code, 'VALIDATION_FAILED')
    assert.equal(error.detail, detail)
    assert.equal(error.traceId, 'trace-01')
    assert.deepEqual(error.errors, errors)
    assert.equal(error.message, '发票抬头不能为空。收票邮箱格式错误')
    return true
  })
})

test('在售图片、账款凭证、导入校验和受控下载均展示后端原因', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => problem(400, {
    errors: [null, { code: 'INVALID_FILE', field: 'file', message: '图片内容与扩展名不符' }],
  }))
  await assert.rejects(uploadListingImages([file]), /图片内容与扩展名不符/)
  await assert.rejects(uploadVoucher('payables', 'AP01', file), /图片内容与扩展名不符/)
  mock.mock.mockImplementation(async () => problem(400, { detail: '导入模板缺少商品名称列' }))
  await assert.rejects(importListings({ file }, 'key'), /导入模板缺少商品名称列/)
  mock.mock.mockImplementation(async () => problem(403, { detail: '当前账号未获导出权限' }))
  await assert.rejects(downloadListingTemplate(), /当前账号未获导出权限/)
  await assert.rejects(exportOrders({}), /当前账号未获导出权限/)
  mock.mock.mockImplementation(async () => problem(404, { detail: '未找到该版本原件' }))
  await assert.rejects(getInvoiceFile('FP01', 1), /未找到该版本原件/)
})

test('促销、账期配置复用字段提示，批量校验只展示前三条，保留其余错误供定位', async t => {
  const messages = ['请选择商品', '请核对赠品数量', '请核对赠送单位', '请核对购买门槛']
  const mock = t.mock.method(globalThis, 'fetch', async () => problem(400, {
    detail: '请选择商品', errors: messages.map(message => ({ message })),
  }))
  await assert.rejects(getPromotionRule('PR01'), error => {
    assert.equal(error.message, messages.slice(0, 3).join('。'))
    assert.equal(error.errors.length, 4)
    return true
  })
  mock.mock.mockImplementation(async () => problem(429, {}))
  await assert.rejects(getAccountRules(), /操作过于频繁/)
})

test('页面保存后刷新失败，不能以父任务的成功提示覆盖错误', async t => {
  t.after(clearToast)
  const refresh = useTask()
  const save = useTask()
  t.mock.method(globalThis, 'fetch', async () => problem(404, { code: 'NOT_FOUND', detail: '合同不存在或无权查看' }))
  await save.run(async () => {
    await refresh.run(async () => { await getOrderContract('DD01') })
  }, '已保存')
  assert.equal(currentToast.value.type, 'error')
  assert.equal(currentToast.value.message, '合同不存在或无权查看')
})

test('无效描述、技术错误、服务异常和网关页面均不作为业务文案展示', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => problem(500, {
    detail: '数据库异常', errors: [{ message: '原件访问密钥泄漏' }], traceId: 'trace-02',
  }))
  await assert.rejects(getOrder('DD01'), { status: 500, message: '系统繁忙，请稍后重试', traceId: 'trace-02', errors: [] })
  for (const detail of ['NOT_FOUND', '<html>错误</html>', { text: '错误' }, null, '   ']) {
    mock.mock.mockImplementation(async () => problem(404, { detail }))
    await assert.rejects(getOrder('DD01'), /记录不存在或不在授权范围内/)
  }
  mock.mock.mockImplementation(async () => new Response('<html>网关故障</html>', { status: 502 }))
  await assert.rejects(getInvoiceFile('FP01', 2), /系统繁忙/)
  mock.mock.mockImplementation(async () => new Response('<html>网关页面</html>', { headers: { 'Content-Type': 'text/html' } }))
  await assert.rejects(downloadListingTemplate(), /系统繁忙/)
  mock.mock.mockImplementation(async () => problem(200, { status: 404, detail: '发票原件尚未提供' }))
  await assert.rejects(getInvoiceFile('FP01', 2), { status: 404, message: '发票原件尚未提供' })
  mock.mock.mockImplementation(async () => problem(503, { code: 'OBJECT_STORAGE_ERROR', detail: '私桶配置不正确' }))
  await assert.rejects(getInvoiceFile('FP01', 2), /系统繁忙/)
  mock.mock.mockImplementation(async () => problem(409, { code: 'STATE_CONFLICT' }))
  await assert.rejects(getOrder('DD01'), /当前状态/)
  mock.mock.mockImplementation(async () => problem(409, { code: 'VERSION_CONFLICT' }))
  await assert.rejects(getOrder('DD01'), /刷新/)
})

test('全局组件以纯文本展示订单异常，弱网及无效响应有中文提示', async t => {
  const vite = await createServer({
    server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { default: AppToast } = await vite.ssrLoadModule('/src/components/AppToast.vue')
  const { useTask } = await vite.ssrLoadModule('/src/task.ts')
  const { clearToast } = await vite.ssrLoadModule('/src/toast.ts')
  t.after(clearToast)
  const load = async () => {
    await useTask().run(async () => { await getOrder('DD01') })
    return renderToString(createSSRApp(AppToast))
  }
  const mock = t.mock.method(globalThis, 'fetch', async () => problem(409, {
    detail: '订单尚未全部签收，请在全部签收后申请开票', code: 'STATE_CONFLICT', traceId: 'trace-03',
  }))
  const html = await load()
  assert.match(html, /role="alert".*订单尚未全部签收/)
  assert.doesNotMatch(html, /STATE_CONFLICT|trace-03/)
  mock.mock.mockImplementation(async () => { throw new TypeError('Failed to fetch') })
  assert.match(await load(), /网络/)
  mock.mock.mockImplementation(async () => new Response('broken response'))
  assert.match(await load(), /服务响应/)
})

test('订单关联的业务原因编号按字符串保留，提示仅显示中文，兼容旧版本响应', async t => {
  const detail = '请先确认当前模板的待生效版本'
  const mock = t.mock.method(globalThis, 'fetch', async () => problem(409, {
    code: 'STATE_CONFLICT', reason: 'TEMPLATE_UNCONFIRMED', reasonCode: '74000008', detail,
  }))
  await assert.rejects(getOrderContract('DD01'), error => {
    assert.equal(error.status, 409)
    assert.equal(error.code, 'STATE_CONFLICT')
    assert.equal(error.reasonCode, '74000008')
    assert.equal(error.reason, 'TEMPLATE_UNCONFIRMED')
    assert.equal(error.message, detail)
    return true
  })
  for (const invalid of [{}, { reason: 'bad key', reasonCode: '123' }, { reason: 'BAD', reasonCode: 10000000 }]) {
    mock.mock.mockImplementation(async () => problem(409, { code: 'STATE_CONFLICT', detail, ...invalid }))
    await assert.rejects(getOrderContract('DD01'), error => {
      assert.equal(error.reasonCode, undefined)
      assert.equal(error.reason, undefined)
      assert.equal(error.message, detail)
      return true
    })
  }
})

test('图片与合同存储异常按登记原因提示，未知原因和不匹配的编号不能泄露存储服务原文', async t => {
  const internal = '私有对象地址 https://storage.invalid/file?sign=private'
  const mock = t.mock.method(globalThis, 'fetch')
  for (const [status, code, reasonCode, reason, message] of [
    [503, 'OBJECT_STORAGE_UNAVAILABLE', '71000216', 'CONTRACT_ARCHIVE_UNAVAILABLE', '合同归档暂不可用，请稍后再试或更换支付方式'],
    [503, 'OBJECT_STORAGE_UNAVAILABLE', '73000028', 'LISTING_PUBLISH_STORAGE_UNAVAILABLE', '商品图片服务暂不可用，请稍后再发布'],
    [503, 'OBJECT_STORAGE_UNAVAILABLE', '73000042', 'LISTING_IMAGE_SERVICE_UNAVAILABLE', '商品图片服务暂不可用，请稍后重试'],
    [503, 'OBJECT_STORAGE_UNAVAILABLE', '73000054', 'LISTING_UPLOAD_REJECTED', '商品效果图上传暂不可用，请稍后重试'],
    [503, 'OBJECT_STORAGE_UNAVAILABLE', '73000055', 'LISTING_UPLOAD_UNAVAILABLE', '商品效果图上传失败，请稍后重试'],
    [502, 'OBJECT_STORAGE_UPSTREAM_FAILURE', '73000056', 'LISTING_UPLOAD_UPSTREAM_FAILURE', '商品效果图上传失败，请稍后重试'],
    [503, 'OBJECT_STORAGE_UNAVAILABLE', '73000057', 'LISTING_UPLOAD_BUSY', '商品效果图上传繁忙，请稍后重试'],
    [503, 'OBJECT_STORAGE_UNAVAILABLE', '73000058', 'LISTING_PREVIEW_UNAVAILABLE', '商品图片预览地址暂不可用，请稍后重新上传'],
  ]) {
    mock.mock.mockImplementation(async () => problem(status, { code, reason, reasonCode, detail: internal }))
    await assert.rejects(getOrderContract('DD01'), { status, reason, reasonCode, message })
    for (const overrides of [{ reason: 'UNKNOWN' }, { reasonCode: Number(reasonCode) }, { reasonCode: '99999999' }]) {
      mock.mock.mockImplementation(async () => problem(status, { code, reason, reasonCode, detail: internal, ...overrides }))
      await assert.rejects(getOrderContract('DD01'), { status, message: '系统繁忙，请稍后重试' })
    }
  }
})
