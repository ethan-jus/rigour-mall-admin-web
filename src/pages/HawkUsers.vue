<script setup lang="ts">
import { ref } from 'vue'
import { hawkTime, listHawkUsers, modes, type HawkUser, type UserSummary } from '../api/hawk'
import { hasGlobalPermission } from '../router'
import PageTitle from '../components/PageTitle.vue'
import StatStrip from '../components/StatStrip.vue'
import HawkTable from '../components/HawkTable.vue'
import HawkUserDetail from '../components/HawkUserDetail.vue'

const user = ref<HawkUser>()
const stats = (s?: UserSummary | null) => [
  { label: '用户总数', value: s?.userCount, unit: '人', icon: '◎', tone: 'violet', foot: '当前筛选范围内的台球用户' },
  { label: '今日活跃', value: s?.todayUsers, unit: '人', icon: '↗', tone: 'cyan', foot: '今日结束活动的用户' },
  { label: '昨日活跃', value: s?.yesterdayUsers, unit: '人', icon: '◷', tone: 'orange', foot: '昨日结束活动的用户' },
  { label: '近 30 天活跃', value: s?.last30Users, unit: '人', icon: '◉', tone: 'green', foot: '含今天，按用户去重' },
]
</script>

<template>
  <template v-if="hasGlobalPermission('hawkUsers')">
    <PageTitle
      eyebrow="鹰眼设备"
      description="按北京时间统计已结束的台球活动。活跃人数按用户去重，最近活动取结束时间。"
    />
    <HawkTable
      title="台球用户活动" search-label="用户姓名 / 完整手机号"
      hint="各模式按已结束活动计次，等级评定仅含训练及模拟。暂无扫码流水和设备使用会话。"
      :load="listHawkUsers" :export-kind="hasGlobalPermission('hawkUsers.export') ? 'users' : undefined"
    >
      <template #stats="{ summary }"><StatStrip :cards="stats(summary)" /></template>
      <template #columns>
        <th>用户</th>
        <th>最近活动</th>
        <th>最近活动俱乐部</th>
        <th>最近活动设备</th>
        <th v-for="m in modes" :key="m.code">{{ m.label }}</th>
        <th class="op-cell">操作</th>
      </template>
      <template #rows="{ items }">
        <tr v-for="item in items" :key="item.userId">
          <td>
            <strong>{{ item.userName || '—' }}</strong>
            <span class="cell-sub">{{ item.maskedPhone || '—' }}</span>
          </td>
          <td>{{ hawkTime(item.latestActivityAt) }}</td>
          <td>{{ item.latestClubName || '—' }}</td>
          <td>
            {{ item.latestDeviceName || item.latestDeviceSn || '—' }}
            <span v-if="item.latestDeviceName && item.latestDeviceSn" class="cell-sub">{{ item.latestDeviceSn }}</span>
          </td>
          <td v-for="m in modes" :key="m.code">{{ item[m.count] ?? '—' }}</td>
          <td class="op-cell">
            <button class="link-btn" @click="user = item">详情</button>
          </td>
        </tr>
      </template>
    </HawkTable>
    <HawkUserDetail v-if="user" :user="user" @close="user = undefined" />
  </template>
  <p v-else class="error" role="alert">没有查看鹰眼用户记录的权限</p>
</template>
