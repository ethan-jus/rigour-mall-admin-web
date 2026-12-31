import { formatFinanceAmount } from '../src/api/financeMoney.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canUploadPayableInvoice, exportLedger, getLedger, getLedgerDetail, ledgerDicts, ledgerWriter, uploadVoucher, voucherPreviewUrl,
} from '../src/api/ledgers.ts'
import { canCollect, collectionBlockReason, collectionTotal, ledgerForm, postedReceiptNo, receivableOverdueDays, receiptTransactionLabel, validateBatch, validateConfirmation } from '../src/views/ledgerForm.ts'

const credit = { receivableNo: 'AR01', status: 'OPEN', canConfirm: true, payMode: 'CREDIT', paidAmount: 0, unpaidAmount: 4.07, version: 7 }
const cash = { ...credit, receivableNo: 'AR02', payMode: 'CASH', transactionNo: 'WX02', transactionAmount: 4.07 }
const supplier = { payableNo: 'AP01', status: 'PARTIAL_PAID', canConfirm: true, unpaidAmount: 1280.50, version: 2 }
const form = { ...ledgerForm(credit), transactionNo: 'BANK01' }

test('进项按账款独立登记，未上传无需申请，已关联必须同单，关闭与缺权限禁止写入', () => {
  const grants = ['payables', 'payables.invoice']
  const can = code => grants.includes(code)
  for (const invoiceStatus of ['NOT_APPLIED', 'PENDING', 'ISSUED']) {
    const row = { ...supplier, invoiceStatus, invoiceRequestNo: invoiceStatus === 'NOT_APPLIED' ? null : 'AP01' }
    for (const status of ['OPEN', 'PARTIAL_PAID', 'PAID']) {
      assert.equal(canUploadPayableInvoice({ ...row, status }, can), true)
    }
    assert.equal(canUploadPayableInvoice({ ...row, status: 'CLOSED' }, can), false)
    assert.equal(canUploadPayableInvoice({ ...row, invoiceRequestNo: 'AP02' }, can), false)
    for (const grant of grants) assert.equal(canUploadPayableInvoice(row, k => k === grant), false)
  }
  assert.equal(canUploadPayableInvoice({ ...supplier, invoiceStatus: 'UNKNOWN' }, can), false)
})

test('账期单只能一次收齐未核销余额，不覆盖已核实的流水', () => {
  assert.equal(ledgerForm(credit).transactionNo, '')
  assert.deepEqual(validateConfirmation(credit, form), { version: 7, transactionNo: 'BANK01', amount: 4.07, fileKeys: [] })
  assert.throws(() => validateConfirmation(credit, { ...form, amount: '4.06' }), /一次全额/)
  assert.throws(() => validateConfirmation(credit, { ...form, amount: '4.08' }), /剩余金额/)
  const withChannel = { ...cash, payMode: 'CREDIT' }
  assert.equal(ledgerForm(withChannel).transactionNo, cash.transactionNo)
  assert.throws(() => validateConfirmation(withChannel, form), /流水号/)
})

test('现金收款只走自动核销，前端收到旧权限标记时也拒绝单笔和混批确认', () => {
  assert.equal(canCollect(credit), true)
  assert.equal(canCollect(cash), false)
  assert.throws(() => validateConfirmation(cash, ledgerForm(cash)), /自动核销/)
  assert.throws(() => validateBatch([{ account: credit, form }, { account: cash, form: ledgerForm(cash) }]), /AR02.*自动核销/)
  for (const change of [{ canConfirm: false }, { payMode: null }, { status: 'PAID' }, { status: 'CLOSED' },
    { status: 'PARTIAL_PAID' }, { paidAmount: 1 }, { unpaidAmount: 0 }]) {
    const account = { ...credit, ...change }
    assert.equal(canCollect(account), false)
    assert.throws(() => validateConfirmation(account, form), /不可确认/)
  }
})

test('供应商可多次付款，精确到分，不超过余额，拒绝负数、指数和超精度', () => {
  for (const amount of ['0.01', '0.10', '67', '1280.50']) {
    assert.equal(validateConfirmation(supplier, { ...form, amount }).amount, Number(amount))
  }
  for (const amount of ['', '-1', '0', '0.00', '0.009', '1280.51', '1e2', 'NaN', 'Infinity', '90071992547409.93']) {
    assert.throws(() => validateConfirmation(supplier, { ...form, amount }), /金额/)
  }
  for (const transactionNo of ['', ' ', ' A', 'A ', 'a\tb', 'A B', 'A\u0000B', 'x'.repeat(129)]) {
    assert.throws(() => validateConfirmation(supplier, { ...form, transactionNo }), /流水号/)
  }
  assert.equal(validateConfirmation(supplier, { ...form, transactionNo: 'z'.repeat(128) }).transactionNo.length, 128)
})

