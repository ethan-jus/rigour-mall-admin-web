import assert from 'node:assert/strict'
import test from 'node:test'
import { certificateType, detailFields, headers, matchProduct, newOffer, statusLabels, supplierIssues } from '../src/views/supplierForm.ts'
import {
  deleteSupplier,
  importSuppliers,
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
    Response.json({ id: '201', supplierCode: 'SUP001', enabled: false, cooperationStatus: 'COOPERATING', version: 2 }),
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
  await updateSupplierStatus(created.supplier, false)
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


test('供应商仅展示合作中、停止合作，历史终止记录归入停止合作', () => {
  assert.deepEqual(statusLabels, { COOPERATING: '合作中', PAUSED: '停止合作', TERMINATED: '停止合作' })
  for (const [cooperationStatus, label] of Object.entries(statusLabels)) {
    const fields = detailFields('基础信息', { cooperationStatus }, {})
    assert.equal(fields.find(([name]) => name === '供应商状态')[1], label)
  }
})

test('启停独立于合作状态，启用已停止合作的档案不改变合作状态', async t => {
  const bodies = []
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    bodies.push(JSON.parse(init.body))
    return Response.json({})
  })
  await updateSupplierStatus({ id: '1', version: 5, cooperationStatus: 'PAUSED' }, true)
  await updateSupplierStatus({ id: '1', version: 6, cooperationStatus: 'COOPERATING' }, false)
  assert.deepEqual(bodies, [{ version: 5, enabled: true }, { version: 6, enabled: false }])
})

test('导入透传新增跳过、编辑覆盖并识别零新增，格式错误不发请求', async t => {
  const urls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    urls.push(url)
    assert.equal(init.body.get('file').name, '供应商.csv')
    return Response.json({ created: 0, updated: 1, skipped: 1 })
  })
  const file = new File(['示例'], '供应商.csv')
  await importSuppliers(file, 'CREATE', 'SKIP')
  assert.deepEqual(await importSuppliers(file, 'UPSERT', 'OVERWRITE'), { created: 0, updated: 1, skipped: 1 })
  await assert.rejects(importSuppliers(new File(['x'], 'a.txt'), 'CREATE', 'SKIP'), /xlsx/)
  assert.deepEqual(urls, ['/api/admin/v1/master-data/suppliers/import?mode=CREATE&duplicate=SKIP',
    '/api/admin/v1/master-data/suppliers/import?mode=UPSERT&duplicate=OVERWRITE'])
})

test('供货名称带出编码和单位，切换商品保持周期与备注，同名按编码消歧', () => {
  const products = [{ id: '100000000000000001', name: '甲', code: '001', unitName: '张' },
    { id: '100000000000000002', name: '乙', code: '002', unitName: '件' }]
  const row = { ...newOffer(), productName: '甲', remark: '定制', supplyPrice: 2 }
  matchProduct(row, products)
  assert.equal(row.productCode, '001')
  assert.equal(row.supplyCycleDays, 7)
  row.productName = '乙'
  matchProduct(row, products)
  assert.equal(row.productCode, '002')
  assert.equal(row.quoteUnit, '件')
  assert.equal(row.remark, '定制')
  assert.equal(row.supplyPrice, 2)
  products.push({ ...products[1], code: '003', id: '100000000000000003' })
  row.productCode = ''
  matchProduct(row, products)
  assert.equal(row.spuId, '')
  row.productCode = '003'
  matchProduct(row, products, true)
  assert.equal(row.spuId, '100000000000000003')
})

test('停止合作的档案新增编辑也校验三项基础资料、供货行数、重复、到期日及单价', () => {
  const draft = { name: '', shortName: '', creditCode: '', cooperationStatus: 'PAUSED', offers: [] }
  assert.deepEqual(supplierIssues(draft).map(e => e.id), ['name', 'shortName', 'creditCode', 'add-offers'])
  Object.assign(draft, { name: '全称', shortName: '简称', creditCode: '913100000000000001' })
  const offer = { ...newOffer(), productName: '甲', productCode: '001', spuId: '1', supplyPrice: 0.01 }
  draft.offers = [offer]
  assert.deepEqual(supplierIssues(draft), [])
  draft.offers.push({ ...offer, supplyCycleDays: 366, validTo: '2001-01-01', supplyPrice: 0 })
  assert.deepEqual(supplierIssues(draft).map(e => e.id), ['code1', 'cycle1', 'expire1', 'price1'])
})

test('详情还原原型字段顺序，非展示证照类型按名称匹配', () => {
  assert.deepEqual(headers.offers, ['商品名称', '商品编码', '供货周期（天）', '到期时间', '供货单价（元）', '备注', '供货状态'])
  assert.deepEqual(detailFields('基础信息', {}, {}).map(([k]) => k), ['供应商全称', '供应商简称', '统一社会信用代码', '供应商类型',
    '注册地址', '实际经营地址', '所属行业', '主营供货品类', '供应商来源', '供应商等级', '供应商状态'])
  assert.deepEqual(detailFields('系统自动生成字段', { createdAt: '2026-01-01T00:00:00', updatedAt: '2026-01-02T00:00:00' }, {})
    .map(([k]) => k), ['供应商编码', '创建人', '创建时间', '更新人', '更新时间'])
  const dict = { supplier_cert_type: [{ code: 'LICENSE', label: '营业执照' }, { code: 'OTHER', label: '其他' }] }
  assert.equal(certificateType(dict, '营业执照'), 'LICENSE')
  assert.equal(certificateType(dict, '资格证明'), 'OTHER')
})
