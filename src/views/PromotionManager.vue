<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useId } from 'vue'
import { newRequestKey } from '../api/http'
import { promotionUnitLabel, type ListingLabels } from '../api/listingDisplay'
import {
  changePromotionStatus,
  createPromotionRule,
  deletePromotionRule,
  getPromotionPage,
  getPromotionRule,
  updateDefaultPromotion,
  updatePromotionRule,
  type DefaultPromotionDraft,
  type PromotionAction,
  type PromotionDraft,
  type PromotionItem,
  type PromotionPage,
  type PromotionRule,
} from '../api/promotions'
import EditorDialog from '../components/EditorDialog.vue'
import Pager from '../components/Pager.vue'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'
import PromotionEditor from './PromotionEditor.vue'

type View = { kind: 'list' | 'create' } | { kind: 'edit' | 'delete'; rule: PromotionRule }

const props = defineProps<{ labels: ListingLabels }>()
const emit = defineEmits<{ back: [] }>()
const pageSize = 10
const ruleFormId = `promotion-rule-${useId()}`
const defaultFormId = `promotion-default-${useId()}`
const data = ref<PromotionPage | null>(null)
const view = ref<View>({ kind: 'list' })
// 每次打开单独跟踪读取，关闭后允许立即重开，旧请求不再回填或报错。
const detailTask = shallowRef<ReturnType<typeof useTask>>()
onBeforeUnmount(() => { detailTask.value = undefined })
const detail = ref<PromotionRule | null>(null)
const defaultFormOpen = ref(false)
const defaultEditor = ref<InstanceType<typeof PromotionEditor>>()
const ruleEditor = ref<InstanceType<typeof PromotionEditor>>()
let attempt: { payload: string; key: string } | undefined

const { busy: loading, error: listError, run: runList } = useTask()
const { busy, run } = useTask()
const canManage = computed(() => can('onSale') && can('onSale.promotions'))
const pending = computed(() => loading.value || busy.value || !!listError.value)
const decimal = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 })