test('批量勾选说明禁选原因，已选余额逐笔按分相加', () => {
  assert.equal(collectionBlockReason(credit), '')
  assert.equal(collectionBlockReason({ ...cash, canConfirm: false, confirmBlockReason: '订单已取消或关闭' }), '订单已取消或关闭')
  assert.equal(collectionBlockReason({ ...credit, canConfirm: false, confirmBlockReason: '订单尚未放行' }), '订单尚未放行')
  assert.equal(canCollect({ ...credit, canConfirm: false, confirmBlockReason: '  ' }), false)
  assert.match(collectionBlockReason(cash), /系统自动核销/)
  assert.match(collectionBlockReason({ ...credit, status: 'PAID' }), /已结清/)
  assert.match(collectionBlockReason({ ...credit, status: 'CLOSED' }), /关闭/)
  assert.match(collectionBlockReason({ ...credit, status: 'PARTIAL_PAID' }), /已有收款/)
  assert.match(collectionBlockReason({ ...credit, canConfirm: false }), /不可确认/)
  assert.equal(collectionTotal([]), 0)
  assert.equal(collectionTotal([{ unpaidAmount: 0.1 }, { unpaidAmount: 0.2 }]), 0.3)
  assert.equal(collectionTotal([{ unpaidAmount: 0.001 }]), null)
  assert.equal(collectionTotal([{ unpaidAmount: Number.MAX_SAFE_INTEGER }]), null)
})

test('批量核销校验逐单回执、可核销笔数以及重复单据和流水', () => {
  const a = { account: credit, form }
  const b = { account: { ...cash, payMode: 'CREDIT' }, form: ledgerForm(cash) }
  assert.deepEqual(validateBatch([a, b]).map(x => x.receivableNo), ['AR01', 'AR02'])
  assert.throws(() => validateBatch([]), /100/)
  assert.throws(() => validateBatch([a, a]), /编号重复/)
  assert.throws(() => validateBatch([a, { ...a, account: { ...credit, receivableNo: 'AR03' } }]), /AR03.*流水号重复/)
  assert.throws(() => validateBatch([a, { ...b, form: { ...b.form, amount: '0.01' } }]), /AR02/)
  const hundred = Array.from({ length: 100 }, (_, i) => ({
    account: { ...credit, receivableNo: 'AR' + i }, form: { ...form, transactionNo: 'TX' + i },
  }))
  assert.equal(validateBatch(hundred).length, 100)
  assert.throws(() => validateBatch([...hundred, a]), /100/)
})

test('应收、应付分组取历史字典，缺项报错，不混用状态', async t => {
  t.mock.method(globalThis, 'fetch', async path => {
    const params = new URL(path, 'https://localhost').searchParams
    assert.equal(params.get('history'), 'true')
    return Response.json(Object.fromEntries(params.get('codes').split(',').map(k => [k, [{ code: 'X', label: k }]])))
  })
  assert.deepEqual(Object.keys(await ledgerDicts('receivables')), ['finance_receivable_status', 'trade_order_pay_mode'])
  assert.deepEqual(Object.keys(await ledgerDicts('payables')), ['finance_payable_status', 'settlement_mode', 'invoice_type', 'tax_rate', 'finance_invoice_status'])
  globalThis.fetch.mock.mockImplementation(async () => Response.json({ finance_payable_status: [] }))
  await assert.rejects(ledgerDicts('payables'), /字典不完整/)
})

