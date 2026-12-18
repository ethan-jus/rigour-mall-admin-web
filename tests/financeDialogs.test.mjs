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
  const merchant = { row: { status: 'PENDING', orderNos: ['DD-A', 'DD-B'] }, openingOrder: 'DD-A' }
  const links = await render('InvoiceRelations', merchant, ['invoicePending', 'orders'])
  assert.equal(links.match(/<button /g)?.length, 2)
  assert.equal(links.match(/正在打开/g)?.length, 1)
  assert.match(links, /aria-busy="true"[^>]*>DD-A/)
  assert.match(links, /aria-busy="false"[^>]*>DD-B/)
  for (const denied of [['invoicePending'], ['invoiceDone', 'orders']]) {
    const text = await render('InvoiceRelations', merchant, denied)
    assert.doesNotMatch(text, /<button|正在打开/)
    assert.match(text, /DD-A.*DD-B/)
  }
  const supplier = { row: { status: 'ISSUED', payableNo: 'AP-1', orderNos: [] }, openingOrder: '' }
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
