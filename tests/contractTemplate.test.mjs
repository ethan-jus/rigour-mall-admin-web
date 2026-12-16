import test from 'node:test'
import assert from 'node:assert/strict'
import { confirmContractTemplate } from '../src/api/orderSettings.ts'

test('合同保留、移除和更换私章均不接受客户端文件键和签名链接', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    requests.push({ path, ...init })
    return Response.json({})
  })
  const profile = { version: 5, templateCode: 'CT-15', sealFileKey: 'old', sealUrl: 'private-url' }
  await confirmContractTemplate(profile, '正文')
  await confirmContractTemplate(profile, '正文', null)
  const seal = new File(['test'], 'seal.png', { type: 'image/png' })
  await confirmContractTemplate(profile, '正文', seal)
  const [keep, remove, replace] = requests
  assert.equal(keep.path, '/api/admin/v1/contract/templates/CT-15/versions')
  assert.equal(remove.path, keep.path)
  assert.deepEqual(JSON.parse(keep.body), { version: 5, content: '正文' })
  assert.deepEqual(JSON.parse(remove.body), { version: 5, content: '正文', removeSeal: true })
  assert.equal(replace.path, keep.path + '/with-seal')
  assert.equal(replace.headers.has('Content-Type'), false)
  assert.deepEqual([...replace.body.keys()], ['version', 'content', 'file'])
  assert.equal(replace.body.get('file').name, 'seal.png')
})
