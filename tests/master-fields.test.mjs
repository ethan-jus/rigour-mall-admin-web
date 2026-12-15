import test from 'node:test'
import assert from 'node:assert/strict'
import { checkChoice, choices, loadDicts, saveDictionary } from '../src/api/dicts.ts'
import { saveSupplier, unchangedOffer, updateSupplierStatus } from '../src/api/suppliers.ts'
import { saveCategory } from '../src/api/categories.ts'
import { saveProduct } from '../src/api/products.ts'

const draft = {
  name: '新档案', shortName: '', enabled: false, cooperationStatus: 'PENDING_REVIEW',
  creditCode: '', contacts: [], bankAccounts: [], certificates: [], offers: [],
  settlementMode: '', settlementDays: 0,
}

test('合作中必须有简称、信用代码和有效报价，列表启用也要检查', async () => {
  await assert.rejects(saveSupplier({ ...draft, name: ' ' }), /全称/)
  const active = { ...draft, enabled: true, cooperationStatus: 'COOPERATING' }
  await assert.rejects(saveSupplier(active), /简称/)
  active.shortName = '新'
  await assert.rejects(saveSupplier(active), /信用代码/)
  active.creditCode = '913100000000000001'
  await assert.rejects(saveSupplier(active), /有效报价/)
  await assert.rejects(updateSupplierStatus({ ...active, offerCount: 0 }, true), /有效报价/)
})

test('可选明细一旦添加须填写完整，账期与字典一致', async () => {
  await assert.rejects(saveSupplier({ ...draft, mainCategoryName: '虚构品类' }, undefined, {}), /品类档案/)
  await assert.rejects(saveSupplier({ ...draft, contacts: [{ contactName: '张', phone: '123' }] }), /手机号/)
  await assert.rejects(saveSupplier({ ...draft, certificates: [{ certType: '' }] }), /资质/)
  await assert.rejects(saveSupplier({ ...draft, bankAccounts: [{ accountName: '甲', bankName: '乙', accountNo: '123' }] }), /银行账户/)
  await assert.rejects(saveSupplier({ ...draft, settlementMode: 'net30', settlementDays: 10 }, undefined,
    { settlement_mode: [{ code: 'net30', days: 30, enabled: true }] }), /账期/)
})

test('长期报价只能原样保留，更新报价需提供有效到期日', async () => {
  const row = { id: '1', spuId: '123', supplyPrice: 8, minOrderQty: 1, supplyCycleDays: 2, quoteUnit: '条',
    validFrom: '', validTo: '', remark: '', enabled: true }
  const detail = { offers: [{ ...row, validTo: null }] }
  assert.equal(unchangedOffer(row, detail), true)
  await assert.rejects(saveSupplier({ ...draft, offers: [{ ...row, supplyPrice: 10 }] }, undefined, undefined, detail), /到期日/)
})

test('历史字典值允许显示和原样保留，新增时不可选', () => {
  const dicts = { supplier_type: [{ code: 'x', enabled: false, label: '原类型' }] }
  assert.deepEqual(choices(dicts, 'supplier_type'), [])
  const [old] = choices(dicts, 'supplier_type', 'x')
  assert.equal(old.label, '原类型（历史值）')
  assert.equal(old.enabled, false)
  checkChoice(dicts, 'supplier_type', '类型', 'x', 'x')
  assert.throws(() => checkChoice(dicts, 'supplier_type', '类型', 'x'), /停用/)
})

test('重新加载字典获取最新值，保存选项保留大整数主键', async t => {
  const id = '123456789123456789'
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init.method])
    return Response.json({ id })
  })
  await loadDicts(['supplier_type'])
  await loadDicts(['supplier_type'], true)
  assert.equal(await saveDictionary('11', id, { label: '改名' }), id)
  assert.equal(calls.length, 3)
  assert.match(calls[1][0], /history=true/)
  assert.deepEqual(calls[2], ['/api/admin/v1/system/dicts/manage/11/items/' + id, 'PUT'])
})

test('品类名称、商品单位、规格价格和装箱数量校验', async () => {
  await assert.rejects(saveCategory({ name: ' ' }), /名称/)
  const sku = { specSummary: '标准', saleUom: 'PIECE', piecesPerBox: 1, minSaleQty: 1, basePrice: 0 }
  const product = { name: '商品', categoryId: '2', unitName: '条', boxRatio: 1, attributes: [], skus: [sku] }
  await assert.rejects(saveProduct({ ...product, unitName: '' }), /主计量单位/)
  await assert.rejects(saveProduct(product), /销售价/)
  await assert.rejects(saveProduct({ ...product, skus: [{ ...sku, piecesPerBox: '' }] }), /箱装/)
})
