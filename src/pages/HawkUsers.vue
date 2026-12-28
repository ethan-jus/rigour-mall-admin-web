<script setup lang="ts">
import { ref } from 'vue'
import { hawkTime, listHawkUsers, playedTime, modes, type HawkUser, type UserSummary } from '../api/hawk'
import { hasGlobalPermission } from '../router'
import PageTitle from '../components/PageTitle.vue'
import StatStrip from '../components/StatStrip.vue'
import HawkTable from '../components/HawkTable.vue'
import HawkUserDetail from '../components/HawkUserDetail.vue'

const user = ref<HawkUser>()
const stats = (s?: UserSummary | null) => [
  { label: '注册用户总数', value: s?.userCount, unit: '人', icon: '◎', tone: 'violet', foot: '当前筛选范围内的台球用户' },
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
      title="用户列表" filters="users" search-label="用户名称"
      hint="各模式按已结束活动计次，等级评定仅含训练及模拟。打球时长仅累计有时长记录的活动。"
      :load="listHawkUsers" :export-kind="hasGlobalPermission('hawkUsers.export') ? 'users' : undefined"
    >
      <template #stats="{ summary }"><StatStrip :cards="stats(summary)" /></template>
      <template #columns>
        <th>序号</th>
        <th>用户名称</th>
        <th>手机号</th>
        <th>累计打球时长</th>
        <th>最近活动</th>
        <th>最近活动俱乐部</th>
        <th>最近活动设备</th>
        <th v-for="m in modes" :key="m.code">{{ m.label }}</th>
        <th class="op-cell">操作</th>
      </template>
      <template #rows="{ items, offset }">
        <tr v-for="(item, index) in items" :key="item.userId">
          <td>{{ offset + index + 1 }}</td>
          <td class="hawk-name"><strong>{{ item.userName || '—' }}</strong></td>
          <td>{{ item.maskedPhone || '—' }}</td>
          <td>{{ playedTime(item) }}</td>
          <td>{{ hawkTime(item.latestActivityAt) }}</td>
          <td class="hawk-name">{{ item.latestClubName || '—' }}</td>
          <td class="hawk-name">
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
