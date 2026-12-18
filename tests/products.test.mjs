import assert from 'node:assert/strict'
import test from 'node:test'
import {
  deleteProduct,
  getSaleableProducts,
  listProducts,
  saveProduct,
  updateProductStatus,
} from '../src/api/products.ts'
import { listingChoices } from '../src/views/listingSelection.ts'

test('product api filters, creates with attributes/skus, updates preserving sku id, toggles status and deletes with version', async (t) => {
  const calls = []
  const responses = [
    Response.json({ items: [], total: 0, page: 1, size: 20 }),
    Response.json({
      product: {
        id: '301',
        code: 'SPU000301',
        name: '安迪赛事级台呢',
        categoryId: '10',
        masterStatus: 'ACTIVE',
        enabled: true,
        version: 1,
      },
      attributes: [{ id: '1', attrName: '材质', attrValue: '80% 澳洲羊毛', showFront: true, sortOrder: 0 }],
      skus: [{ id: '501', skuCode: 'SKU000501', specSummary: '988 蓝色 / 整张', basePrice: 1280, costPrice: 920, piecesPerBox: 1, saleUom: 'PIECE', minSaleQty: 1, barcode: '', status: 'ENABLED', version: 1 }],
    }),
    Response.json({
      product: {
        id: '301',
        code: 'SPU000301',
        name: '安迪赛事级台呢（升级版）',
        categoryId: '10',
        masterStatus: 'ACTIVE',
        enabled: true,
        version: 2,
      },
      attributes: [],
      skus: [{ id: '501', skuCode: 'SKU000501', specSummary: '988 蓝色 / 整张', basePrice: 1380, costPrice: 950, piecesPerBox: 1, saleUom: 'PIECE', minSaleQty: 1, barcode: '', status: 'ENABLED', version: 2 }],
    }),
    Response.json({ id: '301', code: 'SPU000301', enabled: false, masterStatus: 'DISCONTINUED', version: 3 }),
    new Response(null, { status: 204 }),
  ]
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init })
    return responses.shift()
  })

  await listProducts({ keyword: '台呢', categoryId: '10', masterStatus: 'ACTIVE', enabled: 'true' }, 1, 20)
  const created = await saveProduct({
    code: '',
    name: '安迪赛事级台呢',
    shortName: '安迪台呢',
    categoryId: '126239212850159616',
    supplierId: '126236643139534849',
    brandName: '安迪',
    description: '赛事专用台呢',
    imageKey: '',
    unitName: '张',
    auxUnitName: '箱',
    boxRatio: 10,
    taxRate: '13%',
    needCert: true,
    leadTimeDays: 5,
    tags: '赛事专用',
    remark: '',
    masterStatus: 'ACTIVE',
    enabled: true,
    attributes: [{ attrName: '材质', attrValue: '80% 澳洲羊毛', showFront: true, sortOrder: 0 }],
    skus: [
      {
        skuCode: '',
        specSummary: '988 蓝色 / 整张',
        basePrice: 1280,
        costPrice: 920,
        piecesPerBox: 1,
        saleUom: 'PIECE',
        minSaleQty: 1,
        barcode: '',
        status: 'ENABLED',
      },
    ],
  })

  await saveProduct(
    {
      code: created.product.code,
      name: '安迪赛事级台呢（升级版）',
      shortName: '安迪台呢',
      categoryId: '10',
      supplierId: '201',
      brandName: '安迪',
      description: '',
      imageKey: '',
      unitName: '张',
      auxUnitName: '箱',
      boxRatio: 10,
      taxRate: '13%',
      needCert: true,
      leadTimeDays: 5,
      tags: '',
      remark: '',
      masterStatus: 'ACTIVE',
      enabled: true,
      attributes: [],
      skus: [
        {
          id: '126239212850159699',
          skuCode: 'SKU000501',
          specSummary: '988 蓝色 / 整张',
          basePrice: 1380,
          costPrice: null,
          piecesPerBox: 1,
          saleUom: 'PIECE',
          minSaleQty: 1,
          barcode: '',
          status: 'ENABLED',
        },
      ],
    },
    created.product,
  )

  await updateProductStatus({ ...created.product, version: 2 }, false, 'DISCONTINUED')
  await deleteProduct({ ...created.product, version: 3 })

  assert.equal(calls[0].url, '/api/admin/v1/catalog/products?keyword=%E5%8F%B0%E5%91%A2&categoryId=10&masterStatus=ACTIVE&enabled=true&page=1&size=20')
  assert.equal(calls[1].url, '/api/admin/v1/catalog/products')
  assert.equal(calls[1].init.method, 'POST')
  assert.equal(JSON.parse(calls[1].init.body).categoryId, '126239212850159616')
  assert.equal(JSON.parse(calls[1].init.body).supplierId, '126236643139534849')
  assert.equal(JSON.parse(calls[1].init.body).skus.length, 1)
  assert.equal(calls[2].url, '/api/admin/v1/catalog/products/301')
  assert.equal(calls[2].init.method, 'PUT')
  assert.equal(JSON.parse(calls[2].init.body).skus[0].id, '126239212850159699')
  assert.equal(JSON.parse(calls[2].init.body).skus[0].costPrice, null)
  assert.equal(calls[3].url, '/api/admin/v1/catalog/products/301/status')
  assert.equal(calls[3].init.method, 'PUT')
  assert.equal(calls[4].url, '/api/admin/v1/catalog/products/301?version=3')
  assert.equal(calls[4].init.method, 'DELETE')

  t.mock.restoreAll()
  const omitCalls = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    omitCalls.push(url)
    return Response.json({ items: [], total: 0, page: 1, size: 50 })
  })
  await listProducts({ categoryId: '126236643139534850' }, 1, 50)
  assert.equal(omitCalls[0], '/api/admin/v1/catalog/products?categoryId=126236643139534850&page=1&size=50')
})

