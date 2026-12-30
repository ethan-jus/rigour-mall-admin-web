<script setup lang="ts">
import WaybillFields from '../components/WaybillFields.vue'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { clearRequired } from '../fieldValidation'
import EditorDialog from '../components/EditorDialog.vue'
import { ApiError, newRequestKey } from '../api/http'
import { stockTime } from '../api/inventory'
import { formatOrderAmount, safeFileUrl } from '../api/orderDisplay'
import type { OrderDetail } from '../api/orders'
import type { Sku } from '../api/supply'
import {
  actionLabels, actionableLines, lineProgress, options, saleDetail, saleStatuses, saleTypes, settlementStatuses,
  submitSale, uploadPhoto, type Action, type Detail, type Goods, type SaleTarget, type SaleType,
} from '../api/afterSale'
import AfterSaleGoods from './AfterSaleGoods.vue'
import AfterSaleHistory from './AfterSaleHistory.vue'
import AfterSaleImages from './AfterSaleImages.vue'

const props = defineProps<{
  target: SaleTarget
  orderItems?: OrderDetail['items']
  skus?: Sku[]
  permitted?: Action[]
}>()
const emit = defineEmits<{ close: []; saved: [afterSaleNo: string]; proceed: [action: Action] }>()
const { target } = props
const { action } = target
const checking = action === 'WAREHOUSE_CHECK'
const shipping = action === 'EXCHANGE_SHIP'
const returning = action === 'RETURN_SHIP'
const applying = action === 'APPLY'
const reviewing = action === 'REVIEW'
const receiving = action === 'EXCHANGE_RECEIPT'
const perLine = (op: Action) => ['WAREHOUSE_CHECK', 'EXCHANGE_SHIP', 'EXCHANGE_RECEIPT', 'RESERVE'].includes(op)
const detail = shallowRef<Detail>()
const candidates = shallowRef<Goods[]>([])
const customer = ref('')
const error = ref('')
const busy = ref(false)
const expired = ref(false)
const type = ref<SaleType>('RETURN_REFUND')
const form = ref<HTMLFormElement>()
const reason = ref('')
const remark = ref('')
const approve = ref(true)
const selectedId = ref('')
const quantity = ref<number | ''>(1)
const checked = ref(false)
const mode = ref('EXPRESS')
const carrier = ref('')
const trackingNo = ref('')
const phoneTail = ref<string>()
const photos = ref<{ id: string; url: string }[]>([])
const lines = computed(() => detail.value ? actionableLines(target, detail.value) : [])
const line = computed(() => lines.value.find(i => i.itemId === selectedId.value))
const goods = computed(() => candidates.value.find(i => i.receiptId === selectedId.value))
const maximum = computed(() => line.value ? line.value.approved - line.value.received : goods.value?.available ?? 0)
const canCheck = computed(() => line.value?.progress === 'WAITING' && line.value.received === 0 &&
  Number.isInteger(line.value.approved) && line.value.approved > 0)
const requiresPhoto = computed(() => shipping || (returning && mode.value === 'EXPRESS'))
const requiresNote = computed(() => receiving || !approve.value || mode.value === 'PICKUP')
const editable = computed(() => !expired.value && (applying ? !!goods.value :
  action !== 'DETAIL' && (!props.permitted || props.permitted.includes(action)) &&
  detail.value?.allowedActions?.includes(action) && (!perLine(action) || !!line.value?.goods)))
const nextActions = computed(() => {
  const current = detail.value
  if (action !== 'DETAIL' || !current || expired.value) return []
  return props.permitted?.filter(op => op !== 'DETAIL' && current.allowedActions?.includes(op) &&
    (!perLine(op) || actionableLines({ ...target, action: op }, current).some(i => i.goods))) ?? []
})
const settlement = computed(() => detail.value?.settlement)
const feedback = computed(() => detail.value?.history?.find(entry => entry.stage === 'APPLY'))
const lineLabels = computed(() => {
  const items = detail.value?.items ?? []
  const labels = new Map<string, string>()
  if (items.length > 1) items.forEach((item, index) => labels.set(item.itemId, '明细 ' + (index + 1)))
  return labels
})
const rows = computed(() => {
  if (perLine(action) && line.value) return [line.value]
  const items = detail.value?.items ?? []
  const focused = items.find(item => item.itemId === target.itemId)
  return focused ? [focused, ...items.filter(item => item !== focused)] : items
})
const noteLabel = computed(() => applying ? '问题描述' : !approve.value ? '驳回原因' :
  receiving ? '签收依据' : mode.value === 'PICKUP' ? '交接情况' : reviewing ? '审核意见' : '办理备注')
