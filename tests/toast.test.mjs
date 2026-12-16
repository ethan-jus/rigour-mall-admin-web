import assert from 'node:assert/strict'
import test from 'node:test'
import { useTask } from '../src/task.ts'
import { toast, currentToast } from '../src/toast.ts'

test('任务结果统一提示，连续提示替换并重新计时，普通查询不清空提示', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const task = useTask()
  const saved = task.run(async () => {}, '已保存')
  assert.equal(currentToast.value, undefined)
  await saved
  assert.equal(currentToast.value.message, '已保存')
  assert.equal(currentToast.value.type, 'success')
  t.mock.timers.tick(2000)
  toast('请重新选择', 'info')
  await task.run(async () => {})
  t.mock.timers.tick(2999)
  assert.equal(currentToast.value.message, '请重新选择')
  assert.equal(currentToast.value.type, 'info')
  t.mock.timers.tick(1)
  assert.equal(currentToast.value, undefined)
  toast('上次已保存')
  await task.run(async () => { throw new Error('校验失败') }, '已保存')
  assert.equal(task.error.value, '校验失败')
  assert.equal(currentToast.value.type, 'error')
  assert.equal(currentToast.value.message, '校验失败')
  t.mock.timers.tick(3000)
  assert.equal(currentToast.value, undefined)
  await task.run(async () => { throw 'offline' })
  assert.equal(currentToast.value.message, '请求失败，请重试')
  t.mock.timers.tick(3000)
})

test('提示消失后保留重试状态，相同失败可再次提示，清空状态不覆盖其他提示', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const task = useTask()
  task.error.value = '加载失败'
  t.mock.timers.tick(3000)
  assert.equal(task.error.value, '加载失败')
  assert.equal(currentToast.value, undefined)
  task.error.value = '加载失败'
  assert.equal(currentToast.value.type, 'error')
  toast('已恢复', 'info')
  task.error.value = ''
  assert.equal(currentToast.value.message, '已恢复')
  t.mock.timers.tick(3000)
})
