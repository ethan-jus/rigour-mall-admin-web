<script setup lang="ts">
import { activityResult, duration, hawkTime, listHawkActivities, modes, type ActivityScope } from '../api/hawk'
import EditorDialog from './EditorDialog.vue'
import HawkTable from './HawkTable.vue'

defineProps<{ scope: ActivityScope; title: string }>()
defineEmits<{ close: [] }>()
</script>

<template>
  <EditorDialog
    size="xl" eyebrow="鹰眼设备 · 活动记录" :title="title" @close="$emit('close')"
    description="仅列出已结束的活动。起止时间按北京时间显示，活动时长以时、分、秒表示，缺失的值显示为「—」。"
  >
    <HawkTable title="已结束活动" :load="q => listHawkActivities(q, scope)">
      <template #columns>
        <th>模式</th>
        <th v-if="'deviceId' in scope">台球用户</th>
        <th>俱乐部</th>
        <th v-if="'userId' in scope">设备 ID</th>
        <th>开始时间</th>
        <th>结束时间</th>
        <th>活动时长</th>
        <th>结果</th>
      </template>
      <template #rows="{ items }">
        <tr v-for="item in items" :key="[item.mode, item.recordId, item.userId].join('-')">
          <td class="strong">{{ modes.find(m => m.code === item.mode)?.label ?? '未知' }}</td>
          <td v-if="'deviceId' in scope">{{ item.userName || '—' }}</td>
          <td>{{ item.clubName || '—' }}</td>
          <td v-if="'userId' in scope">{{ item.deviceId || '—' }}</td>
          <td>{{ hawkTime(item.startedAt) }}</td>
          <td>{{ hawkTime(item.endedAt) }}</td>
          <td>{{ duration(item.durationSeconds) }}</td>
          <td class="wrap-cell">{{ activityResult(item.mode, item.result) }}</td>
        </tr>
      </template>
    </HawkTable>
  </EditorDialog>
</template>
