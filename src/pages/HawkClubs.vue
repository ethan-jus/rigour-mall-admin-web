<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  cooperation, deviceStatus, duration, hawkTime, listHawkClubs, listHawkDevices,
  type ClubSummary, type HawkClub, type HawkDevice,
} from '../api/hawk'
import { hasGlobalPermission } from '../router'
import EditorDialog from '../components/EditorDialog.vue'
import PageTitle from '../components/PageTitle.vue'
import StatStrip from '../components/StatStrip.vue'
import HawkDeviceDetail from '../components/HawkDeviceDetail.vue'
import HawkRenewals from '../components/HawkRenewals.vue'
import HawkTable from '../components/HawkTable.vue'

function region({ province, city }: HawkClub) {
  return [province, city === province ? null : city].filter(Boolean).join(' · ') || '—'
}

const renewalClub = ref<HawkClub>()
const canReadRenewals = computed(() => hasGlobalPermission('hawkClubs.renewals'))
watch(canReadRenewals, allowed => {
  if (!allowed) renewalClub.value = undefined
})
const club = ref<HawkClub>()
const device = ref<HawkDevice>()
const canReadActivity = computed(() => hasGlobalPermission('hawkUsers'))
watch(canReadActivity, allowed => {
  if (!allowed) device.value = undefined
})
const stats = (s?: ClubSummary | null) => [
  { label: '俱乐部', value: s?.clubCount, unit: '家', icon: '◎', tone: 'violet', foot: '匹配本次查询的台球俱乐部' },
  { label: '当前设备', value: s?.deviceCount, unit: '台', icon: '▤', tone: 'cyan', foot: '已排除退货设备' },
  { label: '上报在线', value: s?.onlineCount, unit: '台', icon: '◉', tone: 'green', foot: '按设备最近上报的状态统计' },
  { label: '上报离线', value: s?.offlineCount, unit: '台', icon: '○', tone: 'orange', foot: '仅统计明确离线设备' },
  { label: '维修设备', value: s?.repairCount, unit: '台', icon: '◇', tone: 'violet', foot: '维修设备计入当前设备' },
]
</script>