test('saleable products use a single unpaged read and filter by master or SKU without more requests', async t => {
  const data = Array.from({ length: 28 }, (_, index) => ({
    productCode: 'SP' + (1001 + index), productName: '竞技台呢 ' + (index + 1),
    categoryCode: 'C01', categoryName: '台呢', categoryEnabled: true, baseUnit: '卷',
    supplierCode: 'S01', supplierName: '锦程纺织', description: '俱乐部赛事用台呢',
    image: { file_key: 'catalog/cloth.png', url: 'https://example.test/catalog/cloth.png' },
    skus: [{ skuCode: 'SKU' + (101 + index), spec: '赛事绿', baseSalePrice: 1280,
      defaultPackQty: 6, minSaleQty: 1, saleUnitMode: 'CASE', alreadyListed: false }],
  }))
  data[0].skus.unshift({ ...data[0].skus[0], skuCode: 'SKU100', spec: '蓝色', alreadyListed: true })
  const calls = []
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    calls.push([init.method ?? 'GET', path, init.body])
    return Response.json(data)
  })
  const products = await getSaleableProducts()
  assert.deepEqual(products, data)
  assert.equal(listingChoices(products, '').choices.length, 28)
  const match = listingChoices(products, '  竞技台呢 1 ').match
  assert.equal(match.skuCode, 'SKU101')
  assert.equal(match.saleUnitMode, 'CASE')
  assert.equal(match.defaultPackQty, 6)
  assert.equal(match.baseSalePrice, 1280)
  assert.equal(match.supplierName, '锦程纺织')
  assert.deepEqual(match.image, data[0].image)
  assert.equal(match.description, data[0].description)
  assert.equal(listingChoices(products, 'sp1028').match.skuCode, 'SKU128')
  assert.equal(listingChoices(products, 'sku128').match.productCode, 'SP1028')
  assert.equal(listingChoices(products, '竞技台呢').match, null)
  assert.match(listingChoices(products, 'sku100').message, /全部添加/)
  products[0].skus.push({ ...products[0].skus[0], skuCode: 'SKU1' })
  const occupied = listingChoices(products, 'SKU1')
  assert.equal(occupied.match, null)
  assert.equal(occupied.choices.length, 28)
  assert.match(occupied.message, /全部添加/)
  assert.deepEqual(calls, [['GET', '/api/admin/v1/catalog/products/saleable-options', undefined]])
})

