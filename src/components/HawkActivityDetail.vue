<script setup lang="ts">
import { computed } from 'vue'
import { activityResult, activityResultRows, duration, hawkTime, modeLabel, type Activity } from '../api/hawk'
import EditorDialog from './EditorDialog.vue'

const props = defineProps<{ activity: Activity; player?: string | null }>()
defineEmits<{ close: [] }>()
const rows = computed(() => activityResultRows(props.activity))
</script>

<template>
  <EditorDialog
    size="lg" :title="modeLabel(activity.mode) + ' · 记录详情'"
    :eyebrow="'记录编号 ' + activity.recordId"
    :description="'结果 · ' + activityResult(activity.mode, activity.result)" @close="$emit('close')"
  >
    <dl class="detail-kv cols-3">
      <div><dt>用户</dt><dd>{{ activity.userName || player || '—' }}</dd></div>
      <div><dt>俱乐部</dt><dd>{{ activity.clubName || '—' }}</dd></div>
      <div>
        <dt>设备名称 / SN</dt>
        <dd>
          {{ activity.deviceName || activity.deviceSn || (activity.deviceId ? 'ID ' + activity.deviceId : '—') }}
          <span v-if="activity.deviceName && activity.deviceSn" class="cell-sub">{{ activity.deviceSn }}</span>
        </dd>
      </div>
      <div><dt>开始时间</dt><dd>{{ hawkTime(activity.startedAt) }}</dd></div>
      <div><dt>结束时间</dt><dd>{{ hawkTime(activity.endedAt) }}</dd></div>
      <div><dt>本次时长</dt><dd>{{ duration(activity.durationSeconds) }}</dd></div>
    </dl>
    <template v-if="rows.length">
      <div class="hawk-result-title">本次模式结果</div>
      <dl class="detail-kv cols-3">
        <div v-for="row in rows" :key="row.label"><dt>{{ row.label }}</dt><dd>{{ row.value }}</dd></div>
      </dl>
    </template>
    <p v-else class="hawk-empty">台球侧未记录该模式的更多结果字段</p>
  </EditorDialog>
</template>

<style scoped>
.hawk-result-title { margin: 16px 0 8px; font-size: 13px; font-weight: 700; }
.hawk-empty { margin: 14px 0 0; color: var(--text-3); }
</style>
