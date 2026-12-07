<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { read } from '../api/http'
import { system, type Unit } from '../api/system'
import { staff } from '../router'
import { useTask } from '../task'
import PageTitle from '../components/PageTitle.vue'
const rows = ref<Unit[]>([])
const { run, error, busy } = useTask()
function load() {
  return run(async () => {
    rows.value = await read<Unit[]>(system + 'warehouses')
  })
}
function path(id: string) {
  return staff.value?.menus.find((m) => m.resourceId === id)?.path
}
onMounted(load)
</script>
<template>
  <PageTitle eyebrow="WAREHOUSE MANAGEMENT" />
  <section class="panel">
    <div class="panel-heading">
      <h2>授权仓库</h2>
      <div class="right"><button class="btn" @click="load">刷新</button></div>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>仓库名称</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.id">
            <td>{{ row.name }}</td>
            <td><RouterLink v-if="path(row.id)" class="op-btn" :to="path(row.id)!">查看</RouterLink></td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="!busy && !error && !rows.length" class="empty-state">当前范围内暂无仓库</p>
  </section>
</template>