const defaultPromotion = computed(() => data.value?.defaultPromotion ?? null)
const defaultVisible = computed(() => defaultFormOpen.value || defaultPromotion.value?.enabled === true)
const canToggleDefault = computed(() => {
  if (!canManage.value || !data.value || !can('onSale.edit')) return false
  const rule = defaultPromotion.value
  return !rule || canOperate(rule, rule.enabled ? 'DISABLE_DEFAULT' : 'ENABLE_DEFAULT', 'onSale.edit')
})
const canSaveDefault = computed(() => {
  if (!canManage.value || !data.value || !can('onSale.edit')) return false
  const rule = defaultPromotion.value
  return !rule || canOperate(rule, rule.enabled ? 'EDIT' : 'ENABLE_DEFAULT', 'onSale.edit')
})
const defaultActive = computed(() => defaultPromotion.value?.status === 'ACTIVE')
const defaultChanged = computed(() => !!defaultEditor.value?.defaultChanged)
function availabilityIssue(rule: PromotionRule) {
  if (!rule.gift || rule.gift.available === false) return '赠品不可用，请检查规格、品类和箱规'
  if (rule.ruleType === 'PRODUCT_GIFT' && (!rule.condition || rule.condition.available === false)) {
    return '条件商品不可用，请检查规格、品类和箱规'
  }
  return ''
}
function conditionHint(rule: PromotionRule) {
  return rule.ruleType === 'PRODUCT_GIFT' && rule.condition?.available !== false
    && rule.condition?.conditionListed === false ? '条件商品未在售，暂时无法达标' : ''
}
const defaultHint = computed(() => {
  if (defaultPromotion.value?.enabled && availabilityIssue(defaultPromotion.value)) return availabilityIssue(defaultPromotion.value)
  if (defaultChanged.value) return defaultActive.value
    ? '修改尚未保存，当前仍按原配置执行。保存后需重新生效。'
    : '修改尚未保存，请先保存配置，再点击「生效」。'
  if (!defaultPromotion.value?.enabled) return '保存配置后，再点击「生效」。'
  if (!defaultActive.value) return defaultActionAllowed.value ? '已保存，点击「生效」后才会应用。' : '已保存，待有权限的人员生效。'
  return ''
})
const defaultActionAllowed = computed(() => {
  const rule = defaultPromotion.value
  return !!rule?.enabled && canOperate(rule, defaultActive.value ? 'DEACTIVATE' : 'ACTIVATE', 'onSale.status')
})
const defaultStatus = computed(() => {
  const { promotionStatus, promotionEnabled } = props.labels
  if (defaultActive.value) return { text: promotionStatus.ACTIVE ?? '—', tone: 'on' }
  if (defaultVisible.value) {
    const code = defaultPromotion.value?.enabled ? defaultPromotion.value.status : 'DRAFT'
    return { text: [promotionEnabled.ENABLED, promotionStatus[code]].filter(Boolean).join(' · ') || '—', tone: 'pending' }
  }
  return { text: promotionEnabled.DISABLED ?? '—', tone: 'off' }
})
const title = computed(() => {
  switch (view.value.kind) {
    case 'list': return '促销规则设置 · 在售商品'
    case 'create': return '新增促销规则'
    case 'edit': return `编辑促销规则 · ${view.value.rule.ruleNo}`
    case 'delete': return '删除促销规则'
  }
})
const description = computed(() => {
  if (view.value.kind === 'list') return '配置满足商品数量或订单金额条件后的买赠规则。每条规则需手动「生效」，支持与默认促销设置并存。'
  if (view.value.kind === 'create' || view.value.kind === 'edit') return '设置满足商品数量 / 订单金额条件后可获得的赠品。'
  return undefined
})
const eyebrow = computed(() => {
  switch (view.value.kind) {
    case 'list': return 'PROMOTION RULES · ON-SALE GOODS'
    case 'create': return 'PROMOTION RULE · CREATE'
    case 'edit': return 'PROMOTION RULE · EDIT'
    default: return undefined
  }
})
function loadPage(page = data.value?.page ?? 1) {
  if (!canManage.value) return
  return runList(async () => {
    const filters = { keyword: '', status: '' } as const
    const result = await getPromotionPage(page, pageSize, filters)
    const lastPage = Math.max(1, Math.ceil(result.total / result.size))
    data.value = page > lastPage ? await getPromotionPage(lastPage, pageSize, filters) : result
  })
}

function open(next: View) {
  if (pending.value || !canManage.value) return
  if (next.kind === 'create' && !can('onSale.create')) return
  if (next.kind === 'edit' && !canOperate(next.rule, 'EDIT', 'onSale.edit')) return
  if (next.kind === 'delete' && !canOperate(next.rule, 'DELETE', 'onSale.delete')) return
  detailTask.value = undefined
  detail.value = null
  attempt = undefined
  view.value = next
  if (next.kind === 'edit') loadDetail()
}

function close() {
  if (busy.value) return
  if (view.value.kind === 'list') emit('back')
  else open({ kind: 'list' })
}

function loadDetail() {
  const current = view.value
  if (current.kind !== 'edit' || !canOperate(current.rule, 'EDIT', 'onSale.edit')) return
  const task = detailTask.value ??= useTask()
  void task.run(async () => {
    try {
      const result = await getPromotionRule(current.rule.ruleNo)
      if (detailTask.value === task) detail.value = result
    } catch (cause) {
      if (detailTask.value === task) throw cause
    }
  })
}

function keyFor(payload: unknown) {
  const serialized = JSON.stringify(payload)
  if (attempt?.payload === serialized) return attempt.key
  const key = newRequestKey()
  attempt = { payload: serialized, key }
  return key
}

function finish(work: (key: string) => Promise<unknown>, payload: unknown, message: string, firstPage = false) {
  if (!canManage.value) return
  void run(async () => {
    await work(keyFor(payload))
    attempt = undefined
    defaultFormOpen.value = false
    view.value = { kind: 'list' }
    await loadPage(firstPage ? 1 : undefined)
  }, message)
}

