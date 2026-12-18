<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import EditorDialog from '../components/EditorDialog.vue'
import { ApiError, newRequestKey } from '../api/http'
import { stockTime } from '../api/inventory'
import {
  actionLabels, actionableLines, options, saleDetail, saleStage, saleStatuses, saleTypes, submitSale, uploadPhoto,
  type Detail, type Goods, type SaleTarget, type SaleType,
} from '../api/afterSale'

const props = defineProps<{ target: SaleTarget }>()
const emit = defineEmits<{ close: []; saved: [afterSaleNo: string] }>()
const { target } = props
const { action } = target
const checking = action === 'WAREHOUSE_CHECK'
const shipping = action === 'EXCHANGE_SHIP'
const returning = action === 'RETURN_SHIP'
const applying = action === 'APPLY'
const detail = shallowRef<Detail>()
const candidates = shallowRef<Goods[]>([])
const customer = ref('')
const error = ref('')
const busy = ref(false)
const expired = ref(false)
const type = ref<SaleType>('RETURN_REFUND')
const reason = ref('')
const remark = ref('')
const approve = ref(true)
const selectedId = ref('')
const quantity = ref(1)
const quality = ref('QUALIFIED')
const qualities: Record<string, string> = { QUALIFIED: '合格', DAMAGED: '破损', REJECTED: '拒收' }
const delivery: Record<string, string> = { EXPRESS: '快递', PICKUP: '取货', SELF: '自送' }
const mode = ref('EXPRESS')
const carrier = ref('')
const trackingNo = ref('')
const photos = ref<{ id: string; name: string }[]>([])
const lines = computed(() => detail.value ? actionableLines(target, detail.value) : [])
const line = computed(() => lines.value.find(i => i.itemId === selectedId.value))
const goods = computed(() => candidates.value.find(i => i.receiptId === selectedId.value))
const maximum = computed(() => line.value ? line.value.approved - line.value.received : goods.value?.available ?? 0)
const difference = computed(() => checking && (quality.value !== 'QUALIFIED' || quantity.value < maximum.value))
const requiresPhoto = computed(() => shipping || (returning && mode.value === 'EXPRESS'))
const editable = computed(() => !expired.value && (applying ? !!goods.value :
  action !== 'DETAIL' && detail.value?.allowedActions?.includes(action) && (!(checking || shipping) || !!line.value)))
let last: { body: string; key: string } | undefined

watch(selectedId, () => {
  photos.value = []
  quality.value = 'QUALIFIED'
  quantity.value = checking ? maximum.value : 1
  remark.value = carrier.value = trackingNo.value = ''
}, { flush: 'sync' })

function failed(e: unknown) {
  error.value = e instanceof ApiError || e instanceof Error && !(e instanceof TypeError)
    ? e.message : '网络异常，请核对办理进度后重试'
  if (e instanceof ApiError && [403, 404, 409].includes(e.status)) expired.value = true
}

async function load() {
  busy.value = true
  error.value = ''
  try {
    if (applying) {
      const result = await options(target)
      customer.value = result.customer
      candidates.value = result.goods
      selectedId.value = result.goods[0].receiptId
    } else {
      detail.value = await saleDetail(target)
      selectedId.value = lines.value[0]?.itemId ?? ''
      if (action !== 'DETAIL' && !editable.value) error.value = '权限或进度已变化，请关闭后刷新列表'
    }
  } catch (e) {
    failed(e)
  } finally {
    busy.value = false
  }
}
onMounted(load)

async function upload(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (busy.value || !editable.value) return
  if (files.length + photos.value.length > 10) {
    error.value = '最多上传 10 张图片'
    return
  }
  busy.value = true
  error.value = ''
  try {
    for (const file of files) {
      const id = await uploadPhoto(target, file, line.value?.itemId)
      photos.value.push({ id, name: file.name })
    }
  } catch (e) {
    failed(e)
  } finally {
    busy.value = false
  }
}

function payload() {
  const fileIds = photos.value.map(p => p.id)
  if (requiresPhoto.value && !fileIds.length) throw new Error('请上传凭证图片')
  if (applying) {
    return { type: type.value, reason: reason.value, description: remark.value, fileIds,
      items: [{ receiptId: selectedId.value, quantity: quantity.value }] }
  }
  const common = { version: detail.value!.version, remark: remark.value }
  if (action === 'REVIEW') return { ...common, approve: approve.value }
  if (checking) return { ...common, itemId: selectedId.value, quality: quality.value, quantity: quantity.value, fileIds }
  return { ...common, itemId: line.value?.itemId, mode: mode.value, fileIds,
    ...(mode.value === 'EXPRESS' ? { carrier: carrier.value, trackingNo: trackingNo.value } : {}) }
}

