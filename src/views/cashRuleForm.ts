import type { CashRegionProvince, CashRule, CashRuleDraft } from '../api/orderSettings.ts'

/** 按北京时间显示精确到秒的本地输入值，不受浏览器所在时区影响。 */
function beijingInput(value?: string | null) {
  if (!value) return ''
  const time = Date.parse(value)
  return Number.isFinite(time) ? new Date(time + 28_800_000).toISOString().slice(0, 19) : ''
}

/** 按全国或省级区划选择覆盖范围，使用 trade_cash_region_mode 字典编码。 */
type CashRegionMode = 'NATIONWIDE' | 'PROVINCE'

/** 新建时由后端分配编号，编辑时保留原规则、自动折扣与销售授权。 */
export function openCashRule(rule?: CashRule) {
  const start = beijingInput(rule?.validFrom ?? new Date().toISOString())
  const area: CashRegionMode = rule?.provinceCodes.length ? 'PROVINCE' : 'NATIONWIDE'
  return {
    // 保留原规则的只读版本和编号，提交时不回传启用状态。
    rule,
    // 运营侧展示名称及折前最低消费金额，金额单位为元。
    ruleName: rule?.ruleName ?? '',
    minOrderAmount: rule?.minOrderAmount ?? 5000,
    // 北京时间起止输入，提交时转换为 UTC。
    validFrom: start,
    validTo: rule ? beijingInput(rule.validTo) : start.slice(0, 4) + '-12-31T23:59:59',
    // 自动折扣，10 表示原价。
    automaticRate: (rule?.discountRateBps ?? 10000) / 1000,
    // 是否授权销售调价及允许的最低、最高折扣，单位为折。
    salesEnabled: rule?.salesMinRateBps != null,
    salesMin: fromBps(rule?.salesMinRateBps),
    salesMax: fromBps(rule?.salesMaxRateBps),
    // 生效地区模式和已选择的省级区划编码。
    area,
    provinceCodes: [...(rule?.provinceCodes ?? [])],
    // null 代表历史省份全选，等地区接口返回后再展开。手动清空的 [] 不能视作全选。
    selectedCities: rule?.cityCodes?.length ? [...rule.cityCodes] : null,
  }
}

// 数字输入框清空时 v-model.number 保留空字符串。
function fromBps(value?: number | null): number | '' {
  return value == null ? '' : value / 1000
}

export type CashRuleEditor = ReturnType<typeof openCashRule>

/** 按选择省份的顺序展示城市，省内沿用地区主档排序。 */
export function coveredCities(editor: CashRuleEditor, regions: CashRegionProvince[]) {
  const provinces = new Map(regions.map(region => [region.code, region]))
  return editor.provinceCodes.flatMap(code => provinces.get(code)?.children ?? [])
}

/** 仅自动选中新省的城市，保留其余省份手动取消的城市。 */
export function toggleProvince(editor: CashRuleEditor, province: CashRegionProvince) {
  const index = editor.provinceCodes.indexOf(province.code)
  if (index === -1) {
    editor.provinceCodes.push(province.code)
    editor.selectedCities?.push(...province.children.map(city => city.code))
  } else {
    editor.provinceCodes.splice(index, 1)
    const removed = new Set(province.children.map(city => city.code))
    if (editor.selectedCities) editor.selectedCities = editor.selectedCities.filter(code => !removed.has(code))
  }
}

function regionCodes(editor: CashRuleEditor, regions: CashRegionProvince[]) {
  if (editor.area === 'NATIONWIDE') return { provinceCodes: [], cityCodes: [] }
  if (!editor.provinceCodes.length) throw new Error('请至少选择一个省份。')
  const provinces = new Set(regions.map(region => region.code))
  if (!editor.provinceCodes.every(code => provinces.has(code))) throw new Error('生效省份已变更，请重新加载地区。')
  const cities = new Set(coveredCities(editor, regions).map(city => city.code))
  const selected = editor.selectedCities ?? [...cities]
  if (!selected.length) throw new Error('请至少选择一个城市。')
  if (editor.provinceCodes.length > 34 || selected.length > 400) throw new Error('最多选择 34 个省份和 400 个城市。')
  if (!selected.every(code => cities.has(code))) throw new Error('覆盖城市已变更，请重新选择城市。')
  return { provinceCodes: [...editor.provinceCodes].sort(), cityCodes: [...selected].sort() }
}

/** 销售授权精确到 0.1 折，转换为基点前校验，不能默默舍入到另一档。 */
function salesRange(editor: CashRuleEditor) {
  const { salesMin, salesMax } = editor
  if (!editor.salesEnabled) {
    return { salesMinRateBps: null, salesMaxRateBps: null }
  }
  if (salesMin === '' || salesMax === '' || !Number.isInteger(salesMin * 10) || !Number.isInteger(salesMax * 10)
    || salesMin < 1 || salesMax > 10 || salesMin > salesMax) {
    throw new Error('请输入 1 至 10 折，最多一位小数，最低折扣不能高于最高折扣。')
  }
  return { salesMinRateBps: salesMin * 10 * 100, salesMaxRateBps: salesMax * 10 * 100 }
}

/** 自动折扣与原有零门槛、长期规则保留旧条件，新增销售授权按正常门槛和期限校验。 */
export function minimumAmount(editor: CashRuleEditor) {
  return editor.salesEnabled && editor.rule?.minOrderAmount !== 0 ? 0.01 : 0
}

export function endTimeRequired(editor: CashRuleEditor) {
  return editor.salesEnabled && editor.rule?.validTo !== null
}

export function cashRuleDraft(editor: CashRuleEditor, regions: CashRegionProvince[]): CashRuleDraft {
  const ruleName = editor.ruleName.trim()
  if (!ruleName) throw new Error('请填写规则名称。')
  const from = Date.parse(editor.validFrom + '+08:00')
  const to = editor.validTo ? Date.parse(editor.validTo + '+08:00') : null
  if (!Number.isFinite(from) || (to === null ? endTimeRequired(editor) : !Number.isFinite(to))) {
    throw new Error('请填写折扣开始与结束时间。')
  }
  if (to !== null && to <= from) throw new Error('结束时间须晚于开始时间。')
  if (!Number.isFinite(editor.minOrderAmount) || editor.minOrderAmount < minimumAmount(editor)) throw new Error('请检查最低消费金额。')
  if (!/^\d+(?:\.\d{1,2})?$/.test(String(editor.minOrderAmount))) throw new Error('最低消费金额最多两位小数。')
  const discountRateBps = Math.round(editor.automaticRate * 1000)
  if (!Number.isInteger(discountRateBps) || discountRateBps < 1 || discountRateBps > 10000 ||
    discountRateBps / 1000 !== editor.automaticRate) throw new Error('自动折扣须为 0.001 至 10 折，最多三位小数。')
  return {
    ...(editor.rule && { ruleCode: editor.rule.ruleCode }), ruleName, minOrderAmount: editor.minOrderAmount,
    discountRateBps,
    validFrom: new Date(from).toISOString(), validTo: to === null ? null : new Date(to).toISOString(),
    ...salesRange(editor), ...regionCodes(editor, regions),
  }
}
