import assert from 'node:assert/strict'
import test from 'node:test'
import { canOperateInvoice, invoiceOrderNo, invoiceOrderText, invoicePayableNo, supplierInvoiceVersions, validInvoiceOrders, exportInvoices, getInvoices, invoiceSummaryQuery, invoiceLabels, invoiceOriginal, invoiceTaxLabel, invoiceTaxOptions, invoiceTaxSummary, invoiceText, invoiceWriter, loadInvoiceLabels } from '../src/api/invoices.ts'
import { checkInvoiceFile, invoiceAccept } from '../src/views/invoiceFile.ts'

test('发票顶部按阶段汇总，切换业务、查询抬头和票种均需读取不带筛选的统计', () => {
  for (const businessType of ['MERCHANT_ORDER', 'SUPPLIER_PAYABLE']) {
    assert.equal(invoiceSummaryQuery({ businessType }), true)
  }
  assert.equal(invoiceSummaryQuery({ keyword: 'KP1' }), true)
  assert.equal(invoiceSummaryQuery({ invoiceType: 'VAT_SPECIAL' }), true)
  assert.equal(invoiceSummaryQuery({ keyword: '  ' }), false)
  assert.equal(invoiceSummaryQuery({}), false)
})

const pdf = (value = '%PDF-1.7\n%%EOF\n', name = '发票.PDF') => new File([value], name, { type: 'application/pdf' })

test('发票原件按入口校验后缀、空文件、大小、PDF 开头和结束标记', async () => {
  assert.match(invoiceAccept(false), /application\/pdf/)
  assert.doesNotMatch(invoiceAccept(true), /application\/pdf/)
  await checkInvoiceFile(pdf())
  await assert.rejects(checkInvoiceFile(pdf(), true), /JPG/)
  await assert.rejects(checkInvoiceFile(pdf('')), /不能为空/)
  await assert.rejects(checkInvoiceFile(pdf('%PDF-1.7')), /不完整/)
  await assert.rejects(checkInvoiceFile(pdf('图片\n%%EOF')), /不完整/)
  await assert.rejects(checkInvoiceFile(pdf(undefined, '发票.svg')), /请选择/)
  await assert.rejects(checkInvoiceFile(pdf(new Uint8Array(20 * 1024 * 1024 + 1))), /20 MB/)
  const image = new File([new Uint8Array(8 * 1024 * 1024 + 1)], '票据.png', { type: 'image/png' })
  await assert.rejects(checkInvoiceFile(image), /8 MB/)
})

test('发票权限取页面、动作与单据允许操作的交集，已开票禁止编辑删除', () => {
  const permissions = new Set(['invoiceDone', 'invoiceDone.preview', 'invoicePending', 'invoicePending.edit'])
  const can = p => permissions.has(p)
  const pending = { status: 'PENDING', businessType: 'MERCHANT_ORDER', orderNos: ['DD1'], actions: ['invoicePending.edit', 'invoicePending.issue'] }
  assert.equal(canOperateInvoice(pending, 'invoicePending.edit', can), true)
  assert.equal(canOperateInvoice(pending, 'invoicePending.issue', can), false)
  assert.equal(canOperateInvoice(pending, 'invoicePending.delete', () => true), false)
  assert.equal(canOperateInvoice(pending, 'invoicePending.issue', () => true), true)
  const missingBill = { ...pending, actions: ['invoicePending.edit'] }
  assert.equal(canOperateInvoice(missingBill, 'invoicePending.issue', () => true), false)
  const issued = { status: 'ISSUED', actions: [...pending.actions, 'invoiceDone.preview'] }
  assert.equal(canOperateInvoice(issued, 'invoicePending.edit', can), false)
  assert.equal(canOperateInvoice(issued, 'invoiceDone.preview', can), true)
  assert.equal(canOperateInvoice({ ...issued, actions: null }, 'invoiceDone.preview', can), false)
  assert.equal(canOperateInvoice({ ...pending, status: 'UNKNOWN' }, 'invoicePending.edit', can), false)
  permissions.delete('invoiceDone')
  assert.equal(canOperateInvoice(issued, 'invoiceDone.preview', can), false)
})

