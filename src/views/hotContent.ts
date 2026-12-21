import { formatCatalogTime } from '../api/catalogTime.ts'
import type { HotManualConfig, HotManualRow, HotMode } from '../api/hotProducts.ts'

export const thresholdMax = 1_000_000_000
export const rowNoMax = 9999

function inputTime(stamp?: string | null) {
  return stamp ? formatCatalogTime(stamp).replace(' ', 'T') : ''
}

function shanghaiTime(value: string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(value)) throw new Error('请完整填写排期，精确到秒')
  const time = value.length === 16 ? value + ':00' : value
  const stamp = time + '+08:00'
  if (inputTime(stamp) !== time) throw new Error('排期时间无效')
  return stamp
}

export function hotManualDraft(detail?: HotManualRow) {
  return {
    saleProductNo: detail?.saleProductNo ?? '',
    rowNo: detail?.rowNo || 1,
    position: detail?.position || 1,
    startAt: inputTime(detail?.startAt),
    endAt: inputTime(detail?.endAt),
  }
}

export function toHotManualConfig(draft: ReturnType<typeof hotManualDraft>): HotManualConfig {
  const saleProductNo = draft.saleProductNo.trim()
  if (!saleProductNo || Array.from(saleProductNo).length > 40) throw new Error('请选择公开可买的在售商品')
  const rowNo = Number(draft.rowNo)
  if (!Number.isInteger(rowNo) || rowNo < 1 || rowNo > rowNoMax) throw new Error('排号须为 1 至 9999 的整数')
  const position = Number(draft.position)
  if (position !== 1 && position !== 2) throw new Error('每排位置仅支持 1 或 2')
  const startAt = shanghaiTime(draft.startAt)
  const endAt = shanghaiTime(draft.endAt)
  if (startAt >= endAt) throw new Error('排期结束时间须晚于开始时间')
  return { saleProductNo, rowNo, position, startAt, endAt }
}

/** 阈值须为 0 至 10 亿的整数，对应服务端严格超过 N 才入榜。 */
export function parseThreshold(value: string | number) {
  const text = String(value).trim()
  if (!/^\d+$/.test(text)) throw new Error('阈值须为 0 至 1000000000 的整数')
  const number = Number(text)
  if (!Number.isSafeInteger(number) || number > thresholdMax) throw new Error('阈值须为 0 至 1000000000 的整数')
  return number
}

/** 阈值输入框是否与当前生效阈值一致，用于禁用无变更的保存按钮。 */
export function thresholdUnchanged(input: string | undefined, threshold: number) {
  return (input ?? String(threshold)) === String(threshold)
}

/** 阈值编辑列提示：始终展示当前生效阈值及来源，修改未保存时明确标注。 */
export function thresholdNote(version: number | null, input: string | undefined, threshold: number) {
  const source = version == null ? '默认阈值' : '单独设置'
  const active = `当前生效 ${threshold}（${source}）`
  return thresholdUnchanged(input, threshold) ? active : `${active}，已修改未保存`
}

/** 后台刷新阈值输入框时保留尚未保存的本地修改；已不在列表中的商品不再保留。 */
export function mergeThresholdInputs(
  items: readonly { saleProductNo: string; threshold: number }[],
  edited: ReadonlySet<string>,
  previous: Readonly<Record<string, string>>,
) {
  return Object.fromEntries(items.map(row => [
    row.saleProductNo,
    edited.has(row.saleProductNo) && previous[row.saleProductNo] !== undefined
      ? previous[row.saleProductNo] : String(row.threshold),
  ]))
}

/** 同一排号分左右两列，后端已按排号、位置返回；预览仍按排号归并防御异常数据。 */
export function hotRows<T extends { rowNo: number; position: number }>(items: readonly T[]) {
  const rows = new Map<number, { rowNo: number; left?: T; right?: T }>()
  for (const item of [...items].sort((a, b) => a.rowNo - b.rowNo || a.position - b.position)) {
    const row = rows.get(item.rowNo) ?? { rowNo: item.rowNo }
    if (item.position === 2) row.right = item
    else row.left = item
    rows.set(item.rowNo, row)
  }
  return [...rows.values()].sort((a, b) => a.rowNo - b.rowNo)
}

/** 已生效的手动配置须先下线才能编辑或删除。 */
export function manualEditable(row: Pick<HotManualRow, 'status'>) {
  return row.status !== 'ENABLED'
}

export function hotPrice(value: number | null | undefined) {
  return value == null ? '—' : '¥' + Number(value).toFixed(2)
}

/** 后台刷新模式配置时保留未保存选择；服务端已追上本地选择后清除旧基准版本。 */
export function reconcileModeRefresh(dirty: boolean, selectedMode: HotMode, incomingMode: HotMode) {
  if (!dirty) return { selectedMode: incomingMode, clearBaseVersion: true }
  return { selectedMode, clearBaseVersion: incomingMode === selectedMode }
}

/** 手机预览热销模式文案优先使用字典标签，缺省时回退内置文案。 */
export function hotModeLabel(mode: HotMode | undefined, labels?: { modes?: Readonly<Record<string, string>> }) {
  if (!mode) return '按成交订单数推荐'
  const label = labels?.modes?.[mode]
  return label?.trim() ? label : mode === 'MANUAL' ? '手动配置' : '按成交订单数推荐'
}

/** 编辑手动热销时仅同货号沿用详情旧快照，换商品后隐藏旧图旧价并优先展示新商品名称。 */
export function hotManualPreview(
  detail: Pick<HotManualRow, 'saleProductNo' | 'productName' | 'imageUrl' | 'priceFrom'> | undefined,
  saleProductNo: string,
  listingName?: string,
) {
  const sameProduct = !!detail && saleProductNo === detail.saleProductNo
  return {
    productName: listingName || (sameProduct ? detail.productName : '') || '',
    imageUrl: sameProduct ? detail.imageUrl : null,
    priceFrom: sameProduct ? detail.priceFrom : null,
    hidesSnapshot: !!detail && !sameProduct,
  }
}
