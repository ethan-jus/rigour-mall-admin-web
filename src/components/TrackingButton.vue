<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { loadTrace, states, trackingPath, type Trace, type TrackingSource } from '../api/tracking'
import { stockTime } from '../api/inventory'
import InlineTrace from './InlineTrace.vue'
import EditorDialog from './EditorDialog.vue'
import CopyNumber from './CopyNumber.vue'

const props = defineProps<TrackingSource & { trackingNo: string; carrier?: string | null; inline?: boolean }>()
const path = computed(() => trackingPath(props))
const open = ref(false)
const busy = ref(false)
const error = ref('')
const trace = ref<Trace>()
let current: AbortController | undefined

function close() {
  current?.abort()
  open.value = false
  busy.value = false
  trace.value = undefined
}

watch([path, () => props.trackingNo], close)
onBeforeUnmount(close)

async function show(refresh = false) {
  if (busy.value) return
  const controller = new AbortController()
  current = controller
  open.value = true
  busy.value = true
  error.value = ''
  try {
    const data = await loadTrace(path.value, refresh, controller.signal)
    if (!controller.signal.aborted) trace.value = data
  } catch (e) {
    if (!controller.signal.aborted) error.value = e instanceof Error ? e.message : '物流查询失败，请重试'
  } finally {
    if (current === controller) busy.value = false
  }
}
</script>

<template>
  <button type="button" class="op-btn" :aria-expanded="inline ? open : undefined"
    @click.stop="inline && open ? close() : show()">{{ inline && open ? '收起轨迹' : '查看轨迹' }}</button>
  <Teleport to="body" :disabled="inline">
    <component :is="inline ? InlineTrace : EditorDialog" v-if="open" size="sm" eyebrow="LOGISTICS" title="物流轨迹" @close="close">
      <div class="trace">
        <strong>{{ carrier || '承运商未登记' }} · <CopyNumber :value="trackingNo" /></strong>
        <p v-if="busy" role="status">正在获取物流信息…</p>
        <p v-if="error" role="alert">{{ error }}</p>
        <template v-if="trace">
          <p v-if="trace.state">{{ states[trace.state] || '状态待核实' }}<span v-if="trace.syncedAt"> · {{ stockTime(trace.syncedAt) }} 同步</span></p>
          <p v-if="trace.signedAt">承运商已签收，实际验收结果请查看业务单据。</p>
          <p v-if="trace.message" role="status">{{ trace.message }}</p>
          <p v-else-if="!trace.nodes.length">{{ trace.subscription === 'PENDING' ? '等待订阅' : '等待承运商回传' }}</p>
          <ol>
            <li v-for="(node, index) in trace.nodes" :key="index">
              <time>{{ stockTime(node.time) }}</time>
              {{ node.context }}
            </li>
          </ol>
        </template>
      </div>
      <template #footer>
        <button type="button" class="btn" @click="close">{{ inline ? '收起' : '关闭' }}</button>
        <button v-if="trace?.subscription !== 'UNAVAILABLE' && trace?.subscription !== 'CLOSED'" type="button" class="btn btn-primary"
          :disabled="busy" @click="show(!!trace)">{{ trace ? '刷新物流' : '重新加载' }}</button>
      </template>
    </component>
  </Teleport>
</template>

<style scoped>
.trace { white-space: normal; overflow-wrap: anywhere; line-height: 1.6; }
.trace ol { list-style: none; margin: 16px 0 0 6px; padding: 0; }
.trace li { position: relative; border-left: 1px solid #dbe4ee; padding: 0 0 16px 18px; }
.trace li::before { content: ''; position: absolute; left: -5px; top: 5px; width: 9px; height: 9px; background: #b8c6d8; border-radius: 50%; }
.trace li:first-child { color: #145cb3; font-weight: 600; }
.trace li:first-child::before { background: currentColor; }
.trace time { display: block; font-size: 12px; color: #596b80; }
.trace [role="alert"] { color: #ac2f20; }
</style>