async function submit() {
  if (!editable.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const body = JSON.stringify(payload())
    if (!last || body !== last.body) last = { body, key: newRequestKey() }
    const result = await submitSale(target, body, last.key)
    expired.value = true
    emit('saved', result.afterSaleNo)
  } catch (e) {
    failed(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <EditorDialog size="lg" :title="actionLabels[action]" :description="'订单 ' + target.orderNo"
    :eyebrow="target.afterSaleNo" @close="!busy && emit('close')">
    <section v-if="detail" class="sheet">
      <div class="summary">
        <strong>{{ saleTypes[detail.type] }} · {{ saleStatuses[detail.status] || detail.status }}</strong>
        <span>{{ detail.source === 'ADMIN' ? '销售代办' : '买家申请' }} · {{ stockTime(detail.createdAt) }}</span>
      </div>
      <p v-if="detail.customer && detail.allowedActions?.includes('REVIEW')">客户编号 {{ detail.customer }}</p>
      <p>{{ detail.reason }} {{ detail.description }}</p>
      <p v-if="detail.status === 'INSPECTING'">本仓办完后，售后单仍在办。退款或换货签收需另行核实。</p>
      <div v-for="row in detail.items" :key="row.itemId" class="goods" :class="{ chosen: row.itemId === selectedId }">
        <strong>{{ row.goods?.productName || row.skuCode }} {{ row.goods?.spec }}</strong>
        <span class="cell-sub">明细 {{ row.itemId }}</span>
        <span class="chip chip-info">{{ saleStatuses[saleStage({ ...row, status: detail.status })] }}</span>
        <template v-if="row.goods">
          <p>{{ row.goods.warehouseName }} · {{ row.goods.itemKind === 'GIFT' ? '赠品' : '实购' }} · {{ row.skuCode }}
            · 配送 {{ row.goods.shipmentNo }}</p>
          <p>实签 {{ row.goods.signedQty }} 件 · 剩余可申请 {{ row.goods.available }} 件 · 回执 {{ row.goods.acceptanceNo }} · {{ stockTime(row.goods.acceptedAt) }}</p>
        </template>
        <p v-else>原签收关联待核实，仅供查看</p>
        <p>申请 {{ row.applied }} 件　核准 {{ row.approved }} 件　累计实收 {{ row.received }} 件
          <strong v-if="row.progress === 'DIFFERENCE'">　差额 {{ row.approved - row.received }} 件，待核实</strong>
        </p>
      </div>
      <ol v-if="detail.history.length" class="history">
        <li v-for="(entry, index) in detail.history" :key="index">
          <strong>{{ actionLabels[entry.stage] || entry.stage }}</strong>
          <span v-if="entry.itemId"> · 明细 {{ entry.itemId }}</span>
          <span v-if="entry.quantity != null"> · {{ entry.quantity }} 件</span>
          <span v-if="entry.quality"> · {{ qualities[entry.quality] }}</span>
          <span v-if="entry.mode"> · {{ delivery[entry.mode] }} {{ entry.carrier }} {{ entry.trackingNo }}</span>
          <span class="cell-sub">{{ entry.operator }} · {{ stockTime(entry.time) }}</span>
          <p v-if="entry.remark && entry.stage !== 'APPLY'">{{ entry.remark }}</p>
          <a v-for="(url, i) in entry.photos" :key="i" :href="url" target="_blank" rel="noreferrer">
            <img :src="url" referrerpolicy="no-referrer" :alt="'凭证 ' + (i + 1)" />
          </a>
        </li>
      </ol>
    </section>
    <form v-if="editable" id="sale-action" @submit.prevent="submit">
      <fieldset :disabled="busy">
        <template v-if="applying">
          <label class="field wide">客户编号 {{ customer }} · 实签商品
            <select v-model="selectedId" required>
              <option v-for="g in candidates" :key="g.receiptId" :value="g.receiptId">
                {{ g.warehouseName }} · {{ g.productName }} {{ g.spec }} · {{ g.itemKind === 'GIFT' ? '赠品' : '实购' }} · {{ g.shipmentNo }}
              </option>
            </select>
          </label>
          <p class="wide">签收回执 {{ goods?.acceptanceNo }} · 实签 {{ goods?.signedQty }} 件 · 可申请 {{ maximum }} 件</p>
          <label class="field">申请类型
            <select v-model="type"><option v-for="(label, k) in saleTypes" :key="k" :value="k">{{ label }}</option></select>
          </label>
          <label class="field">申请件数<input v-model.number="quantity" type="number" min="1" :max="maximum" required /></label>
          <label class="field wide">原因<input v-model.trim="reason" required maxlength="32" /></label>
        </template>
        <label v-if="action === 'REVIEW'" class="field wide">整单审核结果
          <select v-model="approve"><option :value="true">通过</option><option :value="false">驳回</option></select>
        </label>
        <label v-if="checking || shipping" class="field wide">本次办理明细
          <select v-model="selectedId" required>
            <option v-for="i in lines" :key="i.itemId" :value="i.itemId">
              {{ i.goods?.warehouseName }} · {{ i.goods?.productName }} {{ i.goods?.spec }} · {{ i.goods?.shipmentNo }} · 明细 {{ i.itemId }}
            </option>
          </select>
        </label>
        <template v-if="checking">
          <label class="field">质量结果
            <select v-model="quality" @change="quantity = quality === 'REJECTED' ? 0 : maximum">
              <option v-for="(label, value) in qualities" :key="value" :value="value">{{ label }}</option>
            </select>
          </label>
          <label class="field">本次实收（剩余 {{ maximum }} 件）
            <input v-model.number="quantity" type="number" :readonly="quality === 'REJECTED'" min="1" :max="maximum" required />
          </label>
          <p class="wide">{{ difference ? '本次将记录差异，暂不能复核或继续办理。' : '仅登记实收，不自动回库、退款或结案。' }}</p>
        </template>
        <template v-if="returning || shipping">
          <label class="field wide">{{ shipping ? '补发方式 · ' + line?.received + ' 件' : '退回方式' }}
            <select v-model="mode">
              <option value="EXPRESS">快递</option>
              <option v-if="returning" value="PICKUP">取货</option><option v-else value="SELF">自送</option>
            </select>
          </label>
          <template v-if="mode === 'EXPRESS'">
            <label class="field">承运方<input v-model.trim="carrier" maxlength="80" :required="returning" /></label>
            <label class="field">{{ shipping ? '补发' : '退回' }}运单号<input v-model.trim="trackingNo" maxlength="64" required /></label>
          </template>
        </template>
        <label class="field wide">{{ applying ? '问题描述' : difference ? '差异说明' : !approve ? '驳回原因' : mode === 'PICKUP' ? '交接情况' : '备注' }}
          <textarea v-model.trim="remark" rows="2" maxlength="500" :required="!approve || difference || mode === 'PICKUP'" />
        </label>
        <label v-if="action !== 'REVIEW'" class="field wide">{{ shipping ? '新商品照片' : '凭证照片' }}（{{ requiresPhoto ? '必传，' : '' }}最多 10 张，每张 8 MB）
          <input type="file" accept="image/png,image/jpeg,image/webp" multiple @change="upload" />
        </label>
        <button v-for="(photo, index) in photos" :key="photo.id" class="btn btn-sm" type="button"
          @click="photos.splice(index, 1)">{{ photo.name }} · 移除</button>
      </fieldset>
    </form>
    <template #footer>
      <span v-if="error" role="alert">{{ error }}</span>
      <span v-if="busy" role="status">正在处理…</span>
      <button class="btn" :disabled="busy" @click="emit('close')">关闭</button>
      <button v-if="editable" class="btn btn-primary" form="sale-action" :disabled="busy">提交{{ actionLabels[action] }}</button>
    </template>
  </EditorDialog>
</template>

<style scoped>
.sheet, fieldset { display: grid; gap: 12px; overflow-wrap: anywhere; }
.summary, .goods > strong { margin-right: 10px; }
.summary { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px; }
p { margin: 0; line-height: 1.7; }
.goods { padding: 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface-2); }
.chosen { border-color: var(--brand); }
.history { margin: 0; padding-left: 20px; }
.history li { margin-bottom: 8px; }
img { width: 68px; height: 68px; object-fit: cover; margin: 6px 6px 0 0; border-radius: 6px; }
fieldset { grid-template-columns: repeat(2, minmax(0, 1fr)); margin: 0; padding: 12px 0 0; border: none; min-width: 0; }
.field, select, input { min-width: 0; max-width: 100%; }
.wide { grid-column: 1 / -1; }
[role=alert] { color: var(--danger); margin-right: auto; }
@media (max-width: 560px) {
  fieldset { grid-template-columns: minmax(0, 1fr); }
}
</style>
