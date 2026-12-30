import assert from 'node:assert/strict'
import test from 'node:test'
import { contractCopyHtml, contractFacts, printContractCopy, signedOriginal } from '../src/views/orderContractCopy.ts'
import { printFields } from '../src/views/orderPrint.ts'

const labels = {
  contractStatus: { SIGNED: '签署完成', PENDING_SIGN: '待签约' },
  payMode: { CASH: '现金支付', CREDIT: '账期支付' },
  creditRuleType: { COD: '货到付款' },
}
const contract = {
  orderNo: 'DD-TEST', contractNo: 'HT-TEST', templateCode: 'CT-TEST', versionNo: 7,
  title: '培训器材合同', content: '采购 10 个\n收货人 {{订单用户}}', unresolvedVariables: ['订单用户'],
  status: 'SIGNED', amount: 800, creditDays: 60, dueDate: '2027-02-01', signedAt: '2026-12-16T16:01:00Z',
  sealUrl: 'https://example.invalid/secret-seal',
  contractFile: { file_key: 'private-key', url: 'https://example.invalid/private-link' },
}

test('留存副本只展示原订单版本、当前记录状态和已标注的缺值，不泄露原件及电子章签名地址', () => {
  const facts = Object.fromEntries(contractFacts(contract, labels))
  assert.equal(facts['模板 / 版本'], 'CT-TEST · 第 7 版')
  assert.equal(facts['合同记录状态'], '签署完成')
  assert.equal(facts['签署时间'], '2026-12-17 00:01:00')
  assert.equal(facts['合同生效时间'], '—')
  assert.equal(facts['账期天数'], '60 天')
  const copy = contractCopyHtml(contract.orderNo, contract, labels)
  assert.match(copy, /订单合同留存副本/)
  assert.match(copy, /采购 10 个\n收货人 【订单用户未留存】/)
  assert.match(copy, /关联历史模板参考/)
  const frozen = contractCopyHtml(contract.orderNo, { ...contract, unresolvedVariables: [] }, labels)
  assert.match(frozen, /收货人 {{订单用户}}/)
  assert.doesNotMatch(frozen, /关联历史模板参考/)
  assert.match(copy, /甲方（采购方）　未留存名称.*乙方（供货方）　未留存名称/s)
  assert.match(copy, /甲方签署人　未留存姓名/)
  assert.doesNotMatch(copy, /secret-seal|private-key|private-link/)
})

test('下单生效时间和本人签署时间按各自时点显示在页面和留存副本', () => {
  const saved = { ...contract, effectiveAt: '2026-12-16T16:00:57Z' }
  const facts = Object.fromEntries(contractFacts(saved, labels))
  assert.equal(facts['合同生效时间'], '2026-12-17 00:00:57')
  assert.equal(facts['签署时间'], '2026-12-17 00:01:00')
  const copy = contractCopyHtml(saved.orderNo, saved, labels)
  assert.match(copy, /合同生效时间<\/dt><dd>2026-12-17 00:00:57/)
  assert.match(copy, /签署时间<\/dt><dd>2026-12-17 00:01:00/)
})

test('合同编号、标题、正文和占位符均按纯文本转义，未签、未留存字段及无权限场景不伪造数据', () => {
  const payload = '<img src=x onerror=alert(1)>'
  const current = { ...contract, title: '</title><script>alert(1)</script>', content: payload, templateCode: payload,
    partyAName: '采购方 A&B', partyBName: '供货方 ' + payload, signerName: '原签署人 ' + payload,
    unresolvedVariables: [payload], status: 'PENDING_SIGN', signedAt: null, amount: null, creditDays: null, dueDate: null }
  const copy = contractCopyHtml(current.orderNo, current, labels)
  assert.match(copy, /&lt;img src=x/)
  assert.match(copy, /采购方 A&amp;B.*供货方 &lt;img.*原签署人 &lt;img/s)
  assert.doesNotMatch(copy, /<script|<img|签署完成/)
  const facts = Object.fromEntries(contractFacts(current, labels))
  assert.equal(facts['合同记录状态'], '待签约')
  for (const name of ['签署时间', '合同金额', '账期天数', '账期到期日']) assert.equal(facts[name], '—')
  assert.throws(() => contractCopyHtml('DD-DIFFERENT', current, labels))
  assert.throws(() => contractCopyHtml(current.orderNo, { ...current, content: '  ' }, labels))
})

