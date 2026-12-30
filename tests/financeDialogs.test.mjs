import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'
import { createSSRApp } from 'vue'
import { routeLocationKey } from 'vue-router'
import { renderToString } from 'vue/server-renderer'

test('财务对话框按各自权限渲染，供应商换件回填实际票面信息，WebKit 预览 PDF 首页', async t => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    plugins: [{
      name: 'finance-test-permissions',
      enforce: 'pre',
      resolveId(id) { if (id === '../router') return 'virtual:finance-test-permissions' },
      load(id) {
        if (id === 'virtual:finance-test-permissions') {
          return 'export const allowed = new Set(); export const hasGlobalPermission = code => allowed.has(code)'
        }
      },
    }],
  })
  t.after(() => vite.close())
  const { allowed } = await vite.ssrLoadModule('virtual:finance-test-permissions')
  async function render(component, props, codes) {
    allowed.clear()
    for (const code of codes) allowed.add(code)
    const { default: view } = await vite.ssrLoadModule('/src/views/' + component + '.vue')
    return renderToString(createSSRApp(view, props))
  }
  for (const permission of ['receivables.edit', 'receivables.delete', 'payables.edit', 'payables.delete', 'invoiceDone.delete']) {
    const label = permission.endsWith('.delete') ? '删除' : '编辑'
    const reason = '必须保留原单'
    const props = { permission, label, reason }
    const menu = permission.split('.')[0]
    assert.doesNotMatch(await render('UnavailableAction', props, [menu]), /<button/)
    const html = await render('UnavailableAction', props, [menu, permission])
    assert.match(html, /<button[^>]* disabled/)
    assert.ok(html.includes('title="' + reason + '"') && html.includes('>' + label + '</button>'))
    assert.match(html, /tabindex="0"/)
  }
  const account = { receivableNo: 'AR01', payMode: 'CREDIT', status: 'OPEN', canConfirm: true, paidAmount: 0, unpaidAmount: 180 }
  const batch = { items: [account], labels: {} }
  const permissions = ['receivables', 'receivables.batchConfirm']
  assert.match(await render('BatchCollectionDialog', batch, permissions), /确认收款（1 笔）/)
  assert.doesNotMatch(await render('BatchCollectionDialog', batch, ['receivables']), /确认收款（1 笔）/)
  const mixed = await render('BatchCollectionDialog', { ...batch, items: [account, { ...account, payMode: 'CASH' }] }, permissions)
  assert.match(mixed, /仅可批量确认待收全款的账期订单/)
  assert.doesNotMatch(mixed, /本次收款金额|确认收款（2 笔）/)
  const credit = await render('OrderAccountSettingsDialog', { labels: {} }, ['orders.accountRules'])
  assert.match(credit, /保存支付与账期/)
  assert.doesNotMatch(credit, /确认（保存待生效）/)
  const contract = await render('OrderAccountSettingsDialog', { labels: {} }, ['orders.contractTemplates'])
  assert.match(contract, /确认（保存待生效）/)
  assert.doesNotMatch(contract, /保存支付与账期/)
  const file = { requestNo: 'FP01' }
  const denied = await render('InvoiceFileActions', file, ['invoiceDone.preview'])
  assert.doesNotMatch(denied, /发票查看|下载原件/)
  const granted = await render('InvoiceFileActions', file, ['invoiceDone.preview', 'invoiceDone'])
  assert.match(granted, /下载原件/)
  const merchant = { row: { status: 'PENDING', businessType: 'MERCHANT_ORDER', orderNos: ['DD-A'] }, openingOrder: 'DD-A' }
  const links = await render('InvoiceRelations', merchant, ['invoicePending', 'orders'])
  assert.equal(links.match(/<button /g)?.length, 1)
  assert.equal(links.match(/正在打开/g)?.length, 1)
  assert.match(links, /aria-busy="true"[^>]*>DD-A/)
  const single = await render('InvoiceRelations', { ...merchant, detail: true, openingOrder: '' }, ['invoicePending', 'orders'])
  assert.equal(single.match(/<button /g)?.length, 1)
  assert.match(single, /查看关联订单完整详情 →/)
  for (const orderNos of [[], null, ['DD-A', 'DD-A'], ['DD-A', 'DD-B'], ['DD-A', '', 'DD-B']]) {
    const abnormal = { ...merchant, row: { ...merchant.row, orderNos } }
    const history = await render('InvoiceRelations', abnormal, ['invoicePending', 'orders'])
    assert.match(history, /历史关联异常/)
    if (orderNos?.length) assert.ok(history.includes(orderNos.map(no => no || '-').join('、')))
    assert.doesNotMatch(history, /<button|正在打开/)
    assert.doesNotMatch(await render('InvoiceRelations', { ...abnormal, detail: true }, ['invoicePending', 'orders']), /<button/)
  }
  for (const denied of [['invoicePending'], ['invoiceDone', 'orders']]) {
    const text = await render('InvoiceRelations', merchant, denied)
    assert.doesNotMatch(text, /<button|正在打开|历史关联异常/)
    assert.match(text, /DD-A/)
  }
  const supplier = { row: { status: 'ISSUED', businessType: 'SUPPLIER_PAYABLE', requestNo: 'AP-1', payableNo: 'AP-1', orderNos: [] }, openingOrder: '' }
  const linked = await render('InvoiceRelations', supplier, ['invoiceDone', 'payables'])
  assert.match(linked, /应付单号.*<button [^>]*>AP-1/)
  for (const detail of [true, false]) {
    for (const fields of [{ requestNo: 'AP-2' }, { requestNo: undefined }, { orderNos: ['DD1'] }]) {
      const mismatch = { ...supplier, detail, row: { ...supplier.row, ...fields } }
      assert.doesNotMatch(await render('InvoiceRelations', mismatch, ['invoiceDone', 'payables']), /<button/)
    }
  }
  const plain = await render('InvoiceRelations', supplier, ['invoiceDone', 'payables.invoice'])
  assert.match(plain, /应付单号.*AP-1/)
  assert.doesNotMatch(plain, /<button/)
  const incoming = { row: { ...supplier.row, status: 'PENDING', requestNo: 'AP-1' }, openingOrder: '' }
  const pendingAccess = ['invoicePending', 'payables']
  assert.match(await render('InvoiceRelations', incoming, pendingAccess), /data-payable="AP-1".*AP-1/)
  assert.match(await render('InvoiceRelations', { ...incoming, detail: true }, pendingAccess), /查看关联账款完整详情/)
  for (const detail of [true, false]) {
    const mismatch = { ...incoming, detail, row: { ...incoming.row, requestNo: 'AP-2' } }
    assert.doesNotMatch(await render('InvoiceRelations', mismatch, pendingAccess), /<button/)
    assert.doesNotMatch(await render('InvoiceRelations', { ...incoming, detail }, ['invoicePending', 'payables.invoice']), /<button/)
  }
  const payable = { payableNo: 'AP-BJ-01', amount: 7890, supplierName: '测试供应商', status: 'OPEN',
    invoiceStatus: 'PENDING', invoiceRequestNo: 'AP-BJ-01' }
  const codes = ['payables', 'payables.invoice']
  const upload = await render('InvoiceDialog', { mode: 'upload', payable }, codes)
  assert.match(upload, /发票号码（选填）/)
  assert.match(upload, /开票日期（选填）/)
  assert.match(upload, /选择 1 张发票图片/)
  assert.doesNotMatch(upload, /application\/pdf/)
  assert.match(upload, /保存发票/)
  const unregistered = await render('InvoiceDialog', { mode: 'upload', payable: {
    ...payable, invoiceStatus: 'NOT_APPLIED', invoiceRequestNo: null,
  } }, codes)
  assert.match(unregistered, /账款编号.*AP-BJ-01.*供应商.*测试供应商.*关联账款金额.*选择 1 张发票图片.*保存发票/s)
  assert.doesNotMatch(unregistered, /申请单号|申请时间|保存上传发票|application\/pdf/)
  const replace = await render('InvoiceDialog', { mode: 'upload', payable: {
    ...payable, invoiceStatus: 'ISSUED', invoiceNo: '原件/001', invoiceIssuedAt: '2026-12-14T16:00:00Z',
  } }, codes)
  assert.match(replace, /替换供应商发票原件/)
  assert.match(replace, /发票号码（选填）/)
  assert.match(replace, /开票日期（选填）/)
  assert.match(replace, /maxlength="100"/)
  assert.match(replace, /value="原件\/001"/)
  assert.match(replace, /value="2026-12-15"/)
  assert.match(replace, /未填写时不自动生成/)
  const noUpload = await render('InvoiceDialog', { mode: 'upload', payable }, ['payables'])
  assert.doesNotMatch(noUpload, /保存发票|保存上传发票|选择 1 张发票图片/)
  const closed = await render('InvoiceDialog', { mode: 'upload', payable: { ...payable, status: 'CLOSED' } }, codes)
  assert.doesNotMatch(closed, /type="file"|保存发票|保存上传发票/)
  const pdf = { file: new Blob(['%PDF']), name: '测试.pdf', pdf: true }
  t.mock.method(URL, 'createObjectURL', () => 'blob:test')
  assert.match(await render('InvoicePreview', pdf, []), /<iframe /)
  t.mock.getter(globalThis, 'navigator', () => ({ vendor: 'Apple Computer, Inc.' }))
  const preview = await render('InvoicePreview', pdf, [])
  assert.doesNotMatch(preview, /<iframe /)
  assert.match(preview, /仅预览 PDF 首页/)
  assert.match(preview, /<img /)
  assert.match(preview, /下载原件/)
  const image = await render('InvoicePreview', { ...pdf, name: '测试.png', pdf: false }, [])
  assert.match(image, /<img /)
  assert.doesNotMatch(image, /仅预览 PDF 首页/)
})

