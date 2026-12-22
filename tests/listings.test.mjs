import assert from 'node:assert/strict'
import test from 'node:test'
import { canChangeListingSku, listingChoiceCounts, listingChoices, supplierLabels } from '../src/views/listingSelection.ts'
import { newRequestKey } from '../src/api/http.ts'
import { exportListings, listingUnit } from '../src/api/listingExport.ts'
import { listingImportOptions, listingLabels, listingStatusActions, listingStatusOptions, loadListingLabels, promotionUnitLabel } from '../src/api/listingDisplay.ts'
import { canKeepEmptyListingImages, changeListingStatus, createListing, deleteListing, downloadListingTemplate, getListingSupplierOptions, getListings, importListings, updateListing, uploadListingImages } from '../src/api/listings.ts'

test('listing writes preserve the request key and send the backend version contract', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (path, request) => {
    calls.push({
      path,
      method: request.method,
      key: request.headers.get('Idempotency-Key'),
      body: JSON.parse(request.body),
    })
    return new Response(null, { status: 200 })
  })

  const draft = {
    productCode: 'SPU-001',
    skuCode: 'SKU-002',
    saleUnitMode: 'CASE',
    casePackQty: 6,
    description: '测试规格',
    imageFileKeys: ['catalog/test.jpg'],
  }
  const singleDraft = { ...draft, saleUnitMode: 'SINGLE', casePackQty: 12 }
  const listing = { saleProductNo: '9007199254740993', version: 3 }
  const paths = '/api/admin/v1/catalog/listings'

  await createListing(draft, 'create-key')
  await createListing(draft, 'create-key')
  await createListing({ ...draft, status: 'ON_SALE' }, 'create-published')
  await createListing(singleDraft, 'create-single')
  await updateListing(listing, draft, 'update-key')
  await updateListing(listing, { ...singleDraft, casePackQty: 24 }, 'update-single')
  await updateListing(listing, { ...draft, status: 'OFF_SHELF' }, 'update-status')
  await changeListingStatus(listing, 'ON_SALE', 'publish-key')

  const boxBody = { ...draft, boxQty: 6 }
  const create = { path: paths, method: 'POST', key: 'create-key', body: { ...boxBody, status: 'PENDING' } }
  assert.deepEqual(calls, [
    create,
    create,
    { path: paths, method: 'POST', key: 'create-published', body: { ...boxBody, status: 'ON_SALE' } },
    { path: paths, method: 'POST', key: 'create-single', body: { ...singleDraft, boxQty: 1, status: 'PENDING' } },
    { path: `${paths}/${listing.saleProductNo}`, method: 'PUT', key: 'update-key', body: { ...boxBody, version: 3 } },
    {
      path: `${paths}/${listing.saleProductNo}`,
      method: 'PUT',
      key: 'update-single',
      body: { ...singleDraft, casePackQty: 24, boxQty: 1, version: 3 },
    },
    {
      path: `${paths}/${listing.saleProductNo}`,
      method: 'PUT',
      key: 'update-status',
      body: { ...boxBody, status: 'OFF_SHELF', version: 3 },
    },
    {
      path: `${paths}/${listing.saleProductNo}/status`,
      method: 'PATCH',
      key: 'publish-key',
      body: { status: 'ON_SALE', version: 3 },
    },
  ])
})

