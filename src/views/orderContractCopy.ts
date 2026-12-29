import { formatCatalogTime } from '../api/catalogTime.ts'
import { formatOrderAmount, safeFileUrl, statusText, type OrderLabels } from '../api/orderDisplay.ts'
import type { OrderContract } from '../api/orderSettings.ts'

// 仅对服务端明确列出的历史缺值作展示标记。已冻结正文及其它字面文本原样保留。
export function readableContractBody(contract: OrderContract) {
  const missing = new Set(contract.unresolvedVariables ?? [])
  const text = contract.content ?? ''
  return missing.size ? text.replace(/[{][{]([^{}]+)[}][}]/g, (token, key: string) =>
    missing.has(key) ? '【' + key + '未留存】' : token) : text
}

/** 仅签署原件可作签名核验依据。文件已登记但暂时无法签发链接时，保留其登记事实。 */
export function signedOriginal(contract: OrderContract) {
  if (contract.status !== 'SIGNED') return { url: '', message: '尚未提供签署原件' }
  if (!contract.contractFile) return { url: '', message: '记录为已签署，未关联签署原件' }
  const url = safeFileUrl(contract.contractFile.url)
  return { url, message: url ? '签名请查阅签署原件' : '已关联签署原件，访问链接暂不可用' }
}

/** 部分浏览器的 print() 会提前返回。保留打印文档至 afterprint，未发送该事件则限时释放。 */
export function printContractCopy(target: Window, release: () => void) {
  let released = false
  const finish = () => {
    if (released) return
    released = true
    clearTimeout(timer)
    target.removeEventListener('afterprint', finish)
    release()
  }
  const timer = setTimeout(finish, 60_000)
  try {
    target.addEventListener('afterprint', finish, { once: true })
    target.focus()
    target.print()
  } catch (cause) {
    finish()
    throw cause
  }
  return finish
}

/** 订单合同、HTML 留存副本和打印件共用生成时的模板版本。未知变量保留原文。 */
export function contractFacts(contract: OrderContract, labels: OrderLabels) {
  return [
    ['合同编号', contract.contractNo],
    ['模板 / 版本', [contract.templateCode, contract.versionNo == null ? '' : '第 ' + contract.versionNo + ' 版'].filter(Boolean).join(' · ') || '—'],
    ['账期天数', contract.creditDays == null ? '—' : contract.creditDays + ' 天'],
    ['合同记录状态', statusText(labels.contractStatus, contract.status)],
    ['订单编号', contract.orderNo],
    ['合同金额', formatOrderAmount(contract.amount)],
    ['账期到期日', contract.dueDate || '—'],
    ['合同生效时间', formatCatalogTime(contract.effectiveAt)],
    ['签署时间', formatCatalogTime(contract.signedAt)],
  ] as const
}

/** 顺序与合同纸面一致，独立卡片仍采用摘要字段。 */
export function contractDocumentFacts(contract: OrderContract, labels: OrderLabels) {
  const [contractNo, template, term, status, orderNo, amount, due, effective, signed] = contractFacts(contract, labels)
  return [contractNo, orderNo, template, term, status, amount, due, effective, signed]
}

export function signatureEvidence(contract: OrderContract) {
  if (contract.hasSignature) return '手签已留档'
  return contract.hasSignature === false ? '未提供独立手签' : '手签留档情况未核实'
}

/** 离线文档只输出文本白名单，订单私桶地址、原始电子章、签名凭据均不进入文件。 */
export function contractCopyHtml(orderNo: string, contract: OrderContract, labels: OrderLabels) {
  if (contract.orderNo !== orderNo || !contract.contractNo || !contract.content?.trim()) {
    throw new Error('未取得当前订单的合同正文，无法生成副本。')
  }
  const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const fields = contractDocumentFacts(contract, labels).map(([name, value]) =>
    '<div><dt>' + name + '</dt><dd>' + escape(value) + '</dd></div>').join('')
  const title = escape(contract.title || '账期采购合同')
  const partyA = escape(contract.partyAName || '未留存名称')
  const partyB = escape(contract.partyBName || '未留存名称')
  const signer = escape(contract.signerName || '未留存姓名')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<title>${title} · 留存副本</title>
<style>
@page{size:A4;margin:15mm}
body{max-width:880px;margin:auto;padding:2em;color:#25223d;font:14px/1.9 sans-serif;overflow-wrap:anywhere}
h1{font-size:22px;text-align:center}dl{display:grid;grid-template-columns:1fr 1fr;gap:8px;border-block:1px solid #ddd;padding:16px 0}
dt,p{font-size:12px;color:#635a79}dd{margin:0}article{white-space:pre-wrap;orphans:3;widows:3}dl,footer{break-inside:avoid}
h1{break-after:avoid}footer{margin-top:2em;border-top:1px solid #ddd;padding-top:1em;font-size:12px}
@media print{body{padding:0}}
</style></head><body>
<h1>${title}</h1><p>订单合同留存副本，仅供查阅。签名及电子章请以签署原件为准。</p>
${contract.unresolvedVariables?.length ? '<p>正文为关联历史模板参考，缺失信息已标注。</p>' : ''}
<dl>${fields}</dl>
<p>甲方（采购方）　${partyA}</p><p>乙方（供货方）　${partyB}</p>
<article>${escape(readableContractBody(contract))}</article>
<footer>甲方签署人　${signer}<br>甲方手写签名　${signatureEvidence(contract)}。签名及电子章请核对签署原件。</footer>
</body></html>`
}
