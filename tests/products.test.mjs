import assert from 'node:assert/strict'
import test from 'node:test'
import {
  deleteProduct,
  listProducts,
  saveProduct,
  updateProductStatus,
} from '../src/api/products.ts'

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
