import assert from 'node:assert/strict'
import test from 'node:test'
import { shouldReloadMenu } from '../src/menu-navigation.ts'

const url = 'https://mall.test/modules/users?club=1#details'
const failure = new TypeError('Failed to fetch dynamically imported module: https://mall.test/assets/Users-old.js')

test('菜单脚本或样式失效时可重新获取同源目标页', () => {
  for (const error of [failure, new Error('Importing a module script failed.'),
    new Error('error loading dynamically imported module: /assets/x.js'), new Error('Unable to preload CSS for /assets/users.css')]) {
    assert.equal(shouldReloadMenu(error, '/modules/users?club=1#details', url, false), true)
  }
})

test('首次打开失败时停止重载，普通业务错误与站外地址不触发重载', () => {
  assert.equal(shouldReloadMenu(failure, '/modules/users', url, true), false)
  assert.equal(shouldReloadMenu(new Error('接口错误'), '/modules/users', url, false), false)
  for (const path of ['//outside.test/', '/\\outside.test/', 'https://outside.test', 'javascript:alert(1)']) {
    assert.equal(shouldReloadMenu(failure, path, url, false), false)
  }
})
