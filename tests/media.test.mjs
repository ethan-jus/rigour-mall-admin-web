import assert from 'node:assert/strict'
import test from 'node:test'
import { uploadPublicImage, uploadSupplierCert, resolvePublicImageUrl } from '../src/api/media.ts'
import { uploadListingImages } from '../src/api/listings.ts'

const file = new File(['sample'], '测试.png', { type: 'image/png' })

test('单图、证照和多图上传均能识别网关返回的非 JSON 413', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('<html>too large</html>', { status: 413 }))
  for (const upload of [uploadPublicImage, uploadSupplierCert, () => uploadListingImages([file])]) {
    await assert.rejects(upload(file), /文件过大/)
  }
})

test('空文件、超过 8 MB 的图片、错误格式不发起上传，普通图片不接受 PDF', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}))
  await assert.rejects(uploadPublicImage(new File([], 'x.png', { type: 'image/png' })), /空文件/)
  await assert.rejects(uploadSupplierCert(new File([new Uint8Array(8388609)], 'x.pdf', { type: 'application/pdf' })), /8 MB/)
  await assert.rejects(uploadPublicImage(new File(['x'], 'x.pdf', { type: 'application/pdf' })), /图片/)
  await assert.rejects(uploadSupplierCert(new File(['x'], 'x.html', { type: 'text/html' })), /PDF/)
  assert.equal(fetch.mock.callCount(), 0)
})

test('图片和证照分开上传，图片可回显，保留证照的长 ID', async t => {
  const calls = []
  const cert = new File(['%PDF-'], '资质.pdf', { type: 'application/pdf' })
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    calls.push(path)
    assert.equal(init.headers.has('Content-Type'), false)
    assert.equal(init.body.get('file').name, calls.length === 1 ? file.name : cert.name)
    return Response.json(calls.length === 1
      ? { fileKey: 'dev/test/1.png', url: 'https://example.org/1.png' }
      : { fileKey: 'file:123456789012345678' })
  })
  const image = await uploadPublicImage(file)
  assert.equal(await resolvePublicImageUrl(image.fileKey), image.url)
  assert.equal((await uploadSupplierCert(cert)).fileKey, 'file:123456789012345678')
  assert.deepEqual(calls, ['/api/admin/v1/master-media/public-image', '/api/admin/v1/master-media/supplier-cert'])
})

test('错误提示不暴露存储配置，缺失文件标识不能覆盖原值', async t => {
  let i = 0
  t.mock.method(globalThis, 'fetch', async () => i++ === 0
    ? Response.json({ detail: 'COS 私桶配置' }, { status: 503 }) : Response.json({}))
  await assert.rejects(uploadPublicImage(file), e => /稍后重试/.test(e.message) && !/COS|私桶/.test(e.message))
  await assert.rejects(uploadPublicImage(file), /重新上传/)
  await assert.rejects(uploadSupplierCert(file), /重新上传/)
})
