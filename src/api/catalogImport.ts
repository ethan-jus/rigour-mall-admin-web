import { request } from './http.ts'

export async function importCatalog(module: 'categories' | 'products', file: File) {
  if (!/\.(xlsx|xls|csv)$/i.test(file.name) || !file.size || file.size > 2 * 1024 * 1024) {
    throw new Error('请选择不超过 2 MB 的非空 xlsx、xls 或 csv 模板文件')
  }
  const body = new FormData()
  body.append('file', file)
  body.append('mode', 'CREATE')
  body.append('duplicate', 'SKIP')
  const response = await request('/api/admin/v1/master-data/' + module + '/import', { method: 'POST', body })
  const { created, skipped } = await response.json()
  if (![created, skipped].every(n => Number.isSafeInteger(n) && n >= 0)) throw new Error('请核对导入结果')
  return { created, skipped }
}