async function invoiceComponents(t) {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    plugins: [{
      name: 'invoice-permissions', enforce: 'pre',
      resolveId(id) { if (id === '../router') return 'virtual:invoice-permissions' },
      load(id) {
        if (id === 'virtual:invoice-permissions') return 'export const permissions = new Set(); export const hasGlobalPermission = code => permissions.has(code)'
      },
    }],
  })
  t.after(() => vite.close())
  const { permissions } = await vite.ssrLoadModule('virtual:invoice-permissions')
  const { default: Dialog } = await vite.ssrLoadModule('/src/views/InvoiceDialog.vue')
  const { default: Relations } = await vite.ssrLoadModule('/src/views/InvoiceRelations.vue')
  const { h } = await import('vue')
  const { clearToast } = await vite.ssrLoadModule('/src/toast.ts')
  t.after(clearToast)
  return { Dialog, Relations, h, permissions, vite }
}

test('财务四页说明区分整笔收款、部分付款与发票处理，无操作权限时不留空工具栏', async t => {
  const { vite, permissions } = await invoiceComponents(t)
  const { default: Ledger } = await vite.ssrLoadModule('/src/views/LedgerHeader.vue')
  const { default: List } = await vite.ssrLoadModule('/src/views/InvoiceList.vue')
  const ledger = { labels: {}, applied: {}, busy: false, exporting: false }
  for (const [menu, view, props, description] of [
    ['receivables', Ledger, { ...ledger, kind: 'receivables' }, /到期日与逾期天数.*一次全额收款/],
    ['payables', Ledger, { ...ledger, kind: 'payables' }, /采购验收单.*支持部分付款/],
    ['invoicePending', List, { status: 'PENDING' }, /商户订单或供应商账款.*PDF.*归入已开票列表/],
    ['invoiceDone', List, { status: 'ISSUED' }, /查看发票文件、发票号码与开票时间/],
  ]) {
    permissions.clear()
    permissions.add(menu)
    const render = () => renderToString(createSSRApp(view, props).provide(routeLocationKey, { meta: {} }))
    const readonly = await render()
    assert.match(readonly, description)
    assert.doesNotMatch(readonly, /支持部分收款|OPERATIONS · 操作区/)
    permissions.add(menu + '.export')
    const enabled = await render()
    assert.match(enabled, /OPERATIONS · 操作区.*导出.*台账/s)
  }
})