test('商户发票严格校验原关联数组，异常单仅可按权限撤销申请或查看原件，供应商按账款处理', () => {
  const actions = ['invoicePending.edit', 'invoicePending.issue', 'invoicePending.delete', 'invoiceDone.preview', 'invoiceDone.replace']
  const pending = { status: 'PENDING', businessType: 'MERCHANT_ORDER', orderNos: ['DD1'], actions }
  const issued = { ...pending, status: 'ISSUED' }
  const can = () => true
  for (const no of ['A', 'DD-01_2', 'D'.repeat(32)]) {
    assert.equal(validInvoiceOrders([no]), true)
    assert.equal(invoiceOrderNo({ ...pending, orderNos: [no] }), no)
  }
  assert.equal(canOperateInvoice(pending, 'invoicePending.issue', can), true)
  assert.equal(canOperateInvoice(issued, 'invoiceDone.replace', can), true)
  for (const orderNos of [null, undefined, 'DD1', [], [''], ['  '], [null], [1], ['D'.repeat(33)], ['DD/1'],
    ['DD1', 'DD2'], ['DD1', 'DD1'], ['DD1', ''], [null, 'DD1'], Array.from({ length: 50 }, (_, i) => 'DD' + i)]) {
    const application = { ...pending, orderNos }
    const invoice = { ...issued, orderNos }
    assert.equal(validInvoiceOrders(orderNos), false)
    assert.equal(invoiceOrderNo(application), undefined)
    assert.equal(canOperateInvoice(application, 'invoicePending.issue', can), false)
    assert.equal(canOperateInvoice(application, 'invoicePending.edit', can), false)
    assert.equal(canOperateInvoice(application, 'invoicePending.delete', can), true)
    assert.equal(canOperateInvoice(application, 'invoicePending.delete', code => code !== 'invoicePending.delete'), false)
    assert.equal(canOperateInvoice(invoice, 'invoicePending.delete', can), false)
    assert.equal(canOperateInvoice(invoice, 'invoiceDone.replace', can), false)
    assert.equal(canOperateInvoice(invoice, 'invoiceDone.preview', can), true)
  }
  assert.equal(invoiceOrderText(['DD2', 'DD1', '', null, 'DD2']), 'DD2、DD1、-、-、DD2')
  assert.equal(invoiceOrderText(null), '-')
  assert.equal(canOperateInvoice({ ...pending, payableNo: 'AP1' }, 'invoicePending.issue', can), false)
  const supplier = { ...issued, businessType: 'SUPPLIER_PAYABLE', requestNo: 'AP1', payableNo: 'AP1', orderNos: [] }
  assert.equal(canOperateInvoice(supplier, 'invoiceDone.replace', can), true)
  assert.equal(canOperateInvoice({ ...supplier, payableNo: null }, 'invoiceDone.replace', can), false)
  assert.equal(canOperateInvoice({ ...supplier, status: 'PENDING' }, 'invoicePending.delete', can), false)
})

test('供应商已开进项须唯一关联同一应付单，关联异常不得跳转、取件或更正', () => {
  const actions = ['invoiceDone.preview', 'invoiceDone.replace']
  const can = code => ['invoiceDone', ...actions].includes(code)
  const row = { status: 'ISSUED', businessType: 'SUPPLIER_PAYABLE', requestNo: 'AP1',
    payableNo: 'AP1', orderNos: [], hasFile: true, actions }
  assert.equal(invoicePayableNo(row), 'AP1')
  for (const action of actions) assert.equal(canOperateInvoice(row, action, can), true)
  for (const fields of [{ payableNo: 'AP2' }, { requestNo: 'AP2' }, { payableNo: null },
    { payableNo: ' AP1', requestNo: ' AP1' }, { payableNo: '', requestNo: '' },
    { orderNos: ['DD1'] }, { orderNos: ['DD1', 'DD1'] }, { orderNos: null }, { orderNos: undefined }]) {
    const invalid = { ...row, ...fields }
    assert.equal(invoicePayableNo(invalid), undefined)
    for (const action of actions) assert.equal(canOperateInvoice(invalid, action, can), false)
    assert.throws(() => supplierInvoiceVersions(invalid, 'AP1'), /不匹配/)
  }
})