test('分页和导出使用同一筛选条件，导出所有匹配行，详情按业务编号编码', async t => {
  const paths = []
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    paths.push(path)
    assert.equal(init.cache, 'no-store')
    return Response.json({ items: [], total: 0 })
  })
  const downloads = []
  globalThis.document = { createElement: () => ({ click() { downloads.push(this.download) } }) }
  t.after(() => { delete globalThis.document })
  const filters = { keyword: ' 台呢 & 球 ', status: 'OPEN', payMode: 'CREDIT', settlementMode: 'MONTHLY', invoiceStatus: 'PENDING' }
  for (const kind of ['receivables', 'payables']) {
    await getLedger(kind, filters, 2)
    await exportLedger(kind, filters)
    await getLedgerDetail(kind, 'A/B?1')
    const list = new URL(paths.shift(), 'https://localhost')
    assert.equal(list.searchParams.get('keyword'), '台呢 & 球')
    assert.equal(list.searchParams.get('page'), '2')
    assert.equal(list.searchParams.get('size'), '10')
    assert.equal(list.searchParams.get('status'), 'OPEN')
    assert.equal(list.searchParams.has('payMode'), kind === 'receivables')
    assert.equal(list.searchParams.has('settlementMode'), kind === 'payables')
    assert.equal(list.searchParams.get('invoiceStatus'), kind === 'payables' ? 'PENDING' : null)
    list.searchParams.delete('page')
    list.searchParams.delete('size')
    assert.equal(paths.shift(), list.pathname + '/export' + list.search)
    assert.equal(paths.shift(), list.pathname + '/A%2FB%3F1')
  }
  assert.deepEqual(downloads, ['订单账款台账.xlsx', '供应商付款台账.xlsx'])
})

test('网络失败后重试同一笔沿用防重键，更换内容或操作换键，版本冲突保留错误', async t => {
  const attempts = []
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(init.method, 'POST')
    attempts.push({ path, key: init.headers.get('Idempotency-Key'), body: JSON.parse(init.body) })
    if (attempts.length === 1) throw new TypeError('网络断开')
    if (attempts.length === 5) return Response.json({ detail: '版本冲突' }, { status: 409 })
    return Response.json({ confirmedCount: 1 })
  })
  const write = ledgerWriter()
  const payload = validateConfirmation(supplier, form)
  await assert.rejects(write.confirm('payables', 'AP01', payload), /网络断开/)
  assert.equal((await write.confirm('payables', 'AP01', payload)).confirmedCount, 1)
  await write.confirm('payables', 'AP01', { ...payload, amount: 1 })
  await write.supplement('AP01', 4, ['finance/test.png'])
  await assert.rejects(write.batch(validateBatch([{ account: credit, form }])), /版本冲突/)
  assert.ok(attempts[0].key)
  assert.equal(attempts[0].key, attempts[1].key)
  assert.equal(new Set(attempts.map(x => x.key)).size, 4)
  assert.match(attempts[0].path, /payables\/AP01\/confirm$/)
  assert.deepEqual(attempts[3].body, { version: 4, fileKeys: ['finance/test.png'] })
  assert.match(attempts[4].path, /receivables\/batch-confirm$/)
  assert.equal(attempts[4].body.items[0].receivableNo, 'AR01')
})

test('已入账凭证按单号和文件键重取预览链接，重签失败、错单和无权时不复用旧链接', async t => {
  const image = { file_key: 'proof.png', url: 'https://test.invalid/first' }
  const data = { account: credit, history: [{ attachments: [image] }] }
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(path, '/api/admin/v1/finance/receivables/AR01')
    assert.equal(init.cache, 'no-store')
    return Response.json(data)
  })
  const preview = () => voucherPreviewUrl('receivables', 'AR01', 'proof.png')
  assert.equal(await preview(), image.url)
  image.url = 'https://test.invalid/second'
  assert.equal(await preview(), image.url)
  image.url = 'http://test.invalid/unsafe'
  await assert.rejects(preview(), /预览/)
  data.account = supplier
  await assert.rejects(preview(), /账款/)
  data.account = credit
  data.history = []
  await assert.rejects(preview(), /凭证/)
  globalThis.fetch.mock.mockImplementation(async () => Response.json({}, { status: 403 }))
  await assert.rejects(preview(), /权限/)
})

test('收付款响应缺失或笔数异常时不提示核销成功', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ confirmedCount: 1 }))
  const write = ledgerWriter()
  await assert.rejects(write.batch([{ receivableNo: 'AR01' }, { receivableNo: 'AR02' }]), /回执/)
  globalThis.fetch.mock.mockImplementation(async () => Response.json({}))
  await assert.rejects(write.confirm('receivables', 'AR01', validateConfirmation(credit, form)), /回执/)
})

