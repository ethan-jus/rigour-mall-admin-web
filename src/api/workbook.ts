import { downloadFile, query, request } from './http.ts'

export type FilterValues = Record<string, string | number | boolean | undefined>

export function downloadList(path: string, filename: string, filters: FilterValues) {
  const params = query({
    ...filters,
    keyword: typeof filters.keyword === 'string' ? filters.keyword.trim() : filters.keyword,
  })
  return downloadFile(path + (params ? '?' + params : ''), filename)
}

export function masterWorkbook(module: string, title: string) {
  const path = '/api/admin/v1/master-data/' + encodeURIComponent(module)
  return {
    template: () => downloadFile(path + '/template', title + '导入模板.xlsx'),
    export: (filters: FilterValues) => downloadList(path + '/export', title + '清单.xlsx', filters),
    async import(file: File): Promise<number> {
      if (!/\.xlsx$/i.test(file.name) || !file.size || file.size > 2 * 1024 * 1024) {
        throw new Error('请选择不超过 2 MB 的非空 xlsx 模板文件')
      }
      const body = new FormData()
      body.append('file', file)
      const response = await request(path + '/import', { method: 'POST', body })
      const { created } = await response.json()
      if (!Number.isSafeInteger(created) || created < 1) throw new Error('导入结果异常，请先核对列表')
      return created
    },
  }
}