function saveRule(draft: PromotionDraft) {
  if (!canManage.value) return
  if (view.value.kind === 'create' && can('onSale.create')) {
    finish((key) => createPromotionRule(draft, key), ['create', draft], '已新增规则。点击「生效」后才会应用。', true)
  } else if (view.value.kind === 'edit' && detail.value && canOperate(detail.value, 'EDIT', 'onSale.edit')) {
    const rule = detail.value
    finish((key) => updatePromotionRule(rule, draft, key), ['edit', rule.ruleNo, rule.version, draft], '规则已更新。')
  }
}

function saveDefault(draft: DefaultPromotionDraft) {
  if (!pending.value && canSaveDefault.value) finish((key) => updateDefaultPromotion(draft, key), ['default', draft], '默认促销配置已保存。点击「生效」后才会应用。')
}

function toggleDefault() {
  if (pending.value || !canToggleDefault.value) return
  const rule = defaultPromotion.value
  if (!rule?.enabled) {
    defaultFormOpen.value = !defaultFormOpen.value
    return
  }
  const draft = { enabled: false, version: rule.version }
  finish((key) => updateDefaultPromotion(draft, key), ['default', draft], '默认促销设置已关闭并停用。')
}

function updateStatus(rule: PromotionRule) {
  if (pending.value) return
  // 状态接口仅接收原规则号和版本，不能把表单中的修改一起提交。
  if (rule.ruleType === 'DEFAULT_GIFT' && defaultChanged.value) return
  const active = rule.status !== 'ACTIVE'
  if (active && availabilityIssue(rule)) return
  if (!canOperate(rule, active ? 'ACTIVATE' : 'DEACTIVATE', 'onSale.status')) return
  finish((key) => changePromotionStatus(rule, active, key), ['status', rule.ruleNo, rule.version, active],
    active ? '促销规则已生效。' : '促销规则已设为不生效。')
}

function confirmDelete() {
  const current = view.value
  if (current.kind !== 'delete' || !canOperate(current.rule, 'DELETE', 'onSale.delete')) return
  const rule = current.rule
  finish((key) => deletePromotionRule(rule, key), ['delete', rule.ruleNo, rule.version], '已删除促销规则。')
}

function canOperate(rule: PromotionRule, action: PromotionAction, permission: string) {
  if (!canManage.value || !can(permission) || !rule.allowedActions.includes(action)) return false
  // 兼容旧接口仍返回编辑/关闭动作的记录。改动线上赠品或将其撤回均需要状态权限。
  if (action === 'DELETE') return rule.ruleType === 'PRODUCT_GIFT' && rule.status === 'DRAFT' && !rule.activatedAt
  return rule.status !== 'ACTIVE' || permission !== 'onSale.edit' || can('onSale.status')
}

function skuLabel(item: PromotionItem) {
  return item.skuCode ? 'SKU ' + item.skuCode : '—'
}

function quantityLabel(item: PromotionItem) {
  return `${item.quantity}${promotionUnitLabel(props.labels.promotionUnit, item.unitMode, item.baseUnit, props.labels.productUnit)}`
}

onMounted(() => { void loadPage() })
</script>

