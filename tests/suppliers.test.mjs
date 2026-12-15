import assert from 'node:assert/strict'
import test from 'node:test'
import {
  deleteSupplier,
  listSuppliers,
  saveSupplier,
  updateSupplierStatus,
} from '../src/api/suppliers.ts'

test('supplier api filters, creates with contacts/banks/certs, updates status and deletes with version', async (t) => {
  const calls = []
  const responses = [
    Response.json({ items: [], total: 0, page: 1, size: 20 }),
    Response.json({
      supplier: { id: '201', supplierCode: 'SUP001', name: '瑞盖制造', cooperationStatus: 'COOPERATING', enabled: true, version: 1 },
      contacts: [],
      bankAccounts: [],
      certificates: [],
    }),
    Response.json({ id: '201', supplierCode: 'SUP001', enabled: false, cooperationStatus: 'PAUSED', version: 2 }),
    new Response(null, { status: 204 }),
  ]
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init })
    return responses.shift()
  })

  await listSuppliers({ keyword: '瑞盖', cooperationStatus: 'COOPERATING', enabled: 'true' }, 1, 20)
  const created = await saveSupplier({
    supplierCode: '',
    name: '瑞盖制造',
    shortName: '瑞盖',
    supplierType: '生产制造商',
    supplierLevel: '核心供应商',
    industry: '体育用品制造',
    mainCategoryCode: 'CAT001',
    mainCategoryName: '台呢',
    sourceChannel: '平台招商',
    cooperationStatus: 'COOPERATING',
    enabled: true,
    creditCode: '91410300MA000001XX',
    registeredAddress: '洛阳市',
    detailAddress: '洛阳市高新区',
    legalPerson: '张三',
    legalPhone: '13800138000',
    settlementMode: '月结 30 天',
    settlementDays: 30,
    invoiceType: '增值税专用发票',
    taxRate: '13%',
    deliveryMode: '供应商送货',
    leadTimeDays: 7,
    ndaSigned: true,
    qaSigned: true,
    remark: '',
    contacts: [{ contactName: '李四', contactType: '业务联系人', phone: '13900139000', email: '', position: '', isDefault: true }],
    bankAccounts: [],
    certificates: [],
    offers: [{ skuId: '126239212850159618', spuId: '126239212850159617', supplyPrice: 880, quoteUnit: '张', minOrderQty: 1, supplyCycleDays: 7, validFrom: '', validTo: '2027-12-31', remark: '总部仓发货', enabled: true }],
  })
  await updateSupplierStatus(created.supplier, false, 'PAUSED')
  await deleteSupplier({ ...created.supplier, version: 2 })

  assert.equal(calls[0].url, '/api/admin/v1/supply/suppliers?keyword=%E7%91%9E%E7%9B%96&cooperationStatus=COOPERATING&enabled=true&page=1&size=20')
  assert.equal(calls[1].url, '/api/admin/v1/supply/suppliers')
  assert.equal(calls[1].init.method, 'POST')
  assert.equal(JSON.parse(calls[1].init.body).contacts.length, 1)
  assert.equal(JSON.parse(calls[1].init.body).offers[0].spuId, '126239212850159617')
  assert.equal(JSON.parse(calls[1].init.body).offers[0].skuId, '126239212850159618')
  assert.equal(calls[2].url, '/api/admin/v1/supply/suppliers/201/status')
  assert.equal(calls[2].init.method, 'PUT')
  assert.equal(calls[3].url, '/api/admin/v1/supply/suppliers/201?version=2')
  assert.equal(calls[3].init.method, 'DELETE')
})
