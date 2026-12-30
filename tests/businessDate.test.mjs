import test from 'node:test'
import assert from 'node:assert/strict'
import { calendarDay, dateRange } from '../src/components/businessDate.ts'

test('日期快捷范围以北京时间自然日含首尾，支持跨月、跨年和闰日', () => {
  const midnight = Date.parse('2026-12-31T16:00:00Z')
  assert.deepEqual(dateRange(1, midnight), ['2027-01-01', '2027-01-01'])
  assert.deepEqual(dateRange(-1, midnight), ['2026-12-31', '2026-12-31'])
  assert.deepEqual(dateRange(7, midnight - 1), ['2026-12-25', '2026-12-31'])
  assert.deepEqual(dateRange(30, Date.parse('2024-03-01T00:00:00+08:00')), ['2024-02-01', '2024-03-01'])
  assert.equal(calendarDay(new Date(2024, 1, 29)), '2024-02-29')
})
