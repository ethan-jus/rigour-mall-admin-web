import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('开发网关将 Knife4j、Swagger UI 和定义转发到 API，不扩大其他资源的代理范围', () => {
  const source = readFileSync(new URL('../nginx.conf', import.meta.url), 'utf8')
  const route = [...source.matchAll(/location\s+~\s+(\S+)\s*\{([^}]*)\}/g)]
    .find(([, pattern]) => pattern.includes('webjars/knife4j/'))
  assert.ok(route)
  const pattern = new RegExp(route[1])
  for (const path of ['/doc.html', '/webjars/knife4j/5/_next/static/chunks/app.js',
    '/v3/api-docs', '/v3/api-docs/swagger-config', '/v3/api-docs/admin', '/v3/api-docs/mini',
    '/swagger-ui.html', '/swagger-ui/index.html']) {
    assert.match(path, pattern)
  }
  for (const path of ['/doc.html.bak', '/webjars/other/app.js', '/v3/api-docs-extra', '/v3/api-docs/unknown', '/v3/api-docs/admin/private', '/api/admin/v1/auth/me']) {
    assert.doesNotMatch(path, pattern)
  }
  assert.match(route[2], /proxy_pass http:\/\/mall_api;/)
  assert.match(route[2], /proxy_set_header Host \$http_host;/)
})