test('在售与促销每次进入页面只读一批字典，使用最新标签并按功能隔离同名编码', async (t) => {
  const dictionaries = {
    catalog_listing_status: { ON_SALE: '上架中', PENDING: '新草稿' },
    catalog_listing_publishing_status: { PUBLISHED: '上架成功' },
    catalog_listing_unit_mode: { CASE: '按整箱', SINGLE: '单件' },
    catalog_listing_import_mode: { CREATE_ONLY: '添加', CREATE_OR_UPDATE: '添加或更新' },
    catalog_listing_duplicate_strategy: { SKIP: '忽略', OVERWRITE: '替换' },
    catalog_promotion_status: { DISABLED: '已停用' },
    catalog_promotion_type: { PRODUCT_GIFT: '指定品赠送' },
    catalog_promotion_enabled: { DISABLED: '未打开' },
    catalog_promotion_unit_mode: { CASE: '箱', SINGLE: '件' },
    product_unit: { ROLL: '卷' },
    product_aux_unit: { 箱: '外箱' },
  }
  const requests = []
  t.mock.method(globalThis, 'fetch', async (path) => {
    const url = new URL(path, 'http://localhost')
    assert.equal(url.pathname, '/api/admin/v1/system/dicts')
    assert.equal(url.searchParams.get('history'), 'true')
    requests.push(url.searchParams.get('codes').split(','))
    return Response.json(Object.fromEntries(Object.entries(dictionaries).map(([key, items]) =>
      [key, Object.entries(items).map(([code, label], sortOrder) => ({ code, label, sortOrder }))])))
  })
  const labels = await loadListingLabels()
  assert.equal(listingUnit({ baseUnit: 'ROLL', casePackQty: 6 }, labels.unit.CASE, labels.productUnit), '卷 / 按整箱 6 卷')
  assert.equal(promotionUnitLabel(labels.promotionUnit, 'SINGLE', 'ROLL', labels.productUnit), '卷')
  const historical = listingLabels({
    product_unit: [{ code: 'ROLL', label: '历史卷', enabled: false }],
    catalog_promotion_unit_mode: [{ code: 'CASE', label: '禁用箱', enabled: false }],
  })
  assert.equal(historical.productUnit.ROLL, '历史卷')
  assert.deepEqual(historical.promotionUnit, {})
  assert.equal(labels.productAuxUnit['箱'], '外箱')
  assert.equal(labels.status.ON_SALE, '上架中')
  assert.equal(labels.publishing.PUBLISHED, '上架成功')
  assert.equal(labels.unit.CASE, '按整箱')
  assert.equal(labels.promotionStatus.DISABLED, '已停用')
  assert.equal(labels.promotionEnabled.DISABLED, '未打开')
  assert.equal(labels.promotionType.PRODUCT_GIFT, '指定品赠送')
  assert.equal(promotionUnitLabel(labels.promotionUnit, 'CASE', '卷'), '箱')
  assert.equal(promotionUnitLabel(labels.promotionUnit, 'SINGLE', '卷'), '卷')
  assert.equal(promotionUnitLabel(labels.promotionUnit, 'SINGLE'), '件')
  assert.equal(promotionUnitLabel({}, 'SINGLE', '卷'), '—')
  dictionaries.catalog_listing_status.ON_SALE = '可下单'
  assert.equal((await loadListingLabels()).status.ON_SALE, '可下单')
  assert.deepEqual(requests, [Object.keys(dictionaries), Object.keys(dictionaries)])
})

test('货架按钮只使用已授权的动作，发布、取消发布、停售分别提交对应状态', async (t) => {
  const labels = listingLabels({
    catalog_listing_status: [
      { code: 'ON_SALE', label: '在售' }, { code: 'PENDING', label: '待发布' }, { code: 'OFF_SHELF', label: '停售' },
    ],
  })
  const draft = { allowedActions: ['VIEW', 'PUBLISH'] }
  const live = { saleProductNo: 'SAL-1780000000101', version: 3, allowedActions: ['VIEW', 'EDIT', 'UNPUBLISH', 'OFF_SHELF'] }
  const buttons = row => listingStatusActions(labels, row, true)
  assert.deepEqual(buttons(draft).map(op => op.label), ['发布'])
  assert.deepEqual(buttons(live).map(op => op.label), ['取消发布', '停售'])
  assert.deepEqual(buttons({ allowedActions: ['OFF_SHELF'] }).map(op => op.label), ['停售'])
  assert.deepEqual(buttons({ allowedActions: ['VIEW'] }), [])
  assert.deepEqual(listingStatusActions(labels, live, false), [])
  const changes = []
  t.mock.method(globalThis, 'fetch', async (path, request) => {
    assert.equal(path, '/api/admin/v1/catalog/listings/SAL-1780000000101/status')
    assert.equal(request.method, 'PATCH')
    changes.push(JSON.parse(request.body))
    return new Response(null, { status: 200 })
  })
  for (const op of [...buttons(draft), ...buttons(live)]) {
    await changeListingStatus(live, op.target, op.action)
  }
  assert.deepEqual(changes, [
    { status: 'ON_SALE', version: 3 }, { status: 'PENDING', version: 3 }, { status: 'OFF_SHELF', version: 3 },
  ])
  delete labels.status.PENDING
  assert.deepEqual(buttons(live).map(op => op.label), ['停售'])
})

