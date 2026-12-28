<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  activityResult, activityResultRows, activitySummary, duration, hawkTime, listHawkActivities,
  modeLabel, modes, playedTime, type Activity, type HawkQuery, type HawkUser,
} from '../api/hawk'
import EditorDialog from './EditorDialog.vue'
import HawkTable from './HawkTable.vue'

type Mode = Exclude<HawkQuery['mode'], ''>
const props = defineProps<{ user: HawkUser }>()
defineEmits<{ close: [] }>()
const activeMode = ref<Mode>()
const selected = ref<Activity>()
const count = (mode: typeof modes[number]) => props.user[mode.count] ?? '—'
const selectedRows = computed(() => selected.value ? activityResultRows(selected.value) : [])

function switchMode(mode?: Mode) {
  if (activeMode.value === mode) return
  activeMode.value = mode
  selected.value = undefined
}
</script>

<template>
  <EditorDialog
    size="xl" eyebrow="鹰眼设备 · 用户详情" :title="user.userName || user.maskedPhone || '台球用户'"
    description="按北京时间统计已结束活动。打球时长仅累计有记录的活动。" @close="$emit('close')"
  >
    <nav class="tabs hawk-tabs" role="tablist" aria-label="模式记录">
      <button type="button" class="tab" :class="{ 'is-active': !activeMode }" role="tab"
        :aria-selected="!activeMode" @click="switchMode()">基本概览</button>
      <button
        v-for="m in modes" :key="m.code" type="button" role="tab" class="tab"
        :aria-selected="activeMode === m.code" :class="{ 'is-active': activeMode === m.code }"
        @click="switchMode(m.code)"
      >
        {{ m.label }}<span class="tab-count">{{ count(m) }}</span>
      </button>
    </nav>

    <section v-if="!activeMode" class="panel">
      <div class="panel-heading"><div><h2>基本概览</h2></div></div>
      <dl class="detail-kv cols-3 hawk-detail">
        <div><dt>用户名称</dt><dd>{{ user.userName || '—' }}</dd></div>
        <div><dt>手机号</dt><dd>{{ user.maskedPhone || '—' }}</dd></div>
        <div><dt>用户 ID</dt><dd>{{ user.userId }}</dd></div>
        <div><dt>累计打球时长</dt><dd>{{ playedTime(user) }}</dd></div>
        <div><dt>最近活动时间</dt><dd>{{ hawkTime(user.latestActivityAt) }}</dd></div>
        <div><dt>最近活动俱乐部</dt><dd>{{ user.latestClubName || '—' }}</dd></div>
        <div>
          <dt>最近活动设备</dt>
          <dd>
            {{ user.latestDeviceName || user.latestDeviceSn || '—' }}
            <span v-if="user.latestDeviceName && user.latestDeviceSn" class="cell-sub">{{ user.latestDeviceSn }}</span>
          </dd>
        </div>
      </dl>
      <div class="panel-heading"><div><h2>七种模式使用次数</h2><p>按已结束活动计次；点数字或上方页签查看对应明细</p></div></div>
      <div class="hawk-counts">
        <button
          v-for="m in modes" :key="m.code" type="button" class="hawk-count"
          :class="{ 'is-active': activeMode === m.code }" :aria-pressed="activeMode === m.code"
          @click="switchMode(m.code)"
        >
          <b>{{ count(m) }}</b><span>{{ m.label }}</span>
        </button>
      </div>
    </section>

    <section v-if="selected" class="panel hawk-record">
      <div class="panel-heading">
        <div><h2>{{ modeLabel(selected.mode) }} · 记录详情</h2><p>记录编号 {{ selected.recordId }}</p></div>
        <div class="right"><button type="button" class="btn btn-sm" @click="selected = undefined">收起详情</button></div>
      </div>
      <dl class="detail-kv cols-3 hawk-detail">
        <div><dt>俱乐部</dt><dd>{{ selected.clubName || '—' }}</dd></div>
        <div>
          <dt>设备名称 / SN</dt>
          <dd>
            {{ selected.deviceName || selected.deviceSn || (selected.deviceId ? 'ID ' + selected.deviceId : '—') }}
            <span v-if="selected.deviceName && selected.deviceSn" class="cell-sub">{{ selected.deviceSn }}</span>
          </dd>
        </div>
        <div><dt>开始时间</dt><dd>{{ hawkTime(selected.startedAt) }}</dd></div>
        <div><dt>结束时间</dt><dd>{{ hawkTime(selected.endedAt) }}</dd></div>
        <div><dt>本次时长</dt><dd>{{ duration(selected.durationSeconds) }}</dd></div>
        <div><dt>结果</dt><dd>{{ activityResult(selected.mode, selected.result) }}</dd></div>
      </dl>
      <template v-if="selectedRows.length">
        <div class="hawk-result-title">本次模式结果</div>
        <dl class="detail-kv cols-3 hawk-detail">
          <div v-for="row in selectedRows" :key="row.label"><dt>{{ row.label }}</dt><dd>{{ row.value }}</dd></div>
        </dl>
      </template>
      <p v-else class="hawk-empty">台球侧未记录该模式的更多结果字段</p>
    </section>

    <HawkTable
      v-if="activeMode" :key="activeMode" :title="modeLabel(activeMode) + '历史'" :fixed-mode="activeMode"
      :load="q => listHawkActivities(q, { userId: user.userId })"
    >
      <template #columns>
        <th>开始时间</th>
        <th>结束时间</th>
        <th>本次时长</th>
        <th>俱乐部</th>
        <th>设备名称 / SN</th>
        <th>结果摘要</th>
        <th class="op-cell">操作</th>
      </template>
      <template #rows="{ items }">
        <tr v-for="item in items" :key="[item.mode, item.recordId, item.userId].join('-')">
          <td>{{ hawkTime(item.startedAt) }}</td>
          <td>{{ hawkTime(item.endedAt) }}</td>
          <td>{{ duration(item.durationSeconds) }}</td>
          <td>{{ item.clubName || '—' }}</td>
          <td>
            {{ item.deviceName || item.deviceSn || (item.deviceId ? 'ID ' + item.deviceId : '—') }}
            <span v-if="item.deviceName && item.deviceSn" class="cell-sub">{{ item.deviceSn }}</span>
          </td>
          <td class="wrap-cell">{{ activitySummary(item) }}</td>
          <td class="op-cell"><button type="button" class="link-btn" @click="selected = item">查看记录</button></td>
        </tr>
      </template>
    </HawkTable>
  </EditorDialog>
</template>

<style scoped>
.hawk-detail { margin: 12px 14px; }
.hawk-counts { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; padding: 14px; }
.hawk-count {
  display: grid; gap: 4px; padding: 12px 10px; text-align: left; cursor: pointer;
  background: var(--surface-2); border: 1px solid var(--line); border-radius: 10px; color: var(--text-2);
}
.hawk-count b { font-size: 20px; color: var(--text-1); }
.hawk-count span { font-size: 11.5px; }
.hawk-count:hover, .hawk-count.is-active { border-color: var(--brand); background: var(--brand-soft); }
.hawk-count.is-active b { color: var(--brand-ink); }
.hawk-tabs { margin-bottom: 14px; background: var(--surface); border: 1px solid var(--line); border-radius: 15px; }
.hawk-record { margin-bottom: 14px; }
.hawk-result-title { padding: 4px 14px 0; font-size: 11.5px; font-weight: 700; color: var(--text-3); }
.hawk-empty { margin: 10px 14px; font-size: 11.5px; color: var(--text-3); }
</style>
