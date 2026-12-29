// 与后端快递100映射一致。只推荐特征明确的格式，数字号段和其他前缀留给经办人确认。
const aliases = new Map([
  ['顺丰速运', ['顺丰', '顺丰快递', 'SF']],
  ['中通快递', ['中通']],
  ['圆通速递', ['圆通', '圆通快递']],
  ['韵达快递', ['韵达']],
  ['申通快递', ['申通']],
  ['京东物流', ['京东', '京东快递']],
  ['德邦快递', []],
  ['邮政EMS', ['EMS']],
])

export function carrierName(value: string) {
  const name = value.trim()
  for (const [standard, names] of aliases) {
    if (standard === name || names.includes(name)) return standard
  }
  return name
}

export function carrierOptions(extra: string[]) {
  return [...new Set([...aliases.keys(), ...extra.map(carrierName).filter(Boolean)])]
}

export function supportedCarrier(value: string) {
  return aliases.has(carrierName(value))
}

export function suggestCarrier(number: string) {
  const value = number.trim().toUpperCase()
  if (/^SF[0-9]{12}$/.test(value)) return '顺丰速运'
  if (/^YT[0-9]{13}$/.test(value)) return '圆通速递'
  if (/^JD[0-9]{11,15}$/.test(value)) return '京东物流'
  return ''
}