test('供应商待开进项凭本页授权和单据动作登记，不允许错单、关闭后提交或通用修改', () => {
  const issue = 'invoicePending.issue'
  const row = { status: 'PENDING', businessType: 'SUPPLIER_PAYABLE', requestNo: 'AP01', payableNo: 'AP01',
    orderNos: [], hasFile: false, actions: [issue] }
  const grants = ['invoicePending', issue]
  const can = code => grants.includes(code)
  assert.equal(invoicePayableNo(row), 'AP01')
  assert.equal(invoiceOrderNo(row), undefined)
  assert.equal(canOperateInvoice(row, issue, can), true)
  for (const denied of grants) {
    const others = [...grants.filter(code => code !== denied), 'payables', 'payables.invoice']
    assert.equal(canOperateInvoice(row, issue, code => others.includes(code)), false)
  }
  for (const fields of [{ payableNo: null }, { payableNo: 'AP02' }, { requestNo: 'AP02' },
    { orderNos: null }, { orderNos: ['DD1'] }, { payableNo: ' ', requestNo: ' ' }]) {
    assert.equal(invoicePayableNo({ ...row, ...fields }), undefined)
    assert.equal(canOperateInvoice({ ...row, ...fields }, issue, can), false)
  }
  for (const fields of [{ actions: [] }, { actions: null }, { hasFile: true }, { status: 'ISSUED' }]) {
    assert.equal(canOperateInvoice({ ...row, ...fields }, issue, can), false)
  }
  for (const code of ['invoicePending.edit', 'invoicePending.delete', 'invoiceDone.replace']) {
    assert.equal(canOperateInvoice({ ...row, actions: [code] }, code, () => true), false)
  }
  const issued = { ...row, status: 'ISSUED', actions: ['invoiceDone.replace'] }
  assert.equal(canOperateInvoice(issued, 'invoiceDone.replace', code => ['invoiceDone', 'invoiceDone.replace'].includes(code)), true)
})

test('供应商附件按应付单和版本反查，跨单、重版、无权和历史缺档均不得串用其他原件', async t => {
  const row = {
    status: 'ISSUED', businessType: 'SUPPLIER_PAYABLE', requestNo: 'AP01', payableNo: 'AP01', orderNos: [],
    actions: ['invoiceDone.preview'], hasFile: true, files: [
      { versionNo: 1, current: false }, { versionNo: 4, current: true, uploadedByName: '操作员' },
      { versionNo: 3, current: false, uploadedByName: null },
    ],
  }
  const { current, history } = supplierInvoiceVersions(row, 'AP01')
  assert.equal(current.versionNo, 4)
  assert.deepEqual(history.map(({ file }) => file.versionNo), [3, 1])
  assert.equal(history[0].successor.uploadedByName, '操作员')
  assert.equal(history[1].successor, undefined)
  assert.equal(supplierInvoiceVersions({ ...row, hasFile: false, files: [] }, 'AP01'), undefined)
  const calls = []
  let response = row
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url)
    return url.includes('/files/') ? new Response('原件') : Response.json(response)
  })
  for (const mismatch of [{ businessType: 'MERCHANT_ORDER' }, { orderNos: ['DD01'] }, { actions: [] },
    { payableNo: 'AP02' }, { files: [] }, { hasFile: false }, { files: [row.files[0]] },
    { files: [row.files[1], row.files[1]] }, { files: [...row.files, row.files[0]] }]) {
    response = { ...row, ...mismatch }
    await assert.rejects(invoiceOriginal('AP01', 1, 'AP01'), /不匹配|不可查看|版本异常/)
  }
  assert.equal(calls.some(url => url.includes('/files/')), false)
  for (const mismatch of [{ payableNo: 'AP02' }, { orderNos: ['DD01'] }]) {
    response = { ...row, ...mismatch }
    await assert.rejects(invoiceOriginal('AP01', 3), /不匹配/)
  }
  assert.equal(calls.some(url => url.includes('/files/')), false)
  response = row
  await invoiceOriginal('AP01', 3, 'AP01')
  assert.equal(calls.at(-1), '/api/admin/v1/finance/invoices/AP01/files/3')
})