test('账款凭证走私桶专用接口，拒绝空文件、超限、错误类型、无权限和缺失文件键', async t => {
  const file = new File(['payload'], 'photo.png', { type: 'image/png' })
  const send = f => uploadVoucher('payables', 'AP01', f)
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(path, '/api/admin/v1/finance/payables/AP01/attachments')
    assert.equal(init.body.get('file').name, 'photo.png')
    return Response.json({ file_key: 'finance/photo.png', url: 'https://example.test/signed' })
  })
  await assert.rejects(send(new File([], 'empty.png', { type: 'image/png' })), /空文件/)
  await assert.rejects(send(new File(['text'], 'data.txt', { type: 'text/plain' })), /图片/)
  await assert.rejects(send(new File([new Uint8Array(8388609)], 'big.png', { type: 'image/png' })), /8 MB/)
  assert.equal(globalThis.fetch.mock.callCount(), 0)
  assert.equal((await send(file)).file_key, 'finance/photo.png')
  globalThis.fetch.mock.mockImplementation(async () => Response.json({}, { status: 403 }))
  await assert.rejects(send(file), /权限/)
  globalThis.fetch.mock.mockImplementation(async () => Response.json({}))
  await assert.rejects(send(file), /凭证文件标识/)
})

test('缺合同、金额冲突与退款阻断单笔及批量收款，提示本身不代替服务端操作授权', () => {
  for (const reason of ['订单缺少已签合同', '已退款', '应收金额与支付流水不一致']) {
    for (const canConfirm of [true, false]) {
      const account = { ...credit, canConfirm, confirmBlockReason: reason, receiptWarning: reason }
      assert.equal(canCollect(account), false)
      assert.equal(collectionBlockReason(account), reason)
      assert.throws(() => validateConfirmation(account, form), new RegExp(reason))
      assert.throws(() => validateBatch([{ account, form }]), new RegExp(reason))
    }
  }
  assert.equal(canCollect({ ...credit, receiptWarning: '请核对历史记录' }), true)
})

test('只有拦截原因时，单笔和批量仍被阻止，列表与详情不渲染内部诊断', async () => {
  const { readFile } = await import('node:fs/promises')
  for (const canConfirm of [false, true]) {
    const account = { ...credit, canConfirm, confirmBlockReason: '请核对应收余额与订单金额', receiptWarning: null }
    assert.equal(canCollect(account), false)
    assert.throws(() => validateConfirmation(account, form), /应收余额/)
    assert.throws(() => validateBatch([{ account, form }]), /应收余额/)
  }
  for (const file of ['pages/Receivables.vue', 'views/LedgerDialog.vue']) {
    const text = await readFile(new URL('../src/' + file, import.meta.url), 'utf8')
    assert.doesNotMatch(text.split('<template>')[1], /collectionNotice|receiptWarning|confirmBlockReason|collectionBlockReason/)
  }
})

test('有批量权限时固定显示选择列及已选合计，本页无可收账期单仅禁用操作', async () => {
  const { readFile } = await import('node:fs/promises')
  const page = await readFile(new URL('../src/pages/Receivables.vue', import.meta.url), 'utf8')
  assert.match(page, /<th v-if="canBatch" class="selection"/)
  assert.match(page, /<td v-if="canBatch" class="selection"/)
  assert.match(page, /:colspan="canBatch \? 15 : 14"/)
  assert.match(page, /<span class="batch-total" role="status">本页已选/)
  assert.match(page, /aria-label="全选本页可确认的账期订单" :disabled="!available.length"/)
  assert.match(page, /v-model="chosen" type="checkbox" :disabled="!canCollect\(row\)"/)
  assert.match(page, /:disabled="busy \|\| !selected.length"/)
})

test('账款列表与详情只展示未结清、无核验异常的账期逾期天数', () => {
  const row = { ...credit, overdueDays: 60 }
  assert.equal(receivableOverdueDays(row), 60)
  for (const changes of [{ receiptWarning: '合同不完整' }, { payMode: 'CASH' }, { status: 'CLOSED' }, { status: 'PAID' }, { overdueDays: -1 }]) {
    assert.equal(receivableOverdueDays({ ...row, ...changes }), 0)
  }
})

