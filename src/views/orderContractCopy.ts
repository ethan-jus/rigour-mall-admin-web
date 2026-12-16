import { formatCatalogTime } from '../api/catalogTime.ts'
import { formatOrderAmount, statusText, type OrderLabels } from '../api/orderDisplay.ts'
import type { OrderContract } from '../api/orderSettings.ts'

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
    ['签署时间', formatCatalogTime(contract.signedAt)],
  ] as const
}

/** 离线文档只输出文本白名单，订单私桶地址、原始电子章、签名凭据均不进入文件。 */
export function contractCopyHtml(orderNo: string, contract: OrderContract, labels: OrderLabels) {
  if (contract.orderNo !== orderNo || !contract.contractNo || !contract.content?.trim()) {
    throw new Error('未取得当前订单的合同正文，无法生成副本。')
  }
  const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const fields = contractFacts(contract, labels).map(([name, value]) =>
    '<div><dt>' + name + '</dt><dd>' + escape(value) + '</dd></div>').join('')
  const title = escape(contract.title || '账期采购合同')
  const missing = contract.unresolvedVariables?.length ? '<p>未留存字段　' + escape(contract.unresolvedVariables.join('、')) + '</p>' : ''
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<title>${title} · 留存副本</title>
<style>
@page{size:A4;margin:15mm}
body{max-width:880px;margin:auto;padding:2em;color:#25223d;font:14px/1.9 sans-serif;overflow-wrap:anywhere}
h1{font-size:22px;text-align:center}dl{display:grid;grid-template-columns:1fr 1fr;gap:8px;border-block:1px solid #ddd;padding:16px 0}
dt,p{font-size:12px;color:#635a79}dd{margin:0}article{white-space:pre-wrap}
@media print{body{padding:0}}
</style></head><body>
<h1>${title}</h1><p>订单合同留存副本，仅供查阅。签名及电子章请以签署原件为准。</p>
<dl>${fields}</dl>${missing}<article>${escape(contract.content)}</article>
</body></html>`
}
