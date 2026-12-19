/** 仅对同一查询的翻页比较条数。条件变更、初次读取和保存后刷新没有可比较的总数。 */
export type PageTurn = { total: number; restart: () => void }

/** 只补查一次。先更新重试页，再发请求，避免首页失败后重试原页。 */
export async function resolveListPage<T extends { total: number; size: number }>(
  page: number, data: T, readPage: (target: number) => Promise<T>, turn?: PageTurn,
) {
  if (turn && data.total !== turn.total) {
    turn.restart()
    return page === 1 ? data : readPage(1)
  }
  const last = Math.max(1, Math.ceil(data.total / data.size))
  return page > last ? readPage(last) : data
}
