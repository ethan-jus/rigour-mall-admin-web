/** 与后端一致，限制单张 PNG 大小和像素总量，解码成功才允许进入草稿。 */
export async function checkContractSeal(file: File) {
  if (!file.size || file.type !== 'image/png' || !/\.png$/i.test(file.name) || file.size > 8 * 1024 ** 2) {
    throw new Error('请选择单张不大于 8 MiB 的 PNG 图片。')
  }
  const header = new DataView(await file.slice(0, 24).arrayBuffer())
  const end = new DataView(await file.slice(-12).arrayBuffer())
  if (header.byteLength < 24 || header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a ||
      header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452 ||
      end.getUint32(0) !== 0 || end.getUint32(4) !== 0x49454e44 || end.getUint32(8) !== 0xae426082) {
    throw new Error('电子章不是完整的 PNG 图片，请重新选择。')
  }
  const pixels = header.getUint32(16) * header.getUint32(20)
  if (!pixels || pixels > 16_777_216) throw new Error('电子章图片尺寸无效或超过像素限制。')
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (!image.naturalWidth || !image.naturalHeight) throw new Error()
  } catch {
    throw new Error('电子章图片无法读取，请重新选择。')
  } finally {
    URL.revokeObjectURL(url)
  }
}
