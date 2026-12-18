<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { dictLabel, type DictMap } from '../api/dicts'
import { listProducts, masterStatusLabels, productStock, type ProductItem } from '../api/products'
import type { SupplierDetail } from '../api/suppliers'
import type { Page } from '../api/system'
import Pager from '../components/Pager.vue'
import { can } from '../router'
import { useTask } from '../task'
import { detailFields, headers, offerNote, tabs } from './supplierForm'

const props = defineProps<{ detail: SupplierDetail; dicts: DictMap; quick?: boolean }>()
defineEmits<{ preview: [key: string] }>()
const tab = ref(props.quick ? tabs[2] : tabs[0])
const fields = computed(() => detailFields(tab.value, props.detail.supplier, props.dicts))
const products = ref<Page<ProductItem>>()
const stock = ref<Awaited<ReturnType<typeof productStock>>>(null)
const { run, busy } = useTask()
function load(page: number) {
  void run(async () => {
    const [items, inventory] = await Promise.all([listProducts({ supplierId: props.detail.supplier.id }, page, 100), productStock()])
    products.value = items
    stock.value = inventory
  })
}
watch(tab, t => { if (t === tabs[9] && !products.value && can('products')) load(1) })
const money = (price: number | null) => price == null ? '—' : Number(price).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const table = computed(() => {
  const d = props.detail
  switch (tab.value) {
    case '可供应商品信息': return {
      columns: headers.offers,
      rows: d.offers.map(o => [o.productName, o.productCode, o.supplyCycleDays, o.validTo, money(o.supplyPrice), o.remark, o.enabled ? '可供' : '暂停']),
    }
    case '联系人': return {
      columns: headers.contacts,
      rows: d.contacts.map(c => [c.contactName, dictLabel(props.dicts, 'supplier_contact_type', c.contactType), c.phone, c.email, c.isDefault ? '是' : '否']),
    }
    case '银行账户': return {
      columns: headers.bankAccounts,
      rows: d.bankAccounts.map(b => [b.accountName, b.bankName, b.accountNo, b.cnapsCode, b.isDefault ? '是' : '否']),
    }
    case '资质证照': return {
      columns: headers.certificates,
      rows: d.certificates.map(c => [c.certName, c.certNo, c.expiresOn, c.fileKey]),
    }
    case '平台关联商品': return {
      columns: ['商品名称', '商品编码', '所属品类', '销售价', '库存', '状态'],
      rows: (products.value?.items ?? []).map(p => [p.name, p.code, p.categoryName, money(p.minBasePrice),
        stock.value?.products.get(p.code), masterStatusLabels[p.masterStatus]]),
    }
  }
})
const count = computed(() => tab.value === tabs[9] ? products.value?.total : table.value?.rows.length)
</script>

<template>
  <nav v-if="!quick" class="tabs" aria-label="详情分组">
    <button v-for="t in tabs" :key="t" type="button" class="tab" :class="{ 'is-active': t === tab }"
      :aria-pressed="tab === t" @click="tab = t">{{ t }}</button>
  </nav>
  <dl v-if="fields.length" class="detail-grid">
    <div v-for="[label, value] in fields" :key="String(label)">
      <dt>{{ label }}</dt>
      <dd>
        <span v-if="value && ['供应商状态', '是否签署保密协议', '是否签署质量协议'].includes(label || '')"
          class="chip" :class="value === '合作中' || value === '已签署' ? 'chip-success' : value === '待审核' ? 'chip-warn' : 'chip-muted'">{{ value }}</span>
        <template v-else>{{ value || '—' }}</template>
      </dd>
    </div>
  </dl>
  <template v-if="table">
    <div v-if="tab === tabs[2] && !quick" class="inline-note"><span class="note-ico">i</span>{{ offerNote }}</div>
    <div class="panel-heading">
      <h2>{{ quick ? tab : tab === tabs[9] ? '该供应商在商品库中的商品' : tab + '（可多行添加）' }}</h2>
      <span v-if="tab === tabs[9] && !can('products')" class="muted">无商品查看权限</span>
      <span v-else-if="tab === tabs[9] && busy" class="muted">加载中…</span>
      <span v-else-if="count == null" class="muted">加载失败</span>
      <span v-else :class="Number(count) ? 'count-badge' : 'muted'">{{ Number(count) ? '共 ' + count + ' 条' : '暂无记录' }}</span>
    </div>
    <div v-if="table.rows.length" class="table-wrap">
      <table class="data-table">
        <thead><tr><th v-for="col in table.columns" :key="col">{{ col }}</th></tr></thead>
        <tbody>
          <tr v-for="(row, i) in table.rows" :key="i">
            <td v-for="(value, j) in row" :key="j">
              <template v-if="table.columns[j] === '附件上传'">
                <button v-if="String(value).startsWith('file:')" type="button" class="link-btn" @click="$emit('preview', String(value))">查看附件</button>
                <span v-else>—</span>
              </template>
              <span v-else-if="['供货状态','是否默认联系人','是否默认结算账户','状态'].includes(table.columns[j])"
                class="chip" :class="['是', '可供', '可售'].includes(String(value)) ? 'chip-success' : 'chip-muted'">{{ value }}</span>
              <template v-else>{{ value === 0 ? 0 : value || '—' }}</template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <Pager v-if="tab === tabs[9] && products && products.total > products.size" numbered :busy="busy"
      :page="products.page" :size="products.size" :total="products.total" @change="load" />
    <div v-if="quick" class="inline-note"><span class="note-ico">i</span>该清单随供应商档案一并保存，可在「编辑供应商」中维护并新增 / 删除明细行。</div>
  </template>
</template>

<style scoped>
.tabs { padding: 0; margin-bottom: 16px; }
.detail-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1px; background: var(--line);
  border: 1px solid var(--line); border-radius: 12px; overflow: hidden; margin: 0 0 18px; }
.detail-grid div { background: var(--surface); padding: 12px 14px; }
.detail-grid dt { font-size: 10.5px; color: var(--text-3); }
.detail-grid dd { font-size: 13px; font-weight: 700; margin: 5px 0 0; overflow-wrap: anywhere; }
.table-wrap, .inline-note { margin-bottom: 12px; }
.data-table { min-width: 600px; }
.data-table :is(th,td):last-child { position: sticky; right: 0; background: var(--surface); }
.data-table th:last-child { background: var(--surface-2); }
@media (max-width: 650px) { .detail-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