test('打印支付方式取订单留存档位，按公共字典区分货到付款、普通账期及现金', () => {
  function printed(settlementMode, termCode, creditDays) {
    const printed = printFields({ order: { orderNo: 'DD-TEST', settlementMode, termCode, creditDays }, items: [], amounts: {} }, labels)
    return Object.fromEntries(printed.facts)['支付方式']
  }
  assert.match(printed('CREDIT', 'COD', 1), /货到付款/)
  assert.match(printed('CREDIT', 'APR-60', 60), /账期支付.*60/)
  assert.equal(printed('CASH', null, null), '现金支付')
})

test('仅已签署合同且本次返回安全私链时才展示原件，缺原件和链接暂不可用分开说明', () => {
  assert.equal(signedOriginal(contract).url, contract.contractFile.url)
  assert.equal(signedOriginal({ ...contract, status: 'PENDING_SIGN' }).url, '')
  assert.match(signedOriginal({ ...contract, contractFile: null }).message, /未关联/)
  for (const url of [null, 'javascript:alert(1)', 'http://example.invalid', 'https://example:pass@example.invalid']) {
    const result = signedOriginal({ ...contract, contractFile: { url } })
    assert.equal(result.url, '')
    assert.match(result.message, /暂不可用/)
  }
})

test('合同打印保留文档到 afterprint，兼容提前返回、超时和浏览器抛错', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const target = Object.assign(new EventTarget(), { focus() {}, print() {} })
  let released = 0
  const release = () => { released++ }
  const dispose = printContractCopy(target, release)
  assert.equal(released, 0)
  target.dispatchEvent(new Event('afterprint'))
  dispose()
  assert.equal(released, 1)
  printContractCopy(target, release)
  t.mock.timers.tick(60_000)
  assert.equal(released, 2)
  target.print = () => { throw new Error('打印不可用') }
  assert.throws(() => printContractCopy(target, release), /打印不可用/)
  target.dispatchEvent(new Event('afterprint'))
  t.mock.timers.tick(60_000)
  assert.equal(released, 3)
})

test('模板参考按本单已授权信息单次展开，不补当前配置、不泄漏其他订单或未脱敏号码', async () => {
  const { previewText } = await import('../src/views/contractPreview.ts')
  const detail = {
    order: { orderNo: 'DD1', creditDays: 15 }, buyerAndShipping: { clubName: '甲{{订单编号}}', receiverPhone: '13800001111' },
    items: [{ itemKind: 'SALE', productName: '球桌', quantity: 2, categoryName: '器材' },
      { itemKind: 'GIFT', productName: '球', quantity: 3 }],
    amounts: { goodsAmount: 32, receivedAmount: 0, outstandingAmount: 30 },
  }
  const variables = ['订单编号', '账期天数', '商品明细', '商品数量', '品类', '订单金额', '应付金额', '已收金额', '未付金额',
    '俱乐部名称', '联系电话', '账期额度', '提醒天数']
  const raw = variables.map(v => '{{' + v + '}}').join('|')
  const context = { orderNo: 'DD1', archive: { orderNo: 'DD1', amount: 30 }, detail, remindDays: 3 }
  for (const remindDays of [0, 3]) {
    assert.equal(previewText('提前{{提醒天数}}天', variables, { remindDays }), '提前' + remindDays + '天')
  }
  assert.equal(previewText(raw, variables, context),
    'DD1|15|球桌 × 2|2|器材|¥32.00|¥30.00|¥0.00|¥30.00|甲{{订单编号}}|138****1111|【账期额度暂无可用信息】|【提醒天数暂无可用信息】')
  assert.doesNotMatch(previewText(raw, variables, { ...context, orderNo: 'DD2' }), /球桌|甲|¥|138|DD1/)
})