test('单据类型、税率和票种使用不同字典，停用税率可回显不可选，缺失分组提示重试', async t => {
  const dict = {
    finance_invoice_status: [{ code: 'PENDING', label: '待开票' }],
    finance_invoice_document_type: [{ code: 'NORMAL', label: '普通票' }],
    finance_invoice_type: [{ code: 'VAT_NORMAL', label: '增值税普通发票' }],
    finance_invoice_business_type: [{ code: 'MERCHANT_ORDER', label: '商户订单' }],
    tax_rate: [{ code: '13%', label: '13%' }, { code: '10%', label: '旧税率', enabled: false }],
  }
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(new URL(url, 'http://localhost').searchParams.get('history'), 'true')
    assert.deepEqual(new URL(url, 'http://localhost').searchParams.get('codes').split(',').sort(), Object.keys(dict).sort())
    return Response.json(dict)
  })
  const labels = await loadInvoiceLabels()
  assert.deepEqual(labels.tax, { '13%': '13%' })
  assert.equal(labels.taxHistory['10%'], '旧税率')
  assert.equal(labels.type.VAT_NORMAL, '增值税普通发票')
  assert.equal(labels.document.NORMAL, '普通票')
  dict.finance_invoice_status = []
  await assert.rejects(loadInvoiceLabels(), /字典不完整/)
})

test('发票查询翻页与导出沿用同一组筛选条件，导出不限制当前页', async t => {
  const filters = { businessType: 'MERCHANT_ORDER', invoiceType: 'VAT_SPECIAL', keyword: ' 华中 & 华东 ' }
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { pathname, searchParams } = new URL(url, 'http://localhost')
    assert.equal(init.cache, 'no-store')
    assert.equal(pathname, '/api/admin/v1/finance/invoices' + (calls ? '/export' : ''))
    assert.deepEqual(Object.fromEntries(searchParams), {
      ...filters, keyword: filters.keyword.trim(), status: 'PENDING', ...(calls ? {} : { page: '3', size: '10' }),
    })
    calls++
    if (calls === 2) return new Response('', { status: 403 })
    return Response.json({ items: [], size: 10, total: 20, page: 3 })
  })
  assert.equal((await getInvoices('PENDING', filters, 3)).page, 3)
  await assert.rejects(exportInvoices('PENDING', filters), { status: 403 })
  assert.equal(calls, 2)
})

test('弱网按原键重试，替换原件可修改或清空票面资料，供应商账款带版本上传', async t => {
  const writer = invoiceWriter()
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, { headers, method, body }) => {
    assert.equal(method, 'POST')
    assert.equal(headers.has('Content-Type'), false)
    calls.push({ url, key: headers.get('Idempotency-Key'), body })
    if (calls.length === 1) throw new Error('网络超时')
    return Response.json({ requestNo: 'FP01' })
  })
  const initial = pdf()
  const issue = file => writer.issue('FP01', 3, file, ' 2026120001 ', '2026-12-15')
  await assert.rejects(issue(initial), /网络超时/)
  assert.equal((await issue(initial)).requestNo, 'FP01')
  await issue(pdf())
  const replacement = pdf()
  await writer.replace('FP01', 4, replacement, ' 票号/123 ', '2026-12-16')
  await writer.supplier('PAY/02', 7, new File(['img'], '原件.png'), '', '')
  await writer.replace('FP01', 4, replacement, '', '')
  assert.ok(calls[0].key)
  assert.equal(calls[0].key, calls[1].key)
  assert.notEqual(calls[1].key, calls[2].key)
  assert.match(calls[1].url, /FP01\/issue$/)
  assert.equal(calls[1].body.get('invoiceNo'), '2026120001')
  assert.equal(calls[1].body.get('issuedAt'), '2026-12-15')
  assert.equal(calls[1].body.get('version'), '3')
  assert.match(calls[3].url, /FP01\/file$/)
  assert.equal(calls[3].body.get('invoiceNo'), '票号/123')
  assert.equal(calls[3].body.get('issuedAt'), '2026-12-16')
  assert.match(calls[4].url, /supplier\/PAY%2F02$/)
  for (const call of calls.slice(4)) {
    assert.equal(call.body.get('invoiceNo'), '')
    assert.equal(call.body.get('issuedAt'), '')
  }
  assert.equal(calls[4].body.get('version'), '7')
})

