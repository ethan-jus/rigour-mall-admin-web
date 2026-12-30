import { formatCatalogTime } from '../api/catalogTime.ts'

export function dateRange(days: number, now = Date.now()) {
  const day = (back: number) => formatCatalogTime(now - back * 86400000).slice(0, 10)
  return days === -1 ? [day(1), day(1)] : [day(days - 1), day(0)]
}

// 选择器处理日历上的年月日，业务接口的时区换算仍由各表单负责。
export function calendarDay(value: Date) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return String(value.getFullYear()).padStart(4, '0') + '-' + pad(value.getMonth() + 1) + '-' + pad(value.getDate())
}

export function withMilliseconds(value: string, milliseconds: number) {
  if (!value || !Number.isInteger(milliseconds) || milliseconds < 0 || milliseconds > 999) return value
  return value.slice(0, 19) + '.' + String(milliseconds).padStart(3, '0')
}