const photoLabel = applying ? '问题照片' : shipping ? '新商品照片' : returning ? '退回凭证' : '核收凭证'
const submitLabels = {
  APPLY: '提交售后申请', REVIEW: '审核通过', RETURN_SHIP: '确认代登记', WAREHOUSE_CHECK: '确认退货入库',
  RESERVE: '确认重新预占', EXCHANGE_SHIP: '确认补发出库', EXCHANGE_RECEIPT: '确认换货签收',
  CLOSE: '确认结案', SETTLE: '确认重新清算', DETAIL: '',
}
const guidance = computed(() => {
  switch (action) {
    case 'APPLY': return type.value === 'EXCHANGE'
      ? '审核通过后登记退回。换货按原仓、同规格、等量补发。'
      : '审核通过后登记退回。全单核收合格后，按原支付及账期记录清算。'
    case 'REVIEW': return approve.value ? '审核针对整张售后单。通过后优先由客户登记退回，销售可代办。' : '驳回后本次申请结束，请写明原因。'
    case 'RETURN_SHIP': return mode.value === 'PICKUP'
      ? '取货后请记录实际交接时间、地点和件数，无需运单号。登记后由仓库核收。'
      : '客户已自行登记时无需代填。代办请向客户索取寄件面单或截图，填写寄回单号，勿填原发货单号。'
    case 'WAREHOUSE_CHECK':
      if (!canCheck.value) return '核收数量或进度异常，请关闭并刷新核对。'
      return detail.value?.type === 'EXCHANGE'
        ? '足量合格后自动入库，并从其他可用批次预占同规格商品。库存不足时转为待补货。'
        : '足量合格后自动入库。各仓全部核收后，系统将尝试原路退款或冲减未收账期。'
    case 'RESERVE': return '请先通过备货或调拨补足库存，再按原规格和实收件数重新预占。'
    case 'EXCHANGE_SHIP': return '按原规格等量补发，确认后扣减预占库存。客户收货后由销售登记签收。'
    case 'EXCHANGE_RECEIPT': return '请先与客户核实换货已签收，再登记实际签收时间和依据。'
    case 'SETTLE': return '系统按原支付和账期记录重新清算。退款结果以渠道回执为准。'
    case 'CLOSE': return '请核对各仓办理记录和处理结果。确认后整张售后单结案，其他在办售后仍可能限制开票。'
    default: return ''
  }
})
let last: { body: string; key: string } | undefined
let disposed = false

function removePhoto(index: number) {
  const [photo] = photos.value.splice(index, 1)
  URL.revokeObjectURL(photo.url)
}

function clearPhotos() {
  for (const photo of photos.value) URL.revokeObjectURL(photo.url)
  photos.value = []
}

onBeforeUnmount(() => {
  disposed = true
  clearPhotos()
})

// 快捷原因、退回方式和审核切换由程序修改值或必填条件，不会触发原控件的 input 事件。
watch([reason, requiresNote, selectedId], () => {
  for (const field of form.value?.querySelectorAll('[aria-invalid="true"]') ?? []) {
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
      if (!field.required || field.readOnly || field.value.trim()) clearRequired(field)
    }
  }
}, { flush: 'post' })

watch(mode, () => {
  phoneTail.value = undefined
  carrier.value = ''
  trackingNo.value = ''
})
watch(selectedId, () => {
  clearPhotos()
  checked.value = false
  quantity.value = 1
  mode.value = 'EXPRESS'
  phoneTail.value = undefined
  remark.value = carrier.value = trackingNo.value = error.value = ''
}, { flush: 'sync' })

