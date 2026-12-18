import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const editors = [
  ['pages/Users', 'user-edit-form', /来源渠道|注册时间|最后登录|已核验手机号/],
  ['pages/Clubs', 'club-edit', /唯一坐标|club-coord|coordCode/],
  ['pages/Suppliers', 'supplier-edit-form', /供应商编码|systemFields/],
  ['pages/Categories', 'category-edit-form', /品类 ID|品类编码/],
  ['pages/Products', 'product-edit-form', /SKUID|SPUID|库存/],
  ['views/AccountFormDialog', 'account-form', /最后登录|创建时间/],
]

for (const [component, formId, hidden] of editors) {
  test(`${formId} 新增和编辑不显示后台生成字段及记录编号`, () => {
    const page = readFileSync(new URL(`../src/${component}.vue`, import.meta.url), 'utf8')
    const editor = page.split('<EditorDialog').slice(1).map(s => s.split('</EditorDialog>')[0])
      .find(s => s.includes(`id="${formId}"`))
    assert.ok(editor)
    assert.doesNotMatch(editor, /自动生成|自动写入|记录 ID|创建人|创建时间|更新人|更新时间|MasterAudit/)
    assert.doesNotMatch(editor, hidden)
  })
}