test('发票台账按入口渲染详情、编辑、上传和删除，详情仅保留有权限的反查和原件预览', async t => {
  const { Dialog, Relations, h, permissions } = await invoiceComponents(t)
  const row = { status: 'ISSUED', requestNo: 'KP001', title: '示例抬头', orderNos: ['DD1', 'DD2'],
    businessType: 'MERCHANT_ORDER', applicant: '申请人', totalAmount: 108.05, version: 1,
    actions: ['invoiceDone.preview', 'invoiceDone.replace'], hasFile: true,
    files: [{ current: true, versionNo: 2, fileName: '测试原件.pdf', uploadedByName: '换件员' },
      { current: false, versionNo: 1, fileName: '初版.pdf', uploadedByName: '初传员' }] }
  const labels = { type: {}, tax: {}, business: {}, status: { ISSUED: '已开票', PENDING: '待开票' }, taxHistory: {} }
  t.mock.method(globalThis, 'fetch', async () => Response.json(row))
  async function render(mode = 'view') {
    const app = createSSRApp({ render: () => h(Dialog, { requestNo: row.requestNo, stage: row.status,
      mode, labels }, { related: ({ row }) => h(Relations, { row, detail: true, openingOrder: '' }) }) })
    app.mixin({ async serverPrefetch() {
      if (this.$options.__name === 'InvoiceDialog') await this.$.setupState.readDetail()
    } })
    return (await renderToString(app)).replace(/<!--[\s\S]*?-->/g, '')
  }
  permissions.add('invoiceDone')
  const limited = await render()
  assert.match(limited, /RECORD DETAIL · 已开票列表.*查看 · 示例抬头.*申请单号.*业务类型.*申请方.*关联商户订单.*DD1、DD2.*发票抬头.*纳税人识别号.*开票金额.*108.05.*发票类型.*税率.*0%.*当前状态.*申请时间.*发票号码.*开票日期.*发票原件.*接收邮箱.*记录 ID：KP001.*关闭/s)
  assert.doesNotMatch(limited, /查看关联订单完整详情|测试原件.pdf|初版.pdf|上传人|换件员|初传员|编辑该记录/)
  for (const code of ['invoiceDone.preview', 'invoiceDone.replace', 'orders']) permissions.add(code)
  const historical = await render()
  assert.match(historical, /历史关联异常.*关联商户订单.*DD1、DD2.*测试原件.pdf/s)
  assert.doesNotMatch(historical, /查看关联订单完整详情|编辑该记录/)
  const refused = await render('upload')
  assert.match(refused, /历史关联异常/)
  assert.doesNotMatch(refused, /type="file"|保存上传发票/)
  row.orderNos = ['DD1']
  const issued = await render()
  assert.match(issued, /测试原件.pdf.*查看关联订单完整详情 →.*关闭/s)
  assert.doesNotMatch(issued, /编辑该记录|<input|确认删除|保存修改|保存上传发票/)
  assert.equal(issued.match(/查看关联订单完整详情/g)?.length, 1)
  assert.doesNotMatch(issued, /历史关联异常/)
  assert.match(issued, /当前原件 · V2 · 测试原件.pdf.*上传人 换件员 · 上传时间.*历史原件 · V1 · 初版.pdf.*上传人 初传员 · 上传时间/s)
  assert.match(await render('upload'), /替换发票原件.*保存上传发票/s)
  assert.doesNotMatch(issued, /确认删除|确认撤销|撤销申请|保存修改/)
  assert.doesNotMatch(await render('delete'), /确认删除|将从列表移除/)
  row.files = []
  assert.match(await render(), /已上传，原件版本待核对/)
  row.actions = []
  assert.doesNotMatch(await render(), /测试原件.pdf|编辑该记录/)
  Object.assign(row, { status: 'PENDING', hasFile: false, files: [], actions: ['invoicePending.edit', 'invoicePending.issue', 'invoicePending.delete'] })
  for (const code of ['invoicePending', ...row.actions]) permissions.add(code)
  assert.match(await render(), /RECORD DETAIL · 待开票列表.*关闭/s)
  assert.doesNotMatch(await render(), /编辑该记录|<input|确认删除|保存修改|保存上传发票/)
  const editing = await render('edit')
  assert.match(editing, /EDIT RECORD.*编辑 · 待开票列表.*记录 ID：KP001.*保存修改/s)
  assert.match(editing, /待开票列表信息.*发票申请单.*业务类型.*申请方.*关联单号.*发票抬头.*纳税人识别号.*开票金额.*发票类型.*税率.*发票号码.*状态/s)
  assert.equal(editing.match(/<input readonly/g)?.length, 7)
  assert.match(await render('delete'), /DELETE CONFIRMATION.*删除确认.*示例抬头.*取消.*确认删除/s)
  assert.match(await render('upload'), /INVOICE ORIGINAL.*申请单号.*申请类型.*关联商户订单.*申请方.*保存上传发票/s)
  for (const numbers of [null, [], 'DD1', ['DD1', 'DD2'], ['DD1', 'DD1'], ['DD1', null], [null], ['DD/1'], ['D'.repeat(33)],
    Array.from({ length: 50 }, (_, i) => 'DD' + i)]) {
    row.orderNos = numbers
    const detail = await render()
    assert.match(detail, /历史关联异常/)
    assert.doesNotMatch(detail, /查看关联订单完整详情|编辑该记录/)
    for (const mode of ['edit', 'upload']) {
      const blocked = await render(mode)
      assert.match(blocked, /每张商户发票只能关联一笔有效订单/)
      assert.doesNotMatch(blocked, /type="file"|保存修改|保存上传发票/)
    }
    assert.match(await render('delete'), /历史关联异常.*确认删除/s)
  }
  permissions.delete('invoicePending.delete')
  assert.doesNotMatch(await render('delete'), /确认删除/)
  Object.assign(row, { status: 'ISSUED', businessType: 'SUPPLIER_PAYABLE', payableNo: 'AP1', orderNos: [],
    requestNo: 'AP1', hasFile: true, files: [{ current: true, versionNo: 1, fileName: '进项.pdf', uploadedByName: null }],
    actions: ['invoiceDone.replace'] })
  permissions.add('payables')
  const supplier = await render()
  assert.match(supplier, /申请单号<\/dt><dd[^>]*>-<\/dd>.*关联供应商账款.*AP1.*登记时间.*查看关联账款完整详情.*记录 ID：AP1.*关闭/s)
  assert.doesNotMatch(supplier, /编辑该记录|<input|确认删除|保存修改|保存上传发票/)
  assert.doesNotMatch(supplier, /历史关联异常|查看关联订单完整详情|上传人|进项.pdf/)
  assert.match(supplier, /已上传（无查看权限）/)
  row.actions.push('invoiceDone.preview')
  assert.match(await render(), /进项.pdf.*上传人 - · 上传时间 -/s)
  assert.match(await render('upload'), /type="file".*保存上传发票/s)
  for (const orderNos of [['DD1'], null]) {
    row.orderNos = orderNos
    const mismatch = await render()
    assert.match(mismatch, /供应商账款关联异常.*发票原件.*已上传/s)
    assert.doesNotMatch(mismatch, /无查看权限|进项.pdf|编辑该记录|查看关联账款完整详情/)
  }
})