<template>
  <template v-if="hasGlobalPermission('hawkClubs')">
    <PageTitle eyebrow="鹰眼设备" description="查询台球系统的全部俱乐部和当前设备。租购类型和日期取最近录入的合同，合同可能已经到期。" />
    <HawkTable
      title="俱乐部用户列表" filters="clubs" search-label="俱乐部名称" :load="listHawkClubs"
      :export-kind="hasGlobalPermission('hawkClubs.export') ? 'clubs' : undefined"
    >
      <template #stats="{ summary }"><StatStrip class="cols-5" :cards="stats(summary)" /></template>
      <template #columns>
        <th>序号</th>
        <th>俱乐部名称</th>
        <th>所在地区</th>
        <th>当前设备</th>
        <th>上报在线</th>
        <th>离线</th>
        <th>维修</th>
        <th>打球人数</th>
        <th>最近活动</th>
        <th>采购</th>
        <th>租用及续租</th>
        <th>租购未知</th>
        <th class="op-cell">操作</th>
      </template>
      <template #rows="{ items, offset }">
        <tr v-for="(item, index) in items" :key="item.clubId">
          <td>{{ offset + index + 1 }}</td>
          <td class="hawk-name">
            <strong>{{ item.clubName || '—' }}</strong>
            <span class="cell-sub">ID {{ item.clubId }}</span>
          </td>
          <td>{{ region(item) }}</td>
          <td>{{ item.deviceCount ?? '—' }}</td>
          <td>{{ item.onlineCount ?? '—' }}</td>
          <td>{{ item.offlineCount ?? '—' }}</td>
          <td>{{ item.repairCount ?? '—' }}</td>
          <td>{{ item.playerCount ?? '—' }}</td>
          <td>{{ hawkTime(item.lastPlayedAt) }}</td>
          <td>{{ item.purchaseCount ?? '—' }}</td>
          <td>{{ item.rentCount ?? '—' }}</td>
          <td>{{ item.unknownOwnershipCount ?? '—' }}</td>
          <td class="op-cell">
            <button class="link-btn" @click="club = item">查看详情</button>
            <button v-if="canReadRenewals" class="link-btn" @click="renewalClub = item">续约记录</button>
          </td>
        </tr>
      </template>
    </HawkTable>
    <HawkRenewals
      v-if="canReadRenewals && renewalClub" :club="renewalClub" @close="renewalClub = undefined"
    />
    <EditorDialog
      v-if="club" size="xl" eyebrow="鹰眼设备 · 俱乐部详情" :title="club.clubName || '台球俱乐部'"
      description="在线时长为设备累计上报值，按时、分、秒显示。心跳和在线状态无法确定实际开关机时间。"
      @close="club = undefined"
    >
      <section class="panel">
        <div class="panel-heading"><h2>俱乐部概览</h2></div>
        <dl class="detail-kv cols-3 club-overview">
          <div><dt>地区</dt><dd>{{ region(club) }}</dd></div>
          <div><dt>当前设备</dt><dd>{{ club.deviceCount ?? '—' }}</dd></div>
          <div><dt>采购 / 租用含续租 / 未知</dt><dd>{{ club.purchaseCount }} / {{ club.rentCount }} / {{ club.unknownOwnershipCount }}</dd></div>
          <div><dt>在线 / 离线 / 维修</dt><dd>{{ club.onlineCount }} / {{ club.offlineCount ?? '—' }} / {{ club.repairCount ?? '—' }}</dd></div>
          <div><dt>历史打球人数（去重）</dt><dd>{{ club.playerCount ?? '—' }}</dd></div>
          <div><dt>最近活动</dt><dd>{{ hawkTime(club.lastPlayedAt) }}</dd></div>
        </dl>
      </section>
      <HawkTable
        title="设备分布" search-label="设备名称 / SN" :load="q => listHawkDevices(q, club!.clubId)"
        hint="退货设备已排除。租购信息来自最近录入的合同，缺失的时间显示为「—」。"
      >
        <template #columns>
          <th>序号</th>
          <th>设备名称 / SN</th>
          <th>位置</th>
          <th>上报状态</th>
          <th>最近心跳</th>
          <th>累计上报在线时长</th>
          <th>租购类型</th>
          <th>打球人数</th>
          <th class="op-cell">操作</th>
        </template>
        <template #rows="{ items, offset }">
          <tr v-for="(item, index) in items" :key="item.deviceId">
            <td>{{ offset + index + 1 }}</td>
            <td class="hawk-name">
              <strong>{{ item.deviceName || '—' }}</strong>
              <span class="cell-sub">{{ item.sn || '—' }} · ID {{ item.deviceId }}</span>
            </td>
            <td class="hawk-name">{{ item.site || '—' }}</td>
            <td>
              <span :class="['chip', 'chip-' + deviceStatus(item.status).tone]">
                {{ deviceStatus(item.status).label }}
              </span>
            </td>
            <td>{{ hawkTime(item.lastOnlineTime) }}</td>
            <td>{{ duration(item.onlineSeconds) }}</td>
            <td>
              {{ cooperation(item.cooperationType) }}
              <span v-if="item.contractNeedsReview" class="chip chip-warn">待核实</span>
            </td>
            <td>{{ item.playerCount ?? '—' }}</td>
            <td class="op-cell">
              <button class="link-btn" @click="device = item">设备详情</button>
            </td>
          </tr>
        </template>
      </HawkTable>
    </EditorDialog>
    <HawkDeviceDetail
      v-if="device && club" :device="device" :club="club" :personal="canReadActivity" @close="device = undefined"
    />
  </template>
  <p v-else class="error" role="alert">没有查看鹰眼俱乐部的权限</p>
</template>

<style scoped>
.op-cell .link-btn + .link-btn { margin-left: 12px; }
.club-overview { margin: 12px 14px 18px; }
</style>
