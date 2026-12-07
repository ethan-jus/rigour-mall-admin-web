<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { read } from '../api/http'
import { system, type Unit } from '../api/system'
import { useTask } from '../task'
import PageTitle from '../components/PageTitle.vue'
const route = useRoute(),
  unit = ref<Unit>()
const { run, error } = useTask()
function load() {
  return run(async () => {
    unit.value = await read<Unit>(system + 'warehouses/' + encodeURIComponent(String(route.meta.resourceId)))
  })
}
onMounted(load)
</script>
<template>
  <PageTitle eyebrow="WAREHOUSE DETAIL" />
  <section class="panel">
    <div class="panel-heading"><h2>仓库资料</h2></div>
    <div class="pad">
      <p v-if="error" role="alert" class="error">
        {{ error }} <button class="btn" @click="load">重试</button>
      </p>
      <dl v-if="unit" class="facts">
        <dt>仓库名称</dt>
        <dd>{{ unit.name }}</dd>
        <dt>仓库编号</dt>
        <dd>{{ unit.id }}</dd>
      </dl>
    </div>
  </section>
</template>