test('待开进项仅需本页权限，反查、关闭、重复提交及跨单响应分别校验', async t => {
  const { Dialog, Relations, h, permissions } = await invoiceComponents(t)
  const supplier = { status: 'PENDING', businessType: 'SUPPLIER_PAYABLE', requestNo: 'AP01', payableNo: 'AP01',
    applicant: '示例供应商', title: '示例抬头', createdAt: null, totalAmount: 88.12, version: 3,
    orderNos: [], actions: ['invoicePending.issue'], hasFile: false, files: [] }
  const labels = { type: {}, taxHistory: {}, business: { SUPPLIER_PAYABLE: '供应商账款' }, status: { PENDING: '待开票' } }
  const file = new File(['%PDF-1.7\n%%EOF\n'], '测试.pdf', { type: 'application/pdf' })
  const writes = []
  let entry = supplier
  let saved = 0
  let closed = 0
  let reply = () => Response.json({ requestNo: supplier.requestNo })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options?.method !== 'POST') {
      assert.equal(url, '/api/admin/v1/finance/invoices/AP01')
      return Response.json(entry)
    }
    writes.push({ url, body: options.body, key: options.headers.get('Idempotency-Key') })
    return reply()
  })
  for (const code of ['invoicePending', 'invoicePending.issue', 'payables']) permissions.add(code)
  async function open(mode = 'upload') {
    let state
    const app = createSSRApp({ render: () => h(Dialog, {
      requestNo: supplier.requestNo, businessType: supplier.businessType, stage: 'PENDING', labels, mode,
      onSaved: () => { saved++ }, onClose: () => { closed++ },
    }, { related: ({ row }) => h(Relations, { row, detail: true, openingOrder: '' }) }) })
    app.mixin({ async serverPrefetch() {
      if (this.$options.__name !== 'InvoiceDialog') return
      state = this.$.setupState
      await state.readDetail()
    } })
    const html = (await renderToString(app)).replace(/<!--[\s\S]*?-->/g, '')
    return { html, state }
  }
  const detail = (await open('view')).html
  assert.match(detail, /申请单号<\/dt><dd[^>]*>-<\/dd>.*关联供应商账款.*AP01.*申请时间<\/dt><dd[^>]*>-<\/dd>.*查看关联账款完整详情/s)
  assert.doesNotMatch(detail, /编辑该记录|确认删除|查看关联订单完整详情/)
  permissions.delete('payables')
  assert.doesNotMatch((await open('view')).html, /查看关联账款完整详情/)
  for (const denied of ['invoicePending', 'invoicePending.issue']) {
    permissions.delete(denied)
    const { html, state } = await open()
    assert.doesNotMatch(html, /type="file"|保存上传发票/)
    state.file = file
    await state.save()
    permissions.add(denied)
  }
  for (const invalid of [{ requestNo: 'AP02' }, { payableNo: 'AP02' }, { status: 'ISSUED' },
    { actions: [] }, { status: 'NOT_APPLIED' }, { businessType: 'MERCHANT_ORDER', payableNo: null, orderNos: ['DD01'] }]) {
    entry = { ...supplier, ...invalid }
    const { html, state } = await open()
    assert.match(html, /role="alert"/)
    assert.doesNotMatch(html, /保存上传发票/)
    state.file = file
    await state.save()
  }
  entry = supplier
  const cancelled = await open()
  assert.match(cancelled.html, /申请单号<\/dt><dd[^>]*>-<\/dd>.*申请类型.*供应商账款.*关联供应商账款.*AP01.*供应商.*示例抬头.*发票抬头.*示例抬头.*88.12.*待开票.*application\/pdf.*保存上传发票/s)
  cancelled.state.file = file
  cancelled.state.close()
  await cancelled.state.save()
  assert.equal(closed, 1)
  assert.equal(writes.length, 0)

  const { state } = await open()
  await state.save()
  assert.match(state.action.error.value, /选择发票原件/)
  state.file = file
  state.invoiceNo = ' 0001 '
  await Promise.all([state.save(), state.save()])
  await state.save()
  assert.equal(saved, 1)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].url, '/api/admin/v1/finance/invoices/AP01/issue')
  assert.ok(writes[0].key)
  assert.equal(writes[0].body.get('version'), '3')
  assert.equal(writes[0].body.get('invoiceNo'), '0001')
  assert.equal(writes[0].body.getAll('file').length, 1)
  assert.equal(writes[0].body.get('file').name, file.name)

  for (const result of [() => Response.json({ requestNo: 'AP02' }),
    () => Response.json({ detail: '应付账款已关闭' }, { status: 409 })]) {
    reply = result
    const failed = (await open()).state
    failed.file = file
    await failed.save()
    assert.match(failed.action.error.value, /回执|已关闭/)
    assert.equal(failed.stale, true)
    await failed.save()
  }
  assert.equal(writes.length, 3)
  assert.equal(saved, 1)
})

