import { attachmentTypes, imageTypes } from '../api/media.ts'

const extensions = new Map([
  ['application/pdf', /\.pdf$/i], ['image/jpeg', /\.jpe?g$/i], ['image/png', /\.png$/i], ['image/webp', /\.webp$/i],
])

/** 供应商账款入口只收单张原图，开票台账也允许上传 PDF。 */
export function invoiceAccept(imagesOnly: boolean) {
  return (imagesOnly ? imageTypes : attachmentTypes).join(',')
}

/** 先核对文件类型、后缀和大小，再校验内容。账款凭证复用图片验证，发票台账额外允许 PDF。 */
export async function checkInvoiceFile(file: File, imagesOnly = false, subject: '发票' | '凭证' = '发票') {
  const pdf = file.type === 'application/pdf'
  if ((imagesOnly && pdf) || !extensions.get(file.type)?.test(file.name)) {
    throw new Error(imagesOnly ? '请选择 JPG、PNG 或 WebP 图片。' : '请选择 PDF、JPG、PNG 或 WebP 格式的发票原件。')
  }
  if (!file.size || file.size > (pdf ? 20 : 8) * 1024 * 1024) {
    throw new Error(pdf ? 'PDF 不能为空且不能超过 20 MB。' : '图片不能为空且不能超过 8 MB。')
  }
  if (pdf) {
    const [start, end] = await Promise.all([file.slice(0, 10).text(), file.slice(-3072).text()])
    if (!/^%PDF-[12]\.\d/.test(start) || !/%%EOF\s*$/.test(end)) throw new Error('PDF 内容不完整，请重新选择原件。')
    return
  }
  const image = new Image()
  const url = URL.createObjectURL(file)
  try {
    image.src = url
    await image.decode()
    if (!image.naturalWidth || !image.naturalHeight) throw new Error()
  } catch {
    throw new Error(subject + '图片无法读取，请确认文件未损坏。')
  } finally {
    URL.revokeObjectURL(url)
  }
}
