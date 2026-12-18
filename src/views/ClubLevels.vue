<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { getClubLevelRules, saveClubLevelRules, type ClubLevelRule } from '../api/clubs'
import EditorDialog from '../components/EditorDialog.vue'
import { useTask } from '../task'

const emit = defineEmits<{ close: []; saved: [] }>()
const { busy, run, error } = useTask()
const rules = ref<(ClubLevelRule & { discount: number })[]>([])
const defaults = [
  { levelCode: 'C', levelName: 'C 级俱乐部', minCompletedAmount: 1000, discountRate: 0.95 },
  { levelCode: 'B', levelName: 'B 级俱乐部', minCompletedAmount: 5000, discountRate: 0.8 },
  { levelCode: 'A', levelName: 'A 级俱乐部', minCompletedAmount: 10000, discountRate: 0.7 },
]
const ready = ref(false)
const letters = 'DEFGHIJKZCBA'
const nextCode = computed(() => [...letters].find(c => !rules.value.some(r => r.levelCode === c)))
onMounted(() => run(async () => {
  const active = await getClubLevelRules()
  rules.value = (active.length ? active : defaults).map(r => ({ ...r, discount: Number((r.discountRate * 10).toFixed(3)) }))
  ready.value = true
}))

function add() {
  const code = nextCode.value
  if (!code) return
  rules.value.push({ levelCode: code, levelName: code + ' 级', minCompletedAmount: 20000, discountRate: 0.65, discount: 6.5 })
}

function save() {
  if (!rules.value.length) { error.value = '请至少保留一档等级规则'; return }
  void run(async () => {
    await saveClubLevelRules(rules.value.map(r => ({ ...r, discountRate: Number((r.discount / 10).toFixed(4)) })))
    emit('saved')
  }, '俱乐部等级规则已保存并生效')
}
</script>

<template>
  <EditorDialog size="lg" eyebrow="CLUB LEVEL RULES" title="俱乐部等级规则设置"
    description="俱乐部默认等级为 0，后续按累计订单金额自动升级；金额、折扣与级别均可修改。"
    @close="!busy && emit('close')">
    <div class="inline-note"><span class="note-ico">i</span>默认规则：累计满 1,000 元升级 C 级享 9.5 折；满 5,000 元升级 B 级享 8 折；满 10,000 元升级 A 级享 7 折。</div>
    <div class="form-section-head"><span class="sec-no">§</span><h4>等级梯度</h4></div>
    <form id="club-levels" class="level-rules" @submit.prevent="save">
      <div v-for="(r, i) in rules" :key="r.levelCode" class="level-rule">
        <span class="level-badge" :class="r.levelCode.toLowerCase()">{{ r.levelCode }}</span>
        <div class="lr-item">
          <label :for="'amount-' + i">累计金额（元）</label>
          <input :id="'amount-' + i" v-model.number="r.minCompletedAmount" type="number" min="0" step="0.01" required />
        </div>
        <div class="lr-item">
          <label :for="'discount-' + i">享受折扣（折）</label>
          <input :id="'discount-' + i" v-model.number="r.discount" type="number" min="1" max="10" :step="Number.isInteger(r.discount * 10) ? 0.1 : 0.001" required />
        </div>
        <button class="del-rule" type="button" title="删除该等级" :disabled="busy" @click="rules.splice(i, 1)">×</button>
      </div>
    </form>
    <div class="actions">
      <span>修改后点击「保存规则」生效</span>
      <button class="btn btn-soft" :disabled="busy || !ready || !nextCode" @click="add">＋ 新增等级</button>
    </div>
    <template #footer>
      <button class="btn" :disabled="busy" @click="emit('close')">取消</button>
      <button form="club-levels" class="btn btn-primary" :disabled="busy || !ready">保存规则</button>
    </template>
  </EditorDialog>
</template>

<style scoped>
.inline-note { margin-bottom: 16px; }
.note-ico { margin-right: 8px; }
.actions { display: flex; justify-content: space-between; align-items: center; margin-top: 14px; color: var(--text-3); font-size: 11px; }
.level-rules { display: grid; gap: 10px; }
.level-rule { display: grid; grid-template-columns: 62px minmax(0,1fr) minmax(0,1fr) 34px; gap: 11px; align-items: center; padding: 12px 13px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface-2); }
.level-badge { width: 46px; height: 46px; border-radius: 12px; display: grid; place-items: center; font-size: 18px; font-weight: 800; color: #fff; background: var(--brand-grad); }
.level-badge.c { background: linear-gradient(135deg,#9AA7C9,#6D7FA8); }
.level-badge.b { background: linear-gradient(135deg,#6FA8FF,#3D6FD8); }
.level-badge.a { background: linear-gradient(135deg,#B57BFF,#7A3FE0); }
.level-rule .lr-item label { display: block; font-size: 10.5px; color: var(--text-3); margin-bottom: 5px; }
.level-rule .lr-item input { width: 100%; height: 32px; padding: 0 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); color: var(--text-1); font-size: 12px; }
.del-rule { width: 28px; height: 28px; border: 1px solid var(--line); background: var(--surface); color: var(--danger); border-radius: 8px; }
@media (max-width: 550px) {
  .level-rule { grid-template-columns: 32px 1fr 1fr 28px; padding: 8px; gap: 6px; }
  .level-badge { width: 32px; height: 32px; }
  .lr-item { min-width: 0; }
}
</style>