function failed(e: unknown) {
  if (e instanceof ApiError && e.code?.startsWith('OBJECT_STORAGE_')) {
    error.value = '图片服务暂不可用，请稍后重试或联系管理员'
  } else {
    error.value = e instanceof ApiError || e instanceof Error && !(e instanceof TypeError)
      ? e.message : '网络异常，请核对办理进度后重试'
  }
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

// 只在订单查看时重读原单；仓库操作和未上传的本地预览保持原流程。
let refreshing: Promise<Detail> | undefined
async function renewPhoto(old: string) {
  const saved = detail.value
  if (!saved || disposed || target !== props.target || action !== 'DETAIL' || target.warehouseId || !safeFileUrl(old)) return ''
  const source = new URL(old)
  const owner = saved.history.find(event => event.photos?.includes(old))
  if (!owner) return ''
  refreshing ??= saleDetail(target).finally(() => { refreshing = undefined })
  const fresh = await refreshing
  if (disposed || props.target !== target || saved !== detail.value || fresh.version !== saved.version) return ''
  for (const event of fresh.history) {
    if (event.stage !== owner.stage || event.itemId !== owner.itemId || event.time !== owner.time) continue
    for (const value of event.photos ?? []) {
      if (!safeFileUrl(value)) continue
      const next = new URL(value)
      if (next.origin === source.origin && next.pathname === source.pathname) return value
    }
  }
  return ''
}
const photoRefresh = action === 'DETAIL' && !target.warehouseId ? renewPhoto : undefined

async function upload(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (busy.value || !editable.value || !files.length) return
  if (files.length + photos.value.length > 10) {
    error.value = '最多上传 10 张图片'
    return
  }
  if (files.some(file => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
    !file.size || file.size > 8 * 1024 * 1024)) {
    error.value = '请选择有效的 JPG、PNG 或 WebP 图片，每张不超过 8 MB'
    return
  }
  busy.value = true
  error.value = ''
  try {
    for (const file of files) {
      const id = await uploadPhoto(target, file, line.value?.itemId)
      if (disposed) return
      photos.value.push({ id, url: URL.createObjectURL(file) })
    }
  } catch (e) {
    failed(e)
  } finally {
    busy.value = false
  }
}

function payload() {
  const fileIds = photos.value.map(p => p.id)
  const note = remark.value.trim()
  if (requiresPhoto.value && !fileIds.length) throw new Error('请上传' + photoLabel)
  if (applying && (quantity.value === '' || !Number.isInteger(quantity.value) ||
    quantity.value < 1 || quantity.value > maximum.value)) {
    throw new Error('请填写 1 至 ' + maximum.value + ' 之间的整数件数')
  }
  if (requiresNote.value && !note) throw new Error('请填写' + noteLabel.value)
  if (applying) {
    if (!reason.value.trim()) throw new Error('请填写售后原因')
    return { type: type.value, reason: reason.value.trim(), description: note, fileIds,
      items: [{ receiptId: selectedId.value, quantity: quantity.value }] }
  }
  const version = detail.value!.version
  const common = { version, remark: note }
  const itemId = selectedId.value
  if (reviewing) return { ...common, approve: approve.value }
  if (action === 'SETTLE') return { version }
  if (action === 'CLOSE') return common
  if (action === 'RESERVE') return { version, itemId }
  if (receiving) return { ...common, itemId }
  if (checking) {
    if (!canCheck.value || !checked.value) throw new Error('请先核对退回商品是否足量合格')
    return { ...common, itemId, quality: 'QUALIFIED', quantity: maximum.value, fileIds }
  }
  if (mode.value === 'EXPRESS' && (!trackingNo.value.trim() || returning && !carrier.value.trim())) {
    throw new Error(returning ? '请填写承运方和退回运单号' : '请填写补发运单号')
  }
  return { ...common, itemId: shipping ? itemId : undefined, mode: mode.value, fileIds,
    ...(mode.value === 'EXPRESS' ? {
      carrier: carrier.value.trim(), trackingNo: trackingNo.value.trim(), phoneTail: phoneTail.value,
    } : {}) }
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
  <EditorDialog class="sale-dialog" size="lg" :title="actionLabels[action]"
    :eyebrow="applying ? '销售代申请' : '售后单 ' + target.afterSaleNo"
    :description="'订单 ' + target.orderNo + ((customer || detail?.customer) ? '　客户编号 ' + (customer || detail?.customer) : '')"
    @close="!busy && emit('close')">
    <p v-if="!detail && !goods" class="empty-state">{{ busy ? '正在核对单据信息…' : '无法继续办理，请关闭后刷新。' }}</p>
    <div v-else class="sale-layout">
      <section class="stack">
        <div v-if="detail" class="status">
          <strong>{{ saleTypes[detail.type] }}申请</strong>
          <span class="chip" :class="detail.status === 'COMPLETED' ? 'chip-success' : 'chip-brand'">
            {{ detail.status === 'INSPECTING' ? '整单在办' : saleStatuses[detail.status] || '进度待核实' }}
          </span>
          <span>{{ detail.source === 'ADMIN' ? '销售代办' : '买家申请' }} · {{ stockTime(detail.createdAt) }}</span>
        </div>
        <h3 v-else>实签商品</h3>
        <label v-if="applying && candidates.length > 1" class="field">
          <span>选择签收批次</span>
          <select v-model="selectedId" :disabled="busy || expired">
            <option v-for="g in candidates" :key="g.receiptId" :value="g.receiptId">
              {{ g.itemKind === 'GIFT' ? '赠品' : '实购' }} · {{ g.productName }} {{ g.spec }} · {{ g.warehouseName }} · {{ g.shipmentNo }} · 回执 {{ g.acceptanceNo }}
            </option>
          </select>
        </label>
        <label v-if="perLine(action) && lines.length > 1" class="field">
          <span>本次办理明细</span>
          <select v-model="selectedId" :disabled="busy || expired">
            <option v-for="i in lines" :key="i.itemId" :value="i.itemId">
              {{ lineLabels.get(i.itemId) }} · {{ i.goods?.itemKind === 'GIFT' ? '赠品' : '实购' }} · {{ i.goods?.productName }} {{ i.goods?.spec }} · {{ i.goods?.warehouseName }} · {{ i.goods?.acceptanceNo }}
            </option>
          </select>
        </label>
        <AfterSaleGoods v-if="goods" :goods="goods" :order-items="props.orderItems" :skus="props.skus" />
        <AfterSaleGoods v-for="row in rows" :key="row.itemId" :row="row" :goods="row.goods" :status="detail?.status"
          :progress="detail && lineProgress(row, detail)"
          :label="lineLabels.get(row.itemId)" :class="{ focused: row.itemId === target.itemId && rows.length > 1 }"
          :order-items="props.orderItems" :skus="props.skus" />
        <div v-if="applying" class="route">
          <h3>办理流程</h3>
          <ol>
            <li>销售审核</li><li>登记退回</li><li>仓库核收</li>
            <li>{{ type === 'EXCHANGE' ? '补发签收' : '退货清算' }}</li><li>销售结案</li>
          </ol>
        </div>
        <div v-if="detail" class="feedback">
          <h3>客户反馈</h3>
          <p>{{ detail.reason }}</p>
          <p v-if="detail.description" class="note">{{ detail.description }}</p>
          <template v-if="feedback?.photos?.length">
            <p class="muted">问题照片</p>
            <AfterSaleImages title="问题照片" :urls="feedback.photos" :renew="photoRefresh" />
          </template>
        </div>
        <div v-if="settlement" class="finance">
          <h3>退货清算</h3>
          <p>
            <strong>{{ settlementStatuses[settlement.status] || '待核实' }}</strong>
            <b v-if="settlement.amount != null">{{ formatOrderAmount(settlement.amount) }}</b>
          </p>
          <p v-if="settlement.refundNo">退款单号　{{ settlement.refundNo }}</p>
          <p v-if="settlement.message" class="muted">{{ settlement.message }}</p>
          <p v-if="settlement.status === 'NOT_POSTED'">含赠品、涉及票据或线下收款等情况，请先联系财务核实。</p>
        </div>
      </section>
      <section class="stack operation">
        <form v-if="editable" ref="form" id="sale-action" @submit.prevent="submit">
          <fieldset :disabled="busy">
            <h3 class="wide">{{ applying ? '申请信息' : reviewing ? '整单审核' : checking ? '退回商品核收' : actionLabels[action] }}</h3>
            <template v-if="applying">
              <div class="field">
                <span>售后类型 <i>*</i></span>
                <div class="choices">
                  <button v-for="(text, key) in saleTypes" :key="key" type="button" :aria-pressed="type === key" @click="type = key">{{ text }}</button>
                </div>
              </div>
              <label class="field">
                <span>申请数量 <i>*</i> <small>最多 {{ maximum }} 件</small></span>
                <input v-model.number="quantity" type="number" min="1" :max="maximum" required />
              </label>
              <label class="field wide">
                <span>售后原因 <i>*</i> <small>{{ reason.length }} / 32</small></span>
                <input v-model="reason" placeholder="选择常用原因，或直接输入" required maxlength="32" />
              </label>
              <div class="wide reasons">
                <button v-for="choice in ['商品破损', '规格不符', '质量问题', '发错商品']" :key="choice"
                  type="button" :aria-pressed="choice === reason" @click="reason = choice">{{ choice }}</button>
              </div>
            </template>
            <template v-if="checking && canCheck">
              <strong class="wide">本次应收 {{ maximum }} 件</strong>
              <p class="wide muted">如有短少、破损或拒收，请暂缓核收并线下联系销售。未收齐或数量有变时，请勿确认入库。</p>
              <label class="wide">
                <input v-model="checked" type="checkbox" required />
                已清点 {{ maximum }} 件，数量一致且全部合格
              </label>
            </template>
            <template v-if="returning || shipping">
              <div v-if="returning" class="wide">
                <span>实际交接方式</span>
                <div class="choices handover" role="group" aria-label="退回方式">
                  <button type="button" :aria-pressed="mode === 'EXPRESS'" @click="mode = 'EXPRESS'">客户寄回</button>
                  <button type="button" :aria-pressed="mode === 'PICKUP'" @click="mode = 'PICKUP'">取货交接</button>
                </div>
                <p class="guidance">{{ guidance }}</p>
              </div>
              <label v-else class="field wide">
                <span>补发方式 <i>*</i> <small>补发 {{ line?.received }} 件</small></span>
                <select v-model="mode">
                  <option value="EXPRESS">快递</option>
                  <option value="SELF">自送</option>
                </select>
              </label>
              <WaybillFields v-if="mode === 'EXPRESS'" :key="selectedId" v-model:carrier="carrier"
                v-model:tracking-no="trackingNo" v-model:phone-tail="phoneTail" :number-label="returning ? '客户寄回运单号' : undefined"
                :optional="shipping" :disabled="busy" />
            </template>
            <p v-if="!applying && !returning" class="wide guidance" :class="{ caution: !approve || (checking && !canCheck) }">{{ guidance }}</p>
            <label v-if="action !== 'RESERVE' && action !== 'SETTLE'" class="field wide">
              <span>{{ noteLabel }} <i v-if="requiresNote">*</i><small>{{ remark.length }} / 500</small></span>
              <textarea v-model="remark" rows="3" maxlength="500" :required="requiresNote"
                :placeholder="receiving ? '记录实际签收时间及客户确认方式' :
                  applying ? '补充客户遇到的问题、商品状况等' : '请填写' + noteLabel + (requiresNote ? '' : '（选填）')" />
            </label>
            <div v-if="applying || checking || returning || shipping" class="field wide">
              <span>{{ photoLabel }} <i v-if="requiresPhoto">*</i><small>{{ photos.length }} / 10</small></span>
              <AfterSaleImages :title="photoLabel" :urls="photos.map(p => p.url)" removable @remove="removePhoto">
                <label v-if="photos.length < 10" class="upload">
                  <input type="file" accept="image/png,image/jpeg,image/webp" multiple :aria-label="'上传' + photoLabel" @change="upload" />
                  <b aria-hidden="true">+</b>上传图片
                </label>
              </AfterSaleImages>
              <small>{{ requiresPhoto ? '至少 1 张' : '选填' }}，支持 JPG、PNG、WebP，每张不超过 8 MB</small>
            </div>
            <p v-if="applying" class="wide guidance">{{ guidance }}</p>
          </fieldset>
        </form>
        <template v-if="detail">
          <p v-if="target.warehouseId && action === 'DETAIL'" class="guidance">仅展示本仓可见记录。跨仓售后请从订单查看整单。</p>
          <AfterSaleHistory :order-items="target.action === 'DETAIL' && !target.warehouseId ? props.orderItems : undefined"
            :warehouse-id="target.warehouseId" :detail="detail" :renew="photoRefresh" :line-labels="lineLabels" />
        </template>
      </section>
    </div>
    <template #footer>
      <span v-if="error" role="alert">{{ error }}</span>
      <span v-if="busy" role="status">正在处理…</span>
      <button class="btn" :disabled="busy" @click="emit('close')">{{ editable ? '取消' : '关闭' }}</button>
      <button v-for="op in nextActions" :key="op" class="btn btn-primary" :disabled="busy" @click="emit('proceed', op)">
        {{ actionLabels[op] }}
      </button>
      <button v-if="editable && reviewing" class="btn" :class="{ 'btn-danger': approve }" :disabled="busy"
        @click="approve = !approve; error = ''">{{ approve ? '驳回申请' : '返回审核' }}</button>
      <button v-if="editable" class="btn" :class="approve ? 'btn-primary' : 'btn-danger'" form="sale-action"
        :disabled="busy || (checking && (!checked || !canCheck))">
        {{ !approve ? '确认驳回' : checking && detail?.type === 'EXCHANGE' ? '确认换货收货' : submitLabels[action] }}
      </button>
    </template>
  </EditorDialog>
</template>

<style scoped>
.sale-dialog :deep(.reference-dialog-heading) { overflow-wrap: anywhere; }
.sale-layout { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 22px; align-items: start;
  font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
.stack { display: grid; min-width: 0; grid-template-columns: minmax(0, 1fr); gap: 14px; }
.operation { padding-left: 22px; border-left: 1px solid var(--line); }
.operation > form + section { padding-top: 16px; border-top: 1px solid var(--line); }
.status, .choices, .reasons, .route ol, .finance p { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
.status strong, h3 { margin: 0; font-size: 14px; }
.status span:last-child { margin-left: auto; color: var(--text-3); font-size: 11px; }
.focused { border-color: var(--brand); }
p { margin: 0; }
.route { padding: 13px 14px; background: var(--surface-2); border-radius: 11px; }
.route ol { padding: 0; margin: 9px 0 0; list-style: none; color: var(--text-2); }
.route li + li::before { content: '›'; font-weight: 700; margin-right: 7px; color: var(--brand); }
.feedback, .finance { display: grid; gap: 6px; }
.note { color: var(--text-2); white-space: pre-wrap; }
.finance { padding: 12px 14px; border: 1px solid var(--line); border-radius: 10px; }
.finance b { margin-left: auto; font-size: 16px; color: var(--brand-ink); }
fieldset { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 13px; border: none; margin: 0; padding: 0; }
form, fieldset, .field, select, input, textarea { min-width: 0; max-width: 100%; }
.wide { grid-column: 1 / -1; }
.field > span { font-size: 12px; }
.field i { color: var(--danger); font-style: normal; }
.field small { font-size: 11px; font-weight: 400; }
.field span small { float: right; }
.choices { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.handover { margin: 7px 0 10px; }
.choices button, .reasons button { border: 1px solid var(--line); color: var(--text-2); background: var(--surface); }
.choices button { height: 34px; border-radius: 9px; font-weight: 600; }
.reasons { margin-top: -6px; }
.reasons button { padding: 3px 9px; font-size: 11px; border-radius: 15px; }
button[aria-pressed=true], button[aria-pressed]:hover, .upload:hover { background: var(--brand-soft); border-color: var(--brand); color: var(--brand-ink); }
.upload { position: relative; width: 62px; height: 62px; overflow: hidden; border: 1px dashed var(--line-strong);
  display: grid; place-content: center; text-align: center; border-radius: 9px; font-size: 11px; color: var(--brand-ink); }
.upload b { font-size: 20px; line-height: 1.15; font-weight: 400; }
.upload input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.upload:focus-within { outline: 2px solid var(--brand); }
.guidance { padding: 10px 12px; line-height: 1.7; border-radius: 9px; background: var(--brand-soft); color: var(--brand-ink); }
.caution { background: var(--danger-soft); color: var(--danger); }
[role=alert], [role=status] { margin-right: auto; overflow-wrap: anywhere; font-size: 12px; }
[role=alert] { color: var(--danger); }
@media (max-width: 740px) {
  .sale-layout { grid-template-columns: minmax(0, 1fr); gap: 16px; }
  .operation { border-left: 0; border-top: 1px solid var(--line); padding: 15px 0 0; }
  .route { display: none; }
}
@media (max-width: 440px) {
  fieldset { grid-template-columns: minmax(0, 1fr); }
  .btn { padding: 0 9px; }
}
</style>