test('在售编辑、导入选项取字典与权限交集，缺失或禁用的选项不会回填', () => {
  const labels = listingLabels({
    catalog_listing_status: [{ code: 'ON_SALE', label: '上架' }, { code: 'PENDING', label: '草稿' }],
    catalog_listing_import_mode: [{ code: 'CREATE_ONLY', label: '添加' }, { code: 'CREATE_OR_UPDATE', label: '更新' }],
    catalog_listing_duplicate_strategy: [{ code: 'SKIP', label: '忽略' }, { code: 'OVERWRITE', label: '替换' }],
  })
  const row = { status: 'ON_SALE', allowedActions: ['OFF_SHELF'] }
  assert.deepEqual(listingStatusOptions(labels, null, false), [['PENDING', '草稿']])
  assert.deepEqual(listingStatusOptions(labels, null, true), [['ON_SALE', '上架'], ['PENDING', '草稿']])
  assert.deepEqual(listingStatusOptions(labels, row, true), [['ON_SALE', '上架']])
  assert.deepEqual(listingStatusOptions(listingLabels({}), row, true), [])
  assert.deepEqual(listingImportOptions(labels, false), { modes: [['CREATE_ONLY', '添加']], strategies: [['SKIP', '忽略']] })
  assert.deepEqual(listingImportOptions(labels, true), {
    modes: [['CREATE_ONLY', '添加'], ['CREATE_OR_UPDATE', '更新']],
    strategies: [['SKIP', '忽略'], ['OVERWRITE', '替换']],
  })
  assert.deepEqual(listingImportOptions(listingLabels({}), true), { modes: [], strategies: [] })
})

test('listing unit displays the saved case quantity and can read older responses', () => {
  const single = { baseUnit: '个', saleUnitMode: 'SINGLE', boxQty: 1, defaultPackQty: 6 }

  assert.equal(listingUnit({ ...single, casePackQty: 24 }, '整箱'), '个 / 整箱 24 个')
  assert.equal(listingUnit(single, '按箱'), '个 / 按箱 6 个')
  assert.equal(listingUnit({ ...single, saleUnitMode: 'CASE', boxQty: 12 }, '整箱'), '个 / 整箱 12 个')
  assert.equal(listingUnit(single), '个')
  assert.equal(listingUnit({ ...single, defaultPackQty: null }), '个')
})

test('an image-free listing can be stopped but cannot be published or lose an existing gallery', () => {
  const live = { status: 'ON_SALE', firstPublishedAt: '2026-12-15T08:00:00Z', images: [] }
  assert.equal(canKeepEmptyListingImages(live, 'OFF_SHELF'), true)
  assert.equal(canKeepEmptyListingImages(live, 'ON_SALE'), false)
  assert.equal(canKeepEmptyListingImages({ ...live, images: [{ file_key: 'saved-image' }] }, 'OFF_SHELF'), false)
  const draft = { status: 'PENDING', firstPublishedAt: null, images: [] }
  assert.equal(canKeepEmptyListingImages(draft, 'PENDING'), true)
  assert.equal(canKeepEmptyListingImages(draft, 'ON_SALE'), false)
  assert.equal(canKeepEmptyListingImages(draft, 'OFF_SHELF'), false)
  assert.equal(canKeepEmptyListingImages({ ...draft, firstPublishedAt: '2026-12-15T08:00:00Z' }, 'PENDING'), false)
  assert.equal(canKeepEmptyListingImages({ ...draft, images: [{ file_key: 'saved-image' }] }, 'PENDING'), false)
  assert.equal(canKeepEmptyListingImages(null, 'PENDING'), false)
})