test('列表在应收单号下只展示已核销的收款原号，缺失或异常时不拿其他流水补位', () => {
  const row = { ...cash, status: 'PAID', paidAmount: 4.07, unpaidAmount: 0, receiptNo: 'SK123', paymentTxnNo: 'ZF456' }
  assert.equal(postedReceiptNo(row), 'SK123')
  assert.equal(postedReceiptNo({ ...row, payMode: 'CREDIT', receiptNo: 'HISTORY-12' }), 'HISTORY-12')
  assert.equal(postedReceiptNo({ ...row, transactionNo: null, receiptWarning: '缺少匹配的微信支付记录' }), 'SK123')
  for (const change of [{ receiptNo: null }, { receiptNo: '  ' },
    { status: 'CLOSED' }, { status: 'OPEN' }, { paidAmount: 0 }, { unpaidAmount: 2 }]) {
    assert.equal(postedReceiptNo({ ...row, ...change }), '')
  }
})

test('账期流水来源异常时不误标为银行收款，已核实的渠道保留原标签', () => {
  assert.equal(receiptTransactionLabel(cash), '微信交易号')
  assert.equal(receiptTransactionLabel(credit), '银行流水号')
  assert.equal(receiptTransactionLabel({ ...credit, paymentTxnNo: 'ZF01' }), '微信交易号')
  const unmatched = { ...credit, paidAmount: 4.07, status: 'PAID', receiptWarning: '缺少原流水' }
  assert.equal(receiptTransactionLabel(unmatched), '交易流水号')
  assert.equal(receiptTransactionLabel({ ...unmatched, paymentTxnNo: ' ' }), '交易流水号')
})

test('原始 JSON 大额保留到分，列表、勾选合计、回填和提交金额一致', async t => {
  const values = ['70368744177664.01', '9999999999999999.99']
  let value
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    if (init.method === 'POST') {
      assert.equal(JSON.parse(init.body).amount, value)
      return Response.json({ confirmedCount: 1 })
    }
    return new Response('{"items":[{"unpaidAmount":' + value + '}],"summary":{"totalAmount":' + value + '}}')
  })
  for (value of values) {
    const page = await getLedger('receivables', {})
    const row = { ...credit, ...page.items[0] }
    assert.equal(page.summary.totalAmount, value)
    assert.equal(ledgerForm(row).amount, value)
    assert.equal(collectionTotal([row]), value)
    assert.equal(formatFinanceAmount(row.unpaidAmount), value === values[0] ? '¥70,368,744,177,664.01' : '¥9,999,999,999,999,999.99')
    const command = validateConfirmation(row, { ...form, amount: value })
    await ledgerWriter().confirm('receivables', row.receivableNo, command)
    assert.throws(() => validateConfirmation(row, { ...form, amount: '70368744177664.02' }), /剩余金额|一次全额/)
  }
  assert.equal(collectionTotal(values.map(unpaidAmount => ({ unpaidAmount }))), '10070368744177664.00')
  assert.equal(collectionTotal([{ unpaidAmount: Number(values[0]) }]), null)
})

test('同一付款单多次补传均标明关联付款单号，不冒充独立补传编号', async t => {
  const { createServer } = await import('vite')
  const { createSSRApp } = await import('vue')
  const { renderToString } = await import('vue/server-renderer')
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    plugins: [{
      name: 'ledger-history-permissions', enforce: 'pre',
      resolveId(id) { if (id === '../router') return 'virtual:ledger-history-permissions' },
      load(id) {
        if (id === 'virtual:ledger-history-permissions') return "export const hasGlobalPermission = code => code === 'payables'"
      },
    }],
  })
  t.after(() => vite.close())
  const { default: Dialog } = await vite.ssrLoadModule('/src/views/LedgerDialog.vue')
  const account = { ...supplier, status: 'PAID', amount: 180, paidAmount: 180, unpaidAmount: 0, canConfirm: false }
  const history = [0, 1, 2].map(index => ({
    voucherNo: 'FK006', transactionNo: 'BANK003', amount: index ? null : 180,
    confirmedAt: '2026-12-21T08:00:0' + index + 'Z', operatorName: '财务', supplement: index > 0, attachments: [],
  }))
  t.mock.method(globalThis, 'fetch', async () => Response.json({ account, history }))
  const app = createSSRApp(Dialog, { payableNo: account.payableNo, mode: 'view', labels: {} })
  app.mixin({ async serverPrefetch() {
    if (this.$options.__name === 'LedgerDialog') await this.$.setupState.load()
  } })
  const text = (await renderToString(app)).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
  assert.match(text, /付款凭证记录 共 1 笔 .* 付款单号 FK006 .*付款凭证补传记录 共 2 笔/)
  assert.equal(text.match(/关联付款单号 FK006/g)?.length, 2)
  assert.doesNotMatch(text, /补传凭证编号/)
})
