<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  activitySummary, cooperation, deviceStatus, duration, hawkTime, listHawkActivities,
  listHawkPlayers, listRenewals, listStatusEvents, modeLabel, modes, playedTime,
  type Activity, type HawkClub, type HawkDevice,
} from '../api/hawk'
import EditorDialog from './EditorDialog.vue'
import HawkActivityDetail from './HawkActivityDetail.vue'
import HawkTable from './HawkTable.vue'

const props = defineProps<{ club: HawkClub; device: HawkDevice; personal: boolean }>()
defineEmits<{ close: [] }>()
const tabs = computed(() => ['设备概览', '租购记录', '状态变更记录', ...(props.personal ? ['打球用户', '打球记录'] : [])])
const tab = ref('设备概览')
const selected = ref<Activity>()
const scope = { clubId: props.club.clubId, deviceId: props.device.deviceId }
const statusLabel = (code?: number) => code === 3 ? '退货' : deviceStatus(code).label
</script>

<template>
  <EditorDialog
    size="xl" :eyebrow="club.clubName || '设备详情'" :title="device.deviceName || device.sn || '台球设备'"
    :description="'SN ' + (device.sn || '—') + ' · 设备 ID ' + device.deviceId" @close="$emit('close')"
  >
    <nav class="tabs" aria-label="设备详情">
      <button
        v-for="name in tabs" :key="name" type="button" class="tab" :class="{ 'is-active': tab === name }"
        :aria-pressed="tab === name" @click="tab = name"
      >{{ name }}</button>
    </nav>
    <section v-if="tab === '设备概览'" class="panel">
      <dl class="detail-kv cols-3">
        <div><dt>安装位置</dt><dd>{{ device.site || '—' }}</dd></div>
        <div><dt>设备状态</dt><dd>{{ deviceStatus(device.status).label }}</dd></div>
        <div><dt>最近心跳</dt><dd>{{ hawkTime(device.lastOnlineTime) }}</dd></div>
        <div><dt>累计上报在线时长</dt><dd>{{ duration(device.onlineSeconds) }}</dd></div>
        <div><dt>本店打球人数</dt><dd>{{ device.playerCount ?? '—' }}</dd></div>
        <div><dt>最近活动</dt><dd>{{ hawkTime(device.lastPlayedAt) }}</dd></div>
      </dl>
      <div class="panel-heading"><h2>各模式参与人次</h2></div>
      <dl class="detail-kv mode-counts">
        <div v-for="m in modes" :key="m.code"><dt>{{ m.label }}</dt><dd>{{ device[m.count] ?? '—' }}</dd></div>
      </dl>
    </section>
    <section v-else-if="tab === '租购记录'" class="panel">
      <div class="panel-heading">
        <div><h2>最近录入合同</h2><p>仅展示可归属的最新台账，合同可能已到期。</p></div>
        <span v-if="device.contractNeedsReview" class="chip chip-warn">待核实</span>
      </div>
      <dl class="detail-kv cols-3">
        <div><dt>租购方式</dt><dd>{{ cooperation(device.cooperationType) }}</dd></div>
        <div><dt>开始日期</dt><dd>{{ device.startDate || '—' }}</dd></div>
        <div><dt>结束日期</dt><dd>{{ device.endDate || '—' }}</dd></div>
      </dl>
      <HawkTable
        title="本店已履约续租记录" hint="仅列出有本店付款与履约凭据的续租合同，最新一份也可能在上方展示。"
        :load="q => listRenewals(q, scope.clubId, scope.deviceId)"
      >
        <template #columns><th>序号</th><th>租购方式</th><th>开始日期</th><th>结束日期</th></template>
        <template #rows="{ items, offset }">
          <tr v-for="(row, i) in items" :key="i">
            <td>{{ offset + i + 1 }}</td>
            <td>续租</td>
            <td>{{ row.startDate || '—' }}</td>
            <td>{{ row.endDate || '—' }}</td>
          </tr>
        </template>
      </HawkTable>
    </section>
    <HawkTable
      v-else-if="tab === '状态变更记录'" title="状态变更记录" hint="仅展示功能启用后在本店发生的状态变化。"
      :load="q => listStatusEvents(q, scope.clubId, scope.deviceId)"
    >
      <template #columns><th>变更时间</th><th>变更前</th><th>变更后</th><th>来源</th></template>
      <template #rows="{ items }">
        <tr v-for="(row, i) in items" :key="i">
          <td>{{ hawkTime(row.changedAt) }}</td>
          <td>{{ statusLabel(row.previousStatus) }}</td>
          <td>{{ statusLabel(row.newStatus) }}</td>
          <td>{{ row.source === 'TIMEOUT' ? '心跳超时' : '设备上报' }}</td>
        </tr>
      </template>
    </HawkTable>
    <HawkTable
      v-else-if="personal && tab === '打球用户'" title="打球用户" hint="按台球账号去重，打球时长仅累计已有记录。"
      :load="q => listHawkPlayers(q, scope.clubId, scope.deviceId)"
    >
      <template #columns><th>用户名称</th><th>手机号</th><th>参与次数</th><th>累计打球时长</th><th>最近活动</th></template>
      <template #rows="{ items }">
        <tr v-for="row in items" :key="row.userId">
          <td class="hawk-name">{{ row.userName || '—' }}</td>
          <td>{{ row.maskedPhone || '—' }}</td>
          <td>{{ row.activityCount }}</td>
          <td>{{ playedTime(row) }}</td>
          <td>{{ hawkTime(row.lastPlayedAt) }}</td>
        </tr>
      </template>
    </HawkTable>
    <HawkTable
      v-else-if="personal && tab === '打球记录'" title="打球记录" mode-filter
      hint="按已结束活动列出每位参与者，时间为北京时间。" :load="q => listHawkActivities(q, scope)"
    >
      <template #columns>
        <th>用户</th><th>模式</th><th>开始时间</th><th>结束时间</th><th>时长</th><th>结果摘要</th>
        <th class="op-cell">操作</th>
      </template>
      <template #rows="{ items }">
        <tr v-for="row in items" :key="[row.mode, row.recordId, row.userId].join('-')">
          <td class="hawk-name">{{ row.userName || '—' }}</td>
          <td>{{ modeLabel(row.mode) }}</td>
          <td>{{ hawkTime(row.startedAt) }}</td>
          <td>{{ hawkTime(row.endedAt) }}</td>
          <td>{{ duration(row.durationSeconds) }}</td>
          <td class="wrap-cell">{{ activitySummary(row) }}</td>
          <td class="op-cell"><button type="button" class="link-btn" @click="selected = row">查看记录</button></td>
        </tr>
      </template>
    </HawkTable>
    <HawkActivityDetail
      v-if="personal && selected" :activity="selected" @close="selected = undefined"
    />
  </EditorDialog>
</template>

<style scoped>
.tabs { margin-bottom: 14px; }
.detail-kv { padding: 16px; }
.detail-kv.mode-counts { grid-template-columns: repeat(auto-fit, minmax(112px, 1fr)); }
</style>