test('申请修改和删除核对版本，防重键随表单内容变化，冲突和删除失败不当作成功', async t => {
  const writer = invoiceWriter()
  const keys = new Set()
  t.mock.method(globalThis, 'fetch', async (url, { method, body, headers }) => {
    keys.add(headers.get('Idempotency-Key'))
    if (method === 'DELETE') {
      assert.match(url, /FP01\?version=8$/)
      assert.equal(body, undefined)
      return new Response('', { status: 404 })
    }
    assert.equal(method, 'PUT')
    assert.equal(headers.get('Content-Type'), 'application/json')
    assert.equal(JSON.parse(body).version, 7)
    if (keys.size === 1) return new Response('', { status: 409 })
    return Response.json({ requestNo: 'FP01' })
  })
  await assert.rejects(writer.edit('FP01', { title: '修改前', version: 7 }), { status: 409 })
  assert.equal((await writer.edit('FP01', { title: '修改后', version: 7 })).requestNo, 'FP01')
  await assert.rejects(writer.remove('FP01', 8), { status: 404 })
  assert.equal(keys.size, 3)
})

test('私桶原件按次核验申请及权限，指定历史版本不串件，原件缺失、空响应或越权禁止预览', async t => {
  const calls = []
  const row = { requestNo: 'FP01', status: 'ISSUED', actions: ['invoiceDone.preview'], files: [
    { versionNo: 1, current: false, url: 'https://old.invalid' },
    { versionNo: 2, current: true, url: 'https://new.invalid' },
  ] }
  t.mock.method(globalThis, 'fetch', async (url, { cache }) => {
    assert.equal(cache, 'no-store')
    assert.match(url, /^\/api\/admin\/v1\/finance\/invoices\/FP01/)
    calls.push(url.split('FP01')[1])
    if (url.endsWith('/files/1')) return new Response('第一版')
    if (url.endsWith('/files/2')) return new Response('第二版')
    if (url.endsWith('/files/3')) return new Response('')
    return Response.json(row)
  })
  assert.equal(await (await invoiceOriginal('FP01')).body.text(), '第二版')
  assert.equal(await (await invoiceOriginal('FP01', 1)).body.text(), '第一版')
  assert.deepEqual(calls, ['', '/files/2', '', '/files/1'])
  await assert.rejects(invoiceOriginal('FP01', 3), /未找到/)
  row.files.push({ versionNo: 3, current: false })
  await assert.rejects(invoiceOriginal('FP01', 3), /未取到/)
  const files = row.files
  for (const broken of [[...files, { versionNo: 3, current: true }], [...files, { versionNo: 2, current: false }],
    [{ versionNo: 0, current: true }]]) {
    row.files = broken
    const before = calls.length
    await assert.rejects(invoiceOriginal('FP01'), /版本不明确/)
    assert.deepEqual(calls.slice(before), [''])
  }
  row.files = files
  row.actions = []
  await assert.rejects(invoiceOriginal('FP01'), /不可查看/)
  row.requestNo = 'FP02'
  await assert.rejects(invoiceOriginal('FP01'), /编号不匹配/)
})

test('只读票面缺值和通用日期空值使用半角短横线，票号前导零、零金额和税率正常显示', () => {
  for (const text of [undefined, null, '', '  ', '—']) assert.equal(invoiceText(text), '-')
  assert.equal(invoiceText('00000123'), '00000123')
  assert.equal(invoiceText(0), '0')
  assert.equal(invoiceText(invoiceTaxLabel({}, null)), '0%')
  assert.equal(invoiceText(invoiceTaxLabel({ E: '免税' }, 'E')), '免税')
})