test('供应商账款按授权读取原件和上传人，只读反查不可写，换件弹窗显示原文件名，关闭丢弃过期响应', async t => {
  const { Dialog, permissions, vite } = await invoiceComponents(t)
  const { default: Ledger } = await vite.ssrLoadModule('/src/views/LedgerDialog.vue')
  const account = { payableNo: 'AP01', status: 'PAID', invoiceStatus: 'ISSUED', invoiceRequestNo: 'AP01',
    version: 6, amount: 800, paidAmount: 800, unpaidAmount: 0, supplierCode: 'TEST' }
  const invoice = { requestNo: 'AP01', payableNo: 'AP01', orderNos: [], status: 'ISSUED', version: 6,
    businessType: 'SUPPLIER_PAYABLE', hasFile: true, actions: ['invoiceDone.preview'], files: [
      { current: true, versionNo: 2, fileName: '新版.pdf', uploadedByName: '上传员工', uploadedAt: '2026-12-20T16:17:45Z' },
      { current: false, versionNo: 1, fileName: '旧版.png', invoiceNo: '007', uploadedByName: null, uploadedAt: null },
    ] }
  let response = invoice
  let reads = 0
  const calls = []
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url)
    if (url.includes('/invoices/')) {
      reads++
      assert.equal(url, '/api/admin/v1/finance/invoices/AP01')
      return Response.json(response)
    }
    if (url.includes('/payables/')) return Response.json({ account, history: [] })
    return Response.json({})
  })
  const labels = { finance_invoice_status: [
    { code: 'NOT_APPLIED', label: '未申请' }, { code: 'PENDING', label: '待开票' }, { code: 'ISSUED', label: '已开票' },
  ] }
  let state
  async function render(readonly = false, replace = false) {
    const app = replace ? createSSRApp(Dialog, { payable: account, mode: 'upload' })
      : createSSRApp(Ledger, { payableNo: 'AP01', mode: 'view', readonly, labels })
    app.mixin({ async serverPrefetch() {
      if (this.$options.__name === 'LedgerDialog') await this.$.setupState.load()
      if (this.$options.__name === 'SupplierInvoiceFiles') {
        state = this.$.setupState
        await state.load()
      }
    } })
    return (await renderToString(app)).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
  }
  permissions.add('payables')
  permissions.add('payables.invoice')
  for (const partial of ['invoiceDone', 'invoiceDone.preview']) {
    permissions.add(partial)
    assert.doesNotMatch(await render(), /新版.pdf|旧版.png|上传员工|发票查看|查看发票/)
    assert.doesNotMatch(await render(false, true), /新版.pdf|旧版.png|上传员工/)
    permissions.delete(partial)
  }
  assert.equal(reads, 0)
  permissions.add('invoiceDone')
  permissions.add('invoiceDone.preview')
  const visible = await render()
  assert.match(visible, /当前文件 新版.pdf 发票查看 下载原件 上传人 上传员工 上传时间 2026-12-21 00:17:45 附件记录版本 V2/)
  assert.match(visible, /发票附件与登记历史（1 条） 原文件 · V1 · 旧版.png 原发票号码 007 .*上传人 - · 上传时间 - 替换时间 2026-12-21 00:17:45 · 操作人 上传员工 发票查看 下载原件/)
  assert.match(visible, /发票状态 已开票/)
  assert.doesNotMatch(visible, /上传发票|确认付款|补传付款凭证/)
  const linked = await render(true)
  assert.match(linked, /当前文件 新版.pdf/)
  assert.doesNotMatch(linked, /重新上传发票|确认付款|补传付款凭证|查看发票/)
  const replace = await render(false, true)
  assert.match(replace, /选择 1 张发票图片.*当前文件 新版.pdf.*保存新图片后才替换/)
  assert.doesNotMatch(replace, /旧版.png|上传员工/)
  assert.equal(reads, 3)
  assert.equal(calls.some(url => url.includes('/files/')), false)
  const late = state.load()
  state.reset()
  await late
  assert.equal(state.versions, undefined)

  for (const invalid of [{ actions: [] }, { payableNo: 'AP02' }, { version: 7 }]) {
    response = { ...invoice, ...invalid }
    const html = await render(true)
    assert.match(html, /重试/)
    assert.doesNotMatch(html, /新版.pdf|旧版.png|上传员工/)
  }
  const before = reads
  account.invoiceRequestNo = 'AP02'
  assert.match(await render(), /关联异常/)
  assert.doesNotMatch(await render(), /重新上传发票/)
  account.invoiceStatus = 'PENDING'
  account.invoiceRequestNo = account.payableNo
  assert.doesNotMatch(await render(), /上传发票/)
  assert.match(await render(), /发票状态 待开票.*当前文件 未上传/)
  account.invoiceStatus = 'NOT_APPLIED'
  account.invoiceRequestNo = null
  const none = await render()
  assert.doesNotMatch(none, /上传发票/)
  assert.match(none, /发票状态 尚未上传 发票号码 未登记 开票日期 未登记 当前文件 未上传/)
  assert.doesNotMatch(none, /未申请|待开票|查看发票|重新上传发票|下载原件/)
  assert.doesNotMatch(await render(true), /上传发票/)
  account.status = 'CLOSED'
  assert.doesNotMatch(await render(), /上传发票/)
  assert.equal(reads, before)
})