test('disabled categories, missing specifications and occupied listings cannot bind a wrong SKU', () => {
  const master = {
    productName: '斯诺克巧粉', productCode: 'SP1001', categoryEnabled: true, image: null,
    description: null, supplierCode: null, supplierName: null,
    skus: ['蓝', '绿'].map((spec, i) => ({ skuCode: 'CF0' + i, spec, alreadyListed: false })),
  }
  const multi = listingChoices([master], master.productName)
  assert.equal(multi.match, null)
  assert.equal(multi.choices.length, 2)
  assert.match(multi.message, /多个匹配规格/)
  const green = listingChoices([master], 'CF01').match
  assert.equal(green.spec, '绿')
  assert.equal(green.image, null)
  assert.equal(green.description, null)
  for (const [product, query, reason] of [
    [{ ...master, categoryEnabled: false }, 'CF01', /品类未启用/],
    [{ ...master, skus: [] }, master.productCode, /暂无有效规格/],
    [{ ...master, skus: master.skus.map(s => ({ ...s, alreadyListed: true })) }, master.productName, /全部添加/],
    [master, '木质球杆', /未找到匹配/],
  ]) {
    const result = listingChoices([product], query)
    assert.deepEqual(result.choices, [])
    assert.equal(result.match, null)
    assert.match(result.message, reason)
  }
  assert.match(listingChoices([], '').message, /暂无可售商品/)
})

test('名称唯一匹配已发布品类，清空、同名歧义和下架品类不回填', async () => {
  const { matchedCategory } = await import('../src/views/productForm.ts')
  const choices = [{ name: '测试球杆', categoryName: '球杆' }]
  const active = [{ id: '126236643139534849', name: '球杆' }]
  assert.equal(matchedCategory('测试球杆', choices, active), active[0].id)
  assert.equal(matchedCategory('', choices, active), '')
  assert.equal(matchedCategory('测试球杆', choices, []), '')
  assert.equal(matchedCategory('测试球杆', [...choices, { name: '测试球杆', categoryName: '其他' }], active), '')
})

test('供货起订量未填写时保留历史差异，填写后同步各规格，独立箱规不变', async () => {
  const { commonMinimum, supplySkus } = await import('../src/views/productForm.ts')
  const rows = [
    { id: '11', minSaleQty: 2, piecesPerBox: 5, saleUom: 'PIECE' },
    { id: '12', minSaleQty: 3, piecesPerBox: 8, saleUom: 'BOX' },
  ]
  assert.equal(commonMinimum(rows), '')
  assert.deepEqual(supplySkus(rows, '', 5, 5), rows)
  const saved = supplySkus(rows, 6, 7, 5)
  assert.equal(commonMinimum(saved), 6)
  assert.deepEqual(saved.map(s => s.piecesPerBox), [7, 8])
  assert.deepEqual(saved.map(s => s.saleUom), ['PIECE', 'BOX'])
  assert.equal(rows[1].minSaleQty, 3)
})

test('启停不更改商品状态，授权仓库存量 4 件预警、5 件不预警，无权限不展示零库存', async t => {
  const { productStock } = await import('../src/api/products.ts')
  let available = true
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    if (path.endsWith('/status')) {
      assert.deepEqual(JSON.parse(init.body), { version: 3, enabled: true, masterStatus: 'DRAFT' })
      return Response.json({})
    }
    return Response.json({ available, items: [
      { productCode: 'A', skuCode: 'A1', quantity: 4 },
      { productCode: 'B', skuCode: 'B1', quantity: 3 },
      { productCode: 'B', skuCode: 'B2', quantity: 2 },
      { productCode: 'C', skuCode: 'C1', quantity: 0 },
    ] })
  })
  await updateProductStatus({ id: '1', masterStatus: 'DRAFT', version: 3 }, true)
  const stock = await productStock()
  assert.equal(stock.low, 2)
  assert.equal(stock.products.get('C'), 0)
  available = false
  assert.equal(await productStock(), null)
})

test('品类和商品批量导入仅新增并跳过，全部重复也算成功', async t => {
  const { importCatalog } = await import('../src/api/catalogImport.ts')
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    assert.match(url, /master-data\/(products|categories)\/import$/)
    assert.equal(body.get('mode'), 'CREATE')
    assert.equal(body.get('duplicate'), 'SKIP')
    return Response.json({ created: 0, skipped: 2 })
  })
  for (const module of ['products', 'categories']) {
    for (const ext of ['csv', 'xls', 'xlsx']) {
      assert.deepEqual(await importCatalog(module, new File(['示例'], '模板.' + ext)), { created: 0, skipped: 2 })
    }
    await assert.rejects(importCatalog(module, new File([], '空表.xlsx')), /非空/)
  }
})