test('listing images use a multipart files field and preserve upload result order', async (t) => {
  const files = [
    new File([new Uint8Array([0xff, 0xd8, 0xff])], 'front.jpg', { type: 'image/jpeg' }),
    new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'side.png', { type: 'image/png' }),
  ]
  const uploaded = files.map((file) => ({
    fileName: file.name,
    file_key: `mall/listing/${file.name}`,
    url: `https://mall.example.test/mall/listing/${file.name}`,
    contentType: file.type,
    sizeBytes: file.size,
  }))

  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(path, '/api/admin/v1/catalog/listing-images')
    assert.equal(init.method, 'POST')
    assert.equal(init.headers.get('Content-Type'), null)
    const browserRequest = new Request(`http://localhost${path}`, init)
    assert.match(browserRequest.headers.get('Content-Type'), /^multipart\/form-data; boundary=/)
    const body = await browserRequest.formData()
    assert.deepEqual([...body.keys()], ['files', 'files'])
    assert.deepEqual(
      body.getAll('files').map(({ name, type, size }) => ({ name, type, size })),
      files.map(({ name, type, size }) => ({ name, type, size })),
    )
    return Response.json(uploaded)
  })

  assert.deepEqual(await uploadListingImages(files), uploaded)
})

test('listing draft deletion and spreadsheet import preserve versions, modes and request keys', async (t) => {
  const result = { createdCount: 1, updatedCount: 1, failedCount: 1, skippedCount: 0, errors: [{ rowNumber: 4, message: '箱规无效' }] }
  const listing = { saleProductNo: 'SALE-123', version: 5 }
  const draft = {
    file: new File(['xlsx'], 'import.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    importMode: 'CREATE_OR_UPDATE',
    duplicateStrategy: 'OVERWRITE',
  }
  const paths = []
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    paths.push(path)
    if (init.method === 'DELETE') {
      assert.equal(init.headers.get('Idempotency-Key'), 'delete-key')
      assert.equal(init.body, undefined)
      return new Response(null, { status: 204 })
    }
    assert.equal(init.method, 'POST')
    assert.equal(init.headers.get('Idempotency-Key'), 'import-key')
    assert.equal(init.headers.get('Content-Type'), null)
    const body = await new Request(`http://localhost${path}`, init).formData()
    assert.equal(body.get('file').name, 'import.xlsx')
    assert.equal(body.get('importMode'), 'CREATE_OR_UPDATE')
    assert.equal(body.get('duplicateStrategy'), 'OVERWRITE')
    return Response.json(result)
  })

  assert.equal((await deleteListing(listing, 'delete-key')).status, 204)
  assert.deepEqual(await importListings(draft, 'import-key'), result)
  assert.deepEqual(paths, [
    '/api/admin/v1/catalog/listings/SALE-123?version=5',
    '/api/admin/v1/catalog/listings/imports',
  ])
})

test('listing filters use supplier codes and Excel downloads keep the server workbook format', async (t) => {
  const supplierOptions = { items: [{ supplierCode: 'S-1', supplierName: '供应商' }] }
  const filename = '在售商品-2026-12-14.xlsx'
  const excelMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  const templateMime = 'application/vnd.ms-excel'
  const payload = new Uint8Array([0x50, 0x4b, 0x03, 0x04])
  const requests = []

  t.mock.method(globalThis, 'fetch', async (path) => {
    requests.push(path)
    if (path.endsWith('/supplier-options')) return Response.json(supplierOptions)
    if (path.includes('supplierCode=')) return Response.json({ items: [], page: 1, size: 10, total: 0 })
    if (path.endsWith('/import-template')) return new Response(payload, { headers: { 'Content-Type': templateMime } })
    assert.equal(path, '/api/admin/v1/catalog/listings/export')
    return new Response(payload, { headers: {
      'Content-Type': excelMime,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'X-Export-Count': '101',
    } })
  })
  let downloadedBlob
  let clicked = false
  const anchor = { click() { clicked = true } }
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => anchor } })
  t.after(() => { delete globalThis.document })
  t.mock.method(URL, 'createObjectURL', (blob) => { downloadedBlob = blob; return 'blob:listing-test' })

  assert.deepEqual(await getListingSupplierOptions(), supplierOptions)
  await getListings({ productName: '', categoryCode: '', supplierCode: 'S-1', status: '' }, 1, 10)
  await downloadListingTemplate()
  assert.ok(clicked)
  assert.equal(anchor.download, '在售商品-导入模板.xls')
  assert.equal(downloadedBlob.type, templateMime)
  clicked = false
  assert.equal(await exportListings(), 101)
  assert.deepEqual(requests, [
    '/api/admin/v1/catalog/listings/supplier-options',
    '/api/admin/v1/catalog/listings?supplierCode=S-1&page=1&size=10',
    '/api/admin/v1/catalog/listings/import-template',
    '/api/admin/v1/catalog/listings/export',
  ])
  assert.ok(clicked)
  assert.equal(anchor.download, filename)
  assert.equal(downloadedBlob.type, excelMime)
  assert.deepEqual(new Uint8Array(await downloadedBlob.arrayBuffer()), payload)
})

