import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'

test('批量收款、账期、合同与发票对话框按各自权限渲染，供应商换件不允许改动已开票资料', async t => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, watch: null },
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
  const batch = { items: [], labels: {} }
  assert.match(await render('BatchCollectionDialog', batch, ['receivables', 'receivables.batchConfirm']), /确认收款（0 笔）/)
  assert.doesNotMatch(await render('BatchCollectionDialog', batch, ['receivables']), /确认收款（0 笔）/)
  const credit = await render('OrderAccountSettingsDialog', { labels: {} }, ['orders.accountRules'])
  assert.match(credit, /保存账期规则/)
  assert.doesNotMatch(credit, /确认（保存待生效）/)
  const contract = await render('OrderAccountSettingsDialog', { labels: {} }, ['orders.contractTemplates'])
  assert.match(contract, /确认（保存待生效）/)
  assert.doesNotMatch(contract, /保存账期规则/)
  const file = { requestNo: 'FP01' }
  const denied = await render('InvoiceFileActions', file, ['invoiceDone.preview'])
  assert.doesNotMatch(denied, /发票查看|下载原件/)
  const granted = await render('InvoiceFileActions', file, ['invoiceDone.preview', 'invoiceDone'])
  assert.match(granted, /下载原件/)
  const payable = { payableNo: 'AP-BJ-01', amount: 7890, supplierName: '测试供应商', invoiceStatus: 'PENDING' }
  const codes = ['payables', 'payables.invoice']
  const upload = await render('InvoiceDialog', { mode: 'upload', payable }, codes)
  assert.match(upload, /发票号码（选填）/)
  assert.match(upload, /开票日期（选填）/)
  assert.match(upload, /选择 1 张发票图片/)
  assert.doesNotMatch(upload, /application\/pdf/)
  const replace = await render('InvoiceDialog', { mode: 'upload', payable: { ...payable, invoiceStatus: 'ISSUED' } }, codes)
  assert.match(replace, /替换供应商发票原件/)
  assert.doesNotMatch(replace, /发票号码（选填）|开票日期（选填）/)
  const noUpload = await render('InvoiceDialog', { mode: 'upload', payable }, ['payables'])
  assert.doesNotMatch(noUpload, /保存上传发票|选择 1 张发票图片/)
})