test('税率字典缺失时仍能查看账款，有编码的历史税率不误报 0%', () => {
  for (const missing of [null, undefined]) {
    assert.equal(invoiceTaxLabel(missing, 'B'), '未识别')
    assert.equal(invoiceTaxLabel(missing, '0%'), '0%')
    assert.equal(invoiceTaxLabel(missing, null), '0%')
  }
})

test('发票与供应商账款缺失税率按 0% 展示，免税、历史税率和未知编码保留区别', () => {
  const tax_rate = [{ code: 'A', label: '13%' }, { code: 'B', label: '9%', enabled: false }, { code: 'C', label: '免税' }]
  for (const labels of [tax_rate, invoiceLabels({ tax_rate }).taxHistory]) {
    for (const code of [undefined, null, '', '  ', '—', '0%']) assert.equal(invoiceTaxLabel(labels, code), '0%')
    assert.equal(invoiceTaxLabel(labels, 'A'), '13%')
    assert.equal(invoiceTaxLabel(labels, 'B'), '9%')
    assert.equal(invoiceTaxLabel(labels, 'C'), '免税')
    assert.equal(invoiceTaxLabel(labels, 'OLD'), '未识别')
  }
})

test('发票税率分布合并缺失和已有 0%，按税率分别展示张数，空结果不生成零税率', () => {
  const labels = { A: '13%', B: '9%', C: '13%', Z: '0%' }
  const empty = { value: '-', foot: '按商品与供应商', detail: '' }
  assert.deepEqual(invoiceTaxSummary(labels), empty)
  assert.deepEqual(invoiceTaxSummary(labels, [{ taxRate: null, count: 0 }]), empty)
  const zero = { value: '0%', foot: '0% 5 张', detail: '0% 5 张' }
  assert.deepEqual(invoiceTaxSummary(labels, [{ taxRate: '0%', count: 5 }]), zero)
  assert.deepEqual(invoiceTaxSummary(labels, [null, '', '—', 'Z', '0%'].map(taxRate => ({ taxRate, count: 1 }))), zero)
  const rates = [{ taxRate: '—', count: 5 }, { taxRate: 'A', count: 2 }]
  assert.deepEqual(invoiceTaxSummary(labels, rates), {
    value: '13% / 0%', foot: '13% 2 张 · 0% 5 张', detail: '13% 2 张 · 0% 5 张',
  })
  const summary = invoiceTaxSummary(labels, [...rates, { taxRate: 'B', count: 1 }, { taxRate: 'C', count: 3 }, { taxRate: 'OLD', count: 2 }])
  assert.equal(summary.value, '13% / 9% / 0%')
  assert.equal(summary.foot, '13% 5 张 · 9% 1 张 · 0% 5 张 · 未识别 2 张')
  assert.equal(invoiceTaxSummary(labels, [{ taxRate: 'OLD', count: 2 }]).value, '未识别')
})

test('编辑税率保留未填写原值，字典没有 0% 时不能新增该值，历史值只读', async t => {
  const labels = invoiceLabels({ tax_rate: [{ code: '13%', label: '13%' }, { code: 'OLD', label: '9%', enabled: false }] })
  const saved = []
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    saved.push(JSON.parse(body).taxRate)
    return Response.json({ requestNo: 'FP01' })
  })
  const writer = invoiceWriter()
  for (const original of [null, '', '  ']) {
    const options = invoiceTaxOptions(labels, original)
    assert.equal(options[0].label, '未填写（按 0% 展示）')
    assert.deepEqual(options.map(o => o.code), [original, '13%'])
    await writer.edit('FP01', { title: '编辑抬头', taxRate: options[0].code, version: 7 })
  }
  assert.deepEqual(saved, [null, '', '  '])
  assert.deepEqual(invoiceTaxOptions(labels, '0%')[1], { code: '0%', label: '0%（原值）', disabled: true })
  assert.deepEqual(invoiceTaxOptions(labels, 'OLD')[1], { code: 'OLD', label: '9%（原值）', disabled: true })
  const active = invoiceLabels({ tax_rate: [{ code: '0%', label: '0%' }] })
  assert.deepEqual(invoiceTaxOptions(active, null).map(o => o.code), [null, '0%'])
})