test('普通 HTTP 下上传 CSV 保留文件内容、独立的重复策略和重试请求键', async (t) => {
  t.mock.method(globalThis.crypto, 'randomUUID', () => undefined)
  const key = newRequestKey()
  assert.match(key, /^[a-f0-9]{32}$/)
  assert.notEqual(key, newRequestKey())
  const csv = '商品名称,品类,售卖价格,成本价,单位,供应商名称,库存,累计销量,商品状态,发布状态\r\n皮头,配件,18.6,,件,,,,待发布,false'
  const file = new File([csv], '台球用品.csv', { type: 'text/csv' })
  const draft = { file, importMode: 'CREATE_ONLY', duplicateStrategy: 'OVERWRITE' }
  const result = { createdCount: 1, updatedCount: 0, skippedCount: 0, failedCount: 0, errors: [] }
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(path, '/api/admin/v1/catalog/listings/imports')
    assert.equal(init.headers.get('Idempotency-Key'), key)
    const data = await new Request('http://dev.test' + path, init).formData()
    assert.equal(data.get('file').name, file.name)
    assert.equal(await data.get('file').text(), csv)
    assert.equal(data.get('importMode'), 'CREATE_ONLY')
    assert.equal(data.get('duplicateStrategy'), 'OVERWRITE')
    return Response.json(result)
  })
  assert.deepEqual(await importListings(draft, key), result)
  assert.deepEqual(await importListings(draft, key), result)
})

test('十列覆盖按新增并更新和覆盖提交，并保留部分成功结果与失败行号', async (t) => {
  const csv = '商品名称,品类,售卖价格,成本价,单位,供应商名称,库存,累计销量,商品状态,发布状态\r\n'
    + 'TIP-125M,,,,整箱,,,,在售,TRUE\r\nCHALK-12,,,,单个,,,,停售,TRUE'
  const file = new File([csv], '在售商品.csv', { type: 'text/csv' })
  const result = {
    createdCount: 0, updatedCount: 1, skippedCount: 0, failedCount: 1,
    errors: [{ rowNumber: 3, message: '商品状态与发布状态不一致' }],
  }
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(path, '/api/admin/v1/catalog/listings/imports')
    assert.equal(init.method, 'POST')
    assert.equal(init.headers.get('Idempotency-Key'), 'overwrite-ten-columns')
    assert.equal(init.body.get('importMode'), 'CREATE_OR_UPDATE')
    assert.equal(init.body.get('duplicateStrategy'), 'OVERWRITE')
    assert.equal(await init.body.get('file').text(), csv)
    return Response.json(result)
  })
  const draft = { file, importMode: 'CREATE_OR_UPDATE', duplicateStrategy: 'OVERWRITE' }
  assert.deepEqual(await importListings(draft, 'overwrite-ten-columns'), result)
})

test('新增展示商品和规格总数，已录入与品类不可用不重复计数', () => {
  const sku = { skuCode: 'S01', alreadyListed: true }
  const master = { productName: '球杆', productCode: 'P01', categoryEnabled: true,
    skus: [sku, { skuCode: 'S02', alreadyListed: false }] }
  const products = [
    master,
    { ...master, productCode: 'P02', categoryEnabled: false,
      skus: [{ ...sku, skuCode: 'S03' }, { skuCode: 'S04', alreadyListed: false }] },
    { ...master, productCode: 'P03', skus: [] },
  ]
  const counts = listingChoiceCounts(products)
  assert.deepEqual(counts, { products: 3, skus: 4, listed: 2, unavailable: 1, available: 1, withoutSkus: 1 })
  assert.equal(listingChoices(products, '').choices.length, counts.available)
  assert.deepEqual(listingChoices(products, '').choices.map(row => row.skuCode), ['S02'])
  assert.deepEqual(listingChoiceCounts([]), { products: 0, skus: 0, listed: 0, unavailable: 0, available: 0, withoutSkus: 0 })
})

