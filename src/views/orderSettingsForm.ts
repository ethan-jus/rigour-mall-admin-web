import { effectiveCashDiscount, type AccountRules, type CheckoutEditor, type ContractTemplate, type RiskSettings, type TermOption } from '../api/orderSettings.ts'

/** 仅比较可提交的字段。浏览模板、展开新增/删除面板、切换页签都不修改配置。 */
export function accountChanges(
  saved: AccountRules, modes: TermOption[], preferred: number, risk: RiskSettings | undefined,
  adding?: { name: string; days?: number }, pricing?: CheckoutEditor,
) {
  const changes: string[] = []
  if (pricing && (Number(pricing.cashDiscount) !== effectiveCashDiscount(saved) ||
    (['accountLimit', 'remindDays'] as const).some(key =>
      !pricing[key] || Number(pricing[key]) !== saved[key]))) changes.push('支付与账期 · 商城规则')
  const original = saved.modes.findIndex(m => m.termCode === saved.defaultTermCode)
  if (preferred < 0 ? original >= 0 : modes[preferred]?.termCode !== saved.defaultTermCode) changes.push('支付与账期 · 默认支付方式')
  if (saved.modes.length !== modes.length || modes.some((mode, index) => {
    const old = saved.modes[index]
    return old.termCode !== mode.termCode || old.name !== mode.name || old.days !== mode.days || old.enabled !== mode.enabled
  })) changes.push('支付与账期 · 支付档位')
  if (adding && (adding.name.trim() || String(adding.days ?? '').trim())) changes.push('支付与账期 · 新增账期')
  const old = saved.risk
  if (risk && (risk.basis !== old.basis || risk.basisConfirmed !== old.basisConfirmed
    || risk.stageOneDays !== old.stageOneDays || risk.stageTwoDays !== old.stageTwoDays)) changes.push('内部风控')
  return changes
}

/** 合同正文按浏览器 textarea 的换行方式比较，保留有意义的空格和空行。 */
export function sameContractText(text: string, original = '') {
  return text.replace(/\r\n?/g, '\n') === original.replace(/\r\n?/g, '\n')
}

interface ContractOption {
  key: string
  mode?: TermOption
  template?: ContractTemplate
}

/** 按已保存的绑定查找，不能用天数、标题或列表位置推断。未绑定和历史模板仍可单独查阅。 */
export function contractOptions(modes: TermOption[] = [], templates: ContractTemplate[] = []) {
  const remaining = new Map(templates.map(item => [item.templateCode, item]))
  const options: ContractOption[] = []
  for (const mode of modes) {
    if (!mode.termCode) continue
    const code = mode.termCode === 'CASH' ? null : mode.templateCode
    options.push({ key: code || 'mode:' + mode.termCode, mode, template: code ? remaining.get(code) : undefined })
    if (code) remaining.delete(code)
  }
  for (const [key, template] of remaining) options.push({ key, template })
  return options
}