<template>
  <EditorDialog
    class="promotion-dialog" :title="title" :eyebrow="eyebrow" :description="description"
    :size="view.kind === 'list' ? 'xl' : view.kind === 'delete' ? 'sm' : 'lg'" @close="close"
  >
    <template v-if="view.kind === 'list'">
      <p v-if="listError" role="alert">
        促销配置读取失败，请刷新后核对最新状态。
        <button type="button" class="btn btn-sm" @click="loadPage()">重试</button>
      </p>

      <section class="form-section">
        <div class="form-section-head">
          <span class="sec-no" aria-hidden="true">§</span>
          <h4>默认促销设置（独立 · 默认关闭）</h4>
          <small>全局订单门槛，开启后仍须再次「生效」</small>
        </div>
        <div class="promotion-default-card">
          <div class="promotion-default-head">
            <div><b>{{ labels.promotionType.DEFAULT_GIFT ?? '—' }}</b><span v-if="data" :class="`promotion-chip ${defaultStatus.tone}`">{{ defaultStatus.text }}</span></div>
            <button
              v-if="data && canToggleDefault" type="button" class="promotion-switch" :class="{ 'is-on': defaultVisible }" role="switch"
              aria-label="默认促销设置" :aria-checked="defaultVisible" :disabled="pending"
              @click="toggleDefault"
            >
              <span class="promotion-switch-track" aria-hidden="true"></span>
              <span>{{ labels.promotionEnabled[defaultVisible ? 'ENABLED' : 'DISABLED'] ?? '—' }}</span>
            </button>
          </div>
          <template v-if="data && defaultVisible">
            <div v-if="canSaveDefault" class="promotion-default-fields">
              <PromotionEditor ref="defaultEditor"
                :key="defaultPromotion?.version ?? 0" :form-id="defaultFormId" :rule="defaultPromotion"
                rule-type="DEFAULT_GIFT" :labels="labels" :busy="pending || !canSaveDefault" @save-default="saveDefault"
              />
            </div>
            <p v-else-if="defaultPromotion" class="promotion-hint" role="status">
              订单满 ¥{{ decimal.format(defaultPromotion.minOrderAmount) }}，
              {{ defaultPromotion.gift ? '赠送' + defaultPromotion.gift.productName + '（' + skuLabel(defaultPromotion.gift) + '） × ' + quantityLabel(defaultPromotion.gift) : '赠品未配置' }}。
              <span v-if="defaultActive && can('onSale.edit')">修改生效中的配置还需生效权限。</span>
            </p>
            <div class="promotion-default-foot">
              <span v-if="defaultHint" class="promotion-hint" role="status">{{ defaultHint }}</span>
              <button v-if="defaultChanged && canSaveDefault" type="button" class="btn" :disabled="pending" @click="defaultEditor?.resetDefault()">还原修改</button>
              <button v-if="canSaveDefault" type="submit" class="btn" :form="defaultFormId" :disabled="pending || !defaultEditor?.productsReady">保存配置</button>
              <button
                v-if="defaultPromotion && defaultActionAllowed" type="button" class="btn"
                :class="defaultActive ? 'promotion-btn-warn' : 'btn-primary'" :disabled="pending || defaultChanged || (!defaultActive && !!availabilityIssue(defaultPromotion))"
                @click="updateStatus(defaultPromotion)"
              >{{ defaultActive ? '不生效' : '生效' }}</button>
              <button v-else-if="can('onSale.status') && !defaultPromotion?.enabled" type="button" class="btn btn-primary" disabled>生效</button>
            </div>
          </template>
          <p v-else-if="loading" class="promotion-hint promotion-default-note" role="status">正在查询默认促销设置…</p>
          <p v-else-if="data" class="promotion-hint promotion-default-note">默认关闭。开启后可设置全局订单金额门槛与赠品，仍须再次点击「生效」。</p>
        </div>
      </section>

      <section class="form-section" :aria-busy="loading">
        <div class="form-section-head">
          <span class="sec-no" aria-hidden="true">§</span>
          <h4>促销规则列表<span v-if="data">（共 {{ data.total }} 条 · {{ labels.promotionStatus.ACTIVE ?? '—' }} {{ data.activeCount }} 条）</span></h4>
          <small>每条新增规则默认不生效</small>
        </div>
        <div v-if="data?.items.length" class="table-wrap promotion-table-wrap">
          <table class="data-table promotion-table">
            <thead><tr>
              <th scope="col">序号</th><th scope="col">规则名称</th><th scope="col">满足条件</th>
              <th scope="col">赠送福利</th><th scope="col">状态</th><th scope="col" class="op-cell">操作</th>
            </tr></thead>
            <tbody>
              <tr v-for="(rule, index) in data.items" :key="rule.ruleNo">
                <td><span class="idx">{{ (data.page - 1) * data.size + index + 1 }}</span></td>
                <td><b>{{ rule.name || rule.ruleNo }}</b><div class="muted">{{ rule.ruleNo }}</div></td>
                <td>
                  {{ rule.condition ? `${rule.condition.productName} · 满 ${quantityLabel(rule.condition)}` : '—' }}
                  <span v-if="rule.minOrderAmount > 0"> · ¥{{ decimal.format(rule.minOrderAmount) }}</span>
                  <span v-if="rule.condition" class="cell-sub promotion-sku">{{ skuLabel(rule.condition) }}</span>
                  <small v-if="conditionHint(rule)" class="promotion-hint">{{ conditionHint(rule) }}</small>
                </td>
                <td>
                  {{ rule.gift ? `${rule.gift.productName} × ${quantityLabel(rule.gift)}` : '—' }}
                  <span v-if="rule.gift" class="cell-sub promotion-sku">{{ skuLabel(rule.gift) }}</span>
                </td>
                <td>
                  <span :class="`promotion-chip ${rule.status === 'ACTIVE' && !availabilityIssue(rule) ? 'on' : 'off'}`">{{ labels.promotionStatus[rule.status] ?? '—' }}</span>
                  <small v-if="availabilityIssue(rule)" class="promotion-hint">{{ availabilityIssue(rule) }}</small>
                </td>
                <td class="op-cell">
                  <div class="op-group">
                    <button v-if="canOperate(rule, 'EDIT', 'onSale.edit')" type="button" class="op-btn" :disabled="pending" @click="open({ kind: 'edit', rule })">编辑</button>
                    <button v-if="canOperate(rule, 'DELETE', 'onSale.delete')" type="button" class="op-btn" :disabled="pending" @click="open({ kind: 'delete', rule })">删除</button>
                    <button
                      v-if="canOperate(rule, rule.status === 'ACTIVE' ? 'DEACTIVATE' : 'ACTIVATE', 'onSale.status')"
                      type="button" class="op-btn" :class="{ 'promotion-activate': rule.status !== 'ACTIVE' }"
                      :disabled="pending || (rule.status !== 'ACTIVE' && !!availabilityIssue(rule))"
                      @click="updateStatus(rule)"
                    >{{ rule.status === 'ACTIVE' ? '不生效' : '生效' }}</button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else-if="loading" class="promotion-empty" role="status">正在查询促销规则…</p>
        <p v-else-if="data && !listError" class="promotion-empty">暂无促销规则<span v-if="can('onSale.create')">，点击「新增规则」创建第一条</span>。</p>
        <Pager v-if="data && data.total > data.size" numbered :busy="pending" :page="data.page" :size="data.size" :total="data.total" @change="loadPage" />
      </section>
    </template>

    <PromotionEditor ref="ruleEditor"
      v-else-if="view.kind === 'create' || (view.kind === 'edit' && detail && canOperate(detail, 'EDIT', 'onSale.edit'))"
      :form-id="ruleFormId" :rule="view.kind === 'edit' ? detail : null"
      rule-type="PRODUCT_GIFT" :labels="labels" :busy="busy" @save="saveRule"
    />
    <p v-else-if="view.kind === 'edit' && detail" role="status">规则状态或权限已变化，请返回列表后刷新。</p>
    <template v-else-if="view.kind === 'delete'">
      <p><strong>{{ view.rule.name }}</strong> · {{ view.rule.ruleNo }}</p>
      <p>确认删除这条从未生效的促销规则？</p>
    </template>
    <p v-else-if="detailTask?.busy.value" role="status">正在读取规则详情…</p>
    <button v-else-if="detailTask?.error.value" type="button" class="btn" @click="loadDetail">重试</button>

    <template #footer>
      <template v-if="view.kind === 'list'">
        <span class="promotion-list-hint">商品买赠优先，默认满额赠和商品买赠仅可选一份。</span>
        <button type="button" class="btn" :disabled="busy" @click="close">关闭</button>
        <button v-if="can('onSale.create')" type="button" class="btn btn-primary" :disabled="pending" @click="open({ kind: 'create' })">＋ 新增规则</button>
      </template>
      <template v-else-if="view.kind === 'delete'">
        <button type="button" class="btn" :disabled="busy" @click="close">取消</button>
        <button v-if="canOperate(view.rule, 'DELETE', 'onSale.delete')" type="button" class="btn btn-danger" :disabled="busy" @click="confirmDelete">{{ busy ? '正在删除…' : '确认删除' }}</button>
      </template>
      <template v-else>
        <button type="button" class="btn" :disabled="busy" @click="close">返回列表</button>
        <button v-if="view.kind === 'create' ? can('onSale.create') : detail && canOperate(detail, 'EDIT', 'onSale.edit')" type="submit" class="btn btn-primary" :form="ruleFormId" :disabled="busy || !ruleEditor?.productsReady">
          {{ busy ? '正在保存…' : view.kind === 'edit' ? '保存修改' : '新增规则' }}
        </button>
      </template>
    </template>
  </EditorDialog>