test('待开进项按应付单号查询，申请列留空、关联列可反查，专票选项在前', async t => {
  const { vite, permissions } = await invoiceComponents(t)
  const { default: List } = await vite.ssrLoadModule('/src/views/InvoiceList.vue')
  permissions.add('invoicePending')
  permissions.add('payables')
  const payableNo = 'AP-TEST-01'
  const businessType = 'SUPPLIER_PAYABLE'
  const row = { payableNo, requestNo: payableNo, orderNos: [], businessType, status: 'PENDING', totalAmount: 115,
    taxRate: '13%', invoiceType: 'VAT_NORMAL', actions: [], applicant: '示例供应商', title: '示例抬头' }
  const query = t.mock.method(globalThis, 'fetch', async url => {
    const q = new URL(String(url), 'https://example.invalid').searchParams
    if (!q.has('businessType')) {
      assert.equal(q.get('status'), 'PENDING')
      assert.equal(q.has('keyword'), false)
      return Response.json({ page: 1, size: 10, total: 3, items: [],
        stats: { orderCount: 2, supplierCount: 1, totalAmount: 375, taxRates: [{ taxRate: '13%', count: 3 }] } })
    }
    assert.deepEqual([q.get('status'), q.get('keyword'), q.get('businessType')], ['PENDING', payableNo, businessType])
    return Response.json({ page: 1, size: 10, total: 1, items: [row],
      stats: { orderCount: 0, supplierCount: 1, totalAmount: 115, taxRates: [{ taxRate: '13%', count: 1 }] } })
  })
  const app = createSSRApp(List, { status: 'PENDING' }).provide(routeLocationKey, { meta: {} })
  app.mixin({ async serverPrefetch() {
    if (this.$options.__name !== 'InvoiceList') return
    const state = this.$.setupState
    state.labels = { ...state.labels, business: { SUPPLIER_PAYABLE: '供应商账款' },
      type: { VAT_NORMAL: '增值税普通发票', VAT_SPECIAL: '增值税专用发票' }, status: { PENDING: '待开票' } }
    state.ready = true
    await state.load(1, { keyword: ' ' + payableNo + ' ', businessType })
  } })
  const html = await renderToString(app)
  assert.equal(query.mock.callCount(), 2)
  assert.match(html, /¥375.00/)
  assert.match(html, /增值税专用发票.*增值税普通发票/s)
  const cells = [...html.matchAll(/<td\b[^>]*>(.*?)<\/td>/gs)].map(m => m[1].replace(/<[^>]*>/g, '').trim())
  assert.equal(cells.length, 13)
  assert.deepEqual(cells.slice(1, 4), ['-', '供应商账款', '示例供应商'])
  assert.equal(cells[4], payableNo)
  assert.equal(cells[7], '¥115.00')
  assert.equal(cells[11], '待开票')
  assert.equal(cells[12], '查看')
})

