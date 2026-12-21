<script setup lang="ts">
import { reactive, ref } from 'vue'
import { dictLabel, type DictMap } from '../api/dicts'
import { ledgerWriter, type Receivable } from '../api/ledgers'
import { formatFinanceAmount as money } from '../api/financeMoney'
import EditorDialog from '../components/EditorDialog.vue'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'
import { canCollect, collectionTotal, ledgerForm, validateBatch } from './ledgerForm'
import VoucherImages from './VoucherImages.vue'

const props = defineProps<{ items: Receivable[]; labels: DictMap }>()
const emit = defineEmits<{ close: []; saved: [message: string] }>()
const eligible = props.items.length > 0 && props.items.every(canCollect)
const lines = ref(eligible ? props.items.map(account => ({ account, form: ledgerForm(account) })) : [])
const blocked = reactive(new Set<string>())
const uploading = reactive(new Set<string>())
const writer = ledgerWriter()
const { busy, run } = useTask()

function confirm() {
  if (!eligible || blocked.size || !can('receivables') || !can('receivables.batchConfirm')) return
  void run(async () => {
    const result = await writer.batch(validateBatch(lines.value))
    emit('saved', '已确认收款 ' + result.confirmedCount + ' 笔。')
  })
}
</script>

<template>
  <EditorDialog size="xl" title="批量确认收款" eyebrow="BATCH CONFIRM · 订单账款"
    description="按单核对到账流水，每笔须一次收齐。任一笔不符合条件，整批不登记。" @close="!busy && !uploading.size && emit('close')">
    <p v-if="!eligible" role="alert" class="error">仅可批量确认待收全款的账期订单，请返回列表重新选择。</p>
    <section v-for="{ account, form } in lines" :key="account.receivableNo" class="batch-line">
      <h3>{{ account.receivableNo }} · {{ account.clubName || account.buyerName || '—' }} · {{ dictLabel(labels, 'trade_order_pay_mode', account.payMode) }}</h3>
      <dl class="facts">
        <div><dt>订单编号</dt><dd>{{ account.orderNo }}</dd></div>
        <div><dt>下单用户</dt><dd>{{ account.buyerName || '—' }}</dd></div>
        <div><dt>未收金额</dt><dd>{{ money(account.unpaidAmount) }}</dd></div>
      </dl>
      <div class="form-grid">
        <label class="field"><span>本次收款金额（元）</span><input v-model="form.amount" readonly /></label>
        <label class="field"><span>{{ account.paymentTxnNo ? '微信交易号' : '银行流水号' }} *</span>
          <input v-model="form.transactionNo" :readonly="!!account.transactionNo" :disabled="busy" maxlength="128" placeholder="请输入本单实际到账流水号" required />
        </label>
      </div>
      <VoucherImages v-model="form.fileKeys" kind="receivables" :no="account.receivableNo" :disabled="busy"
        @uploading="$event ? uploading.add(account.receivableNo) : uploading.delete(account.receivableNo)"
        @blocked="$event ? blocked.add(account.receivableNo) : blocked.delete(account.receivableNo)" />
    </section>
    <template #footer>
      <span v-if="eligible" class="money batch-total">合计 {{ money(collectionTotal(items)) }}</span>
      <button type="button" class="btn" :disabled="busy || !!uploading.size" @click="emit('close')">取消</button>
      <button v-if="eligible && can('receivables') && can('receivables.batchConfirm')" type="button" class="btn btn-primary" :disabled="busy || !!blocked.size" @click="confirm">
        {{ busy ? '正在确认…' : '确认收款（' + lines.length + ' 笔）' }}
      </button>
    </template>
  </EditorDialog>
</template>

<style scoped>
.batch-line { padding: 14px; border-radius: 12px; border: 1px solid var(--line); font-size: 13px; }
.batch-line + .batch-line { margin-top: 14px; }
.batch-line h3 { margin: 0 0 12px; font-size: 14px; overflow-wrap: anywhere; }
.facts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1px; border: 1px solid var(--line); background: var(--line); border-radius: 12px; margin: 0; overflow: hidden; }
.facts > div { background: var(--surface); padding: 12px 14px; }
.facts dt { font-size: 10.5px; color: var(--text-3); }
.facts dd { margin: 5px 0 0; font-weight: 700; overflow-wrap: anywhere; }
.batch-total { margin-right: auto; min-width: 0; overflow-wrap: anywhere; white-space: normal; }
.form-grid { margin: 12px 0; }
@media (max-width: 760px) { .facts, .form-grid { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 520px) { .batch-total { flex-basis: 100%; } }
</style>