</template>

<style scoped>
.promotion-dialog :deep(.reference-dialog-heading) { padding-top: 18px; font-size: 16px; }
.promotion-list-hint { margin-right: auto; color: var(--text-3); font-size: 11px; }
@media (max-width: 520px) {
  .promotion-list-hint { flex-basis: 100%; }
}
.form-section-head { flex-wrap: wrap; }
.promotion-default-card { padding: 16px 18px; border: 1px solid var(--line); border-radius: 14px; background: var(--surface-2); }
.promotion-default-head, .promotion-default-head > div { display: flex; align-items: center; gap: 10px; }
.promotion-default-head { justify-content: space-between; }
.promotion-default-head b { color: var(--text-1); font-size: 13.5px; }
.promotion-chip { display: inline-flex; border-radius: 20px; padding: 2px 9px; font-size: 10.5px; font-weight: 700; line-height: 1.6; white-space: nowrap; }
.promotion-chip.on { background: var(--success-soft); color: var(--success); }
.promotion-chip.off { background: var(--surface-3); color: var(--text-3); }
.promotion-chip.pending { background: var(--warn-soft); color: var(--warn); }
.promotion-switch { display: inline-flex; align-items: center; gap: 8px; padding: 5px 12px 5px 6px; border: 1px solid var(--line-strong); border-radius: 20px; background: var(--surface); color: var(--text-2); font-size: 11.5px; white-space: nowrap; }
.promotion-switch:hover:not(:disabled) { border-color: var(--brand); }
.promotion-switch:disabled { opacity: .65; cursor: not-allowed; }
.promotion-switch.is-on { border-color: var(--success); color: var(--success); }
.promotion-switch-track { position: relative; width: 30px; height: 16px; border-radius: 10px; background: var(--line-strong); }
.promotion-switch-track::after { content: ''; position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%; box-shadow: 0 1px 3px rgb(0 0 0 / 20%); background: #fff; transition: transform .15s ease; }
.promotion-switch.is-on .promotion-switch-track { background: var(--success); }
.promotion-switch.is-on .promotion-switch-track::after { transform: translateX(14px); }
.promotion-default-fields { margin-top: 14px; padding-top: 14px; border-top: 1px dashed var(--line); }
.promotion-default-foot { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
.promotion-default-foot .promotion-hint { margin-right: auto; }
.promotion-default-note { margin: 0; }
.promotion-hint { color: var(--text-3); font-size: 10.8px; line-height: 1.6; }
.promotion-btn-warn { background: var(--warn-soft); border-color: var(--warn); color: var(--warn); }
.promotion-table-wrap { overflow-x: auto; }
.promotion-table { min-width: 670px; }
.promotion-table td { font-size: 11.5px; }
.promotion-table td:nth-child(-n+4), .promotion-hint { white-space: normal; overflow-wrap: anywhere; }
.promotion-table .promotion-sku { max-width: 22ch; }
.promotion-table .muted { margin-top: 3px; }
.promotion-activate { color: var(--success); font-weight: 700; }
.promotion-activate:hover { background: var(--success-soft); color: var(--success); }
.promotion-empty { margin: 0; padding: 26px; text-align: center; color: var(--text-3); font-size: 12px; background: var(--surface-2); border-radius: 10px; }
@media (max-width: 480px) {
  .promotion-default-head > div { flex-wrap: wrap; }
  .promotion-default-card { padding: 12px; }
}
</style>
