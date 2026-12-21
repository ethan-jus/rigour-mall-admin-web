import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'
import { createSSRApp } from 'vue'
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
  const supplier = { row: { status: 'ISSUED', businessType: 'SUPPLIER_PAYABLE', payableNo: 'AP-1', orderNos: [] }, openingOrder: '' }
  const linked = await render('InvoiceRelations', supplier, ['invoiceDone', 'payables'])
  assert.match(linked, /应付单号.*<button [^>]*>AP-1/)
  const plain = await render('InvoiceRelations', supplier, ['invoiceDone', 'payables.invoice'])
  assert.match(plain, /应付单号.*AP-1/)
  assert.doesNotMatch(plain, /<button/)
  const payable = { payableNo: 'AP-BJ-01', amount: 7890, supplierName: '测试供应商', invoiceStatus: 'PENDING' }
  const codes = ['payables', 'payables.invoice']
  const upload = await render('InvoiceDialog', { mode: 'upload', payable }, codes)
  assert.match(upload, /发票号码（选填）/)
  assert.match(upload, /开票日期（选填）/)
  assert.match(upload, /选择 1 张发票图片/)
  assert.doesNotMatch(upload, /application\/pdf/)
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
  assert.doesNotMatch(noUpload, /保存上传发票|选择 1 张发票图片/)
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

test('发票台账按入口渲染详情、编辑、上传和删除，详情只按当前权限与有效动作提供入口', async t => {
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
  const row = { status: 'ISSUED', requestNo: 'KP001', title: '示例抬头', orderNos: ['DD1', 'DD2'],
    businessType: 'MERCHANT_ORDER', applicant: '申请人', totalAmount: 108.05, version: 1,
    actions: ['invoiceDone.preview', 'invoiceDone.replace'], hasFile: true,
    files: [{ current: true, versionNo: 1, fileName: '测试原件.pdf' }] }
  const labels = { type: {}, tax: {}, business: {}, status: { ISSUED: '已开票', PENDING: '待开票' }, taxHistory: {} }
  t.mock.method(globalThis, 'fetch', async () => Response.json(row))
  async function render(mode = 'view') {
    const app = createSSRApp({ render: () => h(Dialog, { requestNo: row.requestNo, stage: row.status,
      mode, labels, allowChange: true }, { related: ({ row }) => h(Relations, { row, detail: true, openingOrder: '' }) }) })
    app.mixin({ async serverPrefetch() {
      if (this.$options.__name === 'InvoiceDialog') await this.$.setupState.readDetail()
    } })
    return (await renderToString(app)).replace(/<!--[\s\S]*?-->/g, '')
  }
  permissions.add('invoiceDone')
  const limited = await render()
  assert.match(limited, /RECORD DETAIL · 已开票列表.*查看 · 示例抬头.*申请单号.*业务类型.*申请方.*关联商户订单.*DD1、DD2.*发票抬头.*纳税人识别号.*开票金额.*108.05.*发票类型.*税率.*0%.*当前状态.*申请时间.*发票号码.*开票日期.*发票原件.*接收邮箱.*记录 ID：KP001.*关闭/s)
  assert.doesNotMatch(limited, /查看关联订单完整详情|测试原件.pdf|编辑该记录/)
  for (const code of ['invoiceDone.preview', 'invoiceDone.replace', 'orders']) permissions.add(code)
  const historical = await render()
  assert.match(historical, /历史关联异常.*关联商户订单.*DD1、DD2.*测试原件.pdf/s)
  assert.doesNotMatch(historical, /查看关联订单完整详情|编辑该记录/)
  const refused = await render('upload')
  assert.match(refused, /历史关联异常/)
  assert.doesNotMatch(refused, /type="file"|保存上传发票/)
  row.orderNos = ['DD1']
  const issued = await render()
  assert.match(issued, /测试原件.pdf.*查看关联订单完整详情 →.*编辑该记录/s)
  assert.equal(issued.match(/查看关联订单完整详情/g)?.length, 1)
  assert.doesNotMatch(issued, /历史关联异常/)
  assert.match(await render('upload'), /替换发票原件.*保存上传发票/s)
  assert.doesNotMatch(issued, /确认删除|确认撤销|撤销申请|保存修改/)
  assert.doesNotMatch(await render('delete'), /确认删除|将从列表移除/)
  row.files = []
  assert.match(await render(), /已上传，原件版本待核对/)
  row.actions = []
  assert.doesNotMatch(await render(), /测试原件.pdf|编辑该记录/)
  Object.assign(row, { status: 'PENDING', hasFile: false, files: [], actions: ['invoicePending.edit', 'invoicePending.issue', 'invoicePending.delete'] })
  for (const code of ['invoicePending', ...row.actions]) permissions.add(code)
  assert.match(await render(), /RECORD DETAIL · 待开票列表.*编辑该记录/s)
  assert.match(await render('edit'), /EDIT RECORD.*编辑 · 待开票列表.*记录 ID：KP001.*保存修改/s)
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
    actions: ['invoiceDone.replace'] })
  permissions.add('payables')
  const supplier = await render()
  assert.match(supplier, /关联供应商账款.*AP1.*查看关联账款完整详情.*编辑该记录/s)
  assert.doesNotMatch(supplier, /历史关联异常|查看关联订单完整详情/)
  assert.match(await render('upload'), /type="file".*保存上传发票/s)
})