test('在售模板及清单不将非工作簿响应或空附件保存为成功下载', async t => {
  const responses = [
    Response.json({}),
    new Response('', { headers: { 'Content-Type': 'application/vnd.ms-excel' } }),
    new Response('', { headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'X-Export-Count': '0',
    } }),
  ]
  t.mock.method(globalThis, 'fetch', async () => responses.shift())
  await assert.rejects(downloadListingTemplate(), /模板/)
  await assert.rejects(downloadListingTemplate(), /模板/)
  await assert.rejects(exportListings(), /Excel/)
})

test('输入其他商品的已占用或不可用编码时不能直接绑定同名商品，选择顺序和大小写不影响判断', () => {
  const named = { productCode: 'B', productName: 'QA002', categoryEnabled: true, skus: [{ skuCode: 'QF001' }] }
  for (const categoryEnabled of [true, false]) {
    const coded = { productCode: 'A', productName: '台呢', categoryEnabled, skus: [{ skuCode: 'QA002', alreadyListed: true }] }
    for (const products of [[named, coded], [coded, named]]) {
      const result = listingChoices(products, ' qa002 ')
      assert.equal(result.match, null)
      assert.match(result.message, /请选择具体规格/)
      assert.match(result.message, categoryEnabled ? /全部添加/ : /品类未启用/)
      assert.equal(result.choices[0].skuCode, 'QF001')
      assert.equal(listingChoices(products, 'QF001').match.skuCode, 'QF001')
    }
  }
})

test('供应商显示唯一简称，重名和空白回退全名，保持编码关联', () => {
  const labels = supplierLabels([
    { supplierCode: '1', supplierName: '甲公司', supplierShortName: '甲' },
    { supplierCode: '2', supplierName: '乙公司', supplierShortName: '同名' },
    { supplierCode: '3', supplierName: '丙公司', supplierShortName: ' 同名 ' },
    { supplierCode: '4', supplierName: '丁公司', supplierShortName: ' ' },
  ])
  assert.deepEqual([...labels.values()], ['甲', '乙公司', '丙公司', '丁公司'])
})

test('只有未首发且服务端明确授予编辑和换规格的草稿可以换规格', () => {
  const draft = { status: 'PENDING', firstPublishedAt: null, allowedActions: ['EDIT', 'CHANGE_SKU'] }
  assert.equal(canChangeListingSku(draft), true)
  for (const patch of [
    { status: 'ON_SALE' }, { status: 'OFF_SHELF' }, { firstPublishedAt: '2026-12-01T12:00:00Z' },
    { firstPublishedAt: undefined }, { allowedActions: ['EDIT'] }, { allowedActions: ['CHANGE_SKU'] }, { allowedActions: [] },
  ]) assert.equal(canChangeListingSku({ ...draft, ...patch }), false)
})

test('编辑草稿只允许选回自己的原规格和未占用规格，不能误选同名商品', () => {
  const original = { productCode: 'A', skuCode: 'S1' }
  const options = [{ productCode: 'A', productName: '球杆', categoryEnabled: true, skus: [
    { skuCode: 'S1', alreadyListed: true }, { skuCode: 'S2', alreadyListed: false },
  ] }, { productCode: 'B', productName: '球杆', categoryEnabled: true, skus: [{ skuCode: 'S3', alreadyListed: true }] }]
  assert.deepEqual(listingChoices(options, '').choices.map(x => x.skuCode), ['S2'])
  assert.deepEqual(listingChoices(options, '', original).choices.map(x => x.skuCode), ['S1', 'S2'])
  assert.equal(listingChoices(options, '球杆', original).match, null)
  assert.equal(listingChoices(options, 'S1', original).match.skuCode, 'S1')
  assert.equal(listingChoices(options, 'S1', { ...original, productCode: 'B' }).match, null)
  assert.equal(listingChoices(options, 'S3', original).match, null)
  assert.equal(listingChoices(options, 'S2', original).match.productCode, 'A')
})