test('两个发票列表每次查询立即清空旧行和统计，保留表头，成功后只展示本次结果', async t => {
  const { vite, permissions } = await invoiceComponents(t)
  const { default: List } = await vite.ssrLoadModule('/src/views/InvoiceList.vue')
  const page = no => ({ page: 1, size: 10, total: 1, stats: { orderCount: 1, supplierCount: 0, totalAmount: 115 },
    items: [{ requestNo: no, orderNos: ['DD100'], businessType: 'MERCHANT_ORDER', actions: [] }] })
  const query = t.mock.method(globalThis, 'fetch', async () => Response.json(page('KP-NEW')))
  for (const [menu, status] of [['invoicePending', 'PENDING'], ['invoiceDone', 'ISSUED']]) {
    permissions.add(menu)
    const app = createSSRApp(List, { status }).provide(routeLocationKey, { meta: {} })
    app.mixin({ async serverPrefetch() {
      if (this.$options.__name !== 'InvoiceList') return
      const state = this.$.setupState
      state.ready = true
      state.table = page('KP-OLD')
      state.summary = state.table.stats
      const result = state.changeTab('MERCHANT_ORDER')
      assert.equal(state.table, undefined)
      assert.equal(state.summary, undefined)
      assert.equal(state.applied.businessType, 'MERCHANT_ORDER')
      assert.equal(state.filters.businessType, state.applied.businessType)
      assert.equal(state.listing.busy.value, true)
      await state.load(1) // 列表请求期间重复触发不重复拉取
      await result
    } })
    const html = await renderToString(app)
    assert.match(html, /KP-NEW/)
    assert.doesNotMatch(html, /KP-OLD|正在加载发票/)
    for (const busy of [true, false]) {
      const pending = createSSRApp(List, { status }).provide(routeLocationKey, { meta: {} })
      pending.mixin({ serverPrefetch() {
        if (this.$options.__name !== 'InvoiceList') return
        const state = this.$.setupState
        state.listing.busy.value = busy
        state.listing.error.value = busy ? '' : '读取失败'
      } })
      const view = await renderToString(pending)
      assert.equal((view.match(/<th scope="col"/g) ?? []).length, 13)
      assert.match(view, busy ? /正在加载发票/ : /重试/)
      assert.doesNotMatch(view, /KP-OLD|暂无符合条件的数据/)
    }
  }
  assert.equal(query.mock.callCount(), 4) // 每个列表各读取一次筛选结果及一次全局统计
})
