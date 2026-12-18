import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

for (const [config, upstream] of [['nginx.conf', 'mall_api'], ['deploy/nginx.production.conf.example', 'mall_nodes']]) {
  test(`${config} 仅为小程序提交订单的手签预留 Base64 与 JSON 容量`, () => {
    const source = readFileSync(new URL('../' + config, import.meta.url), 'utf8')
    const [location] = source.match(/location\s+=\s+\/api\/mini\/v1\/trade\/orders\s*\{[^}]*\}/) ?? []
    assert.ok(location)
    assert.match(location, /client_max_body_size\s+3m;/)
    assert.match(location, /client_body_buffer_size\s+3m;/)
    assert.ok(location.includes(`proxy_pass http://${upstream};`))
    const fallback = source.match(/location\s+\/api\/\s*\{[^}]*\}/)?.[0]
    assert.ok(fallback)
    assert.doesNotMatch(fallback, /client_max_body_size/)
    const format = location.match(/access_log\s+\S+\s+(\w+);/)?.[1]
      ?? source.match(/^    access_log\s+\S+\s+(\w+);/m)?.[1]
    assert.ok(format)
    const definition = source.split('log_format ' + format + ' ')[1]?.split(';')[0]
    assert.match(definition, /\$uri\b/)
    assert.doesNotMatch(definition, /\$request(?:_body|_uri)?\b|\$args\b|\$query_string\b/)
  })
}

for (const [config, upstream] of [['nginx.conf', 'mall_api'], ['deploy/nginx.production.conf.example', 'mall_nodes']]) {
  test(config + ' 为两端售后照片单独预留 8 MiB 和表单开销', () => {
    const source = readFileSync(new URL('../' + config, import.meta.url), 'utf8')
    const locations = [...source.matchAll(/location\s+~\s+(\S+)\s*\{([^}]*)\}/g)]
    for (const side of ['admin', 'mini']) {
      const path = '/api/' + side + '/v1/orders/TEST-1/after-sales'
      const upload = locations.find(([, pattern]) => new RegExp(pattern).test(path + '/photos'))
      assert.ok(upload)
      assert.match(upload[2], /client_max_body_size\s+9m;/)
      assert.ok(upload[2].includes('proxy_pass http://' + upstream + ';'))
      assert.doesNotMatch(path + '/checks', new RegExp(upload[1]))
    }
  })
}