test('首次重开仅允许最后一笔全冲记录，未关联申请时不携带恢复参数', async () => {
  const { canReopen, invoiceReopenPath } = await import('../src/api/invoices.ts')
  const row = { requestNo: 'KP1', orderNo: 'DD1', redNo: 'FP1', latest: true, reopenAmount: 17.8,
    noReissueNeeded: false, credited: '18.80', totalAmount: 18.8, reopenedRequestNo: null, reopenedStatus: null }
  assert.equal(canReopen(row, () => true), true)
  assert.equal(invoiceReopenPath(row), '/api/admin/v1/finance/invoices/reversals/FP1/reopen')
  assert.equal(canReopen(row, code => code !== 'invoiceDone.reopen'), false)
  for (const patch of [{ latest: false }, { noReissueNeeded: true }, { reopenAmount: null }, { credited: '18.79' }, { credited: '18.81' }, { reopenedRequestNo: 'KP1' },
    { reopenedVersion: 3 }, ...['PENDING', 'ISSUED', 'CANCELLED'].map(reopenedStatus => ({ reopenedStatus }))]) {
    assert.equal(canReopen({ ...row, ...patch }, () => true), false)
  }
})

test('恢复沿用已撤销重开申请号、撤销版本和两位小数净额，缺关联或无权时禁止操作', async () => {
  const { canReopen, invoiceReopenPath } = await import('../src/api/invoices.ts')
  const row = { requestNo: 'KP1', orderNo: 'DD1', redNo: 'FP2', latest: true, reopenAmount: 17.8, noReissueNeeded: false,
    credited: '18.80', totalAmount: 18.8, reopenedRequestNo: 'KP2', reopenedStatus: 'CANCELLED', reopenedVersion: 3 }
  const prefix = '/api/admin/v1/finance/invoices/reversals/FP2/reopen?restoreRequestNo=KP2&restoreVersion=3&restoreAmount='
  assert.equal(canReopen(row, () => true), true)
  assert.equal(invoiceReopenPath(row), prefix + '17.80')
  const large = '9999999999999999.99'
  assert.equal(invoiceReopenPath({ ...row, credited: large, totalAmount: large, reopenAmount: large }), prefix + large)
  for (const permission of ['invoiceDone', 'invoiceDone.reopen']) {
    assert.equal(canReopen(row, code => code !== permission), false)
  }
  for (const patch of [{ latest: false }, { noReissueNeeded: true }, { credited: 18.79 }, { credited: 18.81 },
    { orderNo: '' }, { requestNo: null }, { redNo: ' /' },
    ...[null, 'KP1', 'AP2', ' KP2', ''].map(reopenedRequestNo => ({ reopenedRequestNo })),
    ...[null, 'PENDING', 'ISSUED', 'NEED_SUPPLEMENT'].map(reopenedStatus => ({ reopenedStatus })),
    ...[undefined, null, 0, -1, 1.5, '3', Number.MAX_SAFE_INTEGER + 1].map(reopenedVersion => ({ reopenedVersion })),
    ...[null, 0, -1, 18.81, '0.001', ''].map(reopenAmount => ({ reopenAmount }))]) {
    assert.equal(canReopen({ ...row, ...patch }, () => true), false)
    assert.equal(invoiceReopenPath({ ...row, ...patch }), undefined)
  }
})

test('红冲记录保留截至本笔和原票当前累计的分位精度，旧接口缺少逐笔金额时不补算', async t => {
  const { reversalHistory } = await import('../src/api/invoices.ts')
  t.mock.method(globalThis, 'fetch', async () => new Response(
    '[{"amount":10000000000000.01,"creditedThroughReceipt":10000000000000.01,"credited":10000000000000.02},' +
    '{"amount":6.30,"credited":18.80}]',
    { headers: { 'Content-Type': 'application/json' } }
  ))
  const [first, legacy] = await reversalHistory('KP1', 1)
  assert.equal(first.creditedThroughReceipt, '10000000000000.01')
  assert.equal(first.credited, '10000000000000.02')
  assert.equal(legacy.creditedThroughReceipt, undefined)
  assert.equal(legacy.credited, 18.80)
})
