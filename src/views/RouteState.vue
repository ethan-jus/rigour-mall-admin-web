<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, RouterLink } from 'vue-router'
import { home } from '../router'
const route = useRoute()
const retry = computed(() =>
  typeof route.query.next === 'string' &&
  /^\/(?!\/)/.test(route.query.next) &&
  !route.query.next.startsWith('/connection')
    ? route.query.next
    : '/',
)
</script>
<template>
  <section v-if="route.name === 'connection'" class="panel state-panel">
    <h1>暂时无法连接运营管理台</h1>
    <p>请检查网络或服务状态。</p>
    <RouterLink class="btn btn-primary" :to="retry">重新连接</RouterLink>
  </section>
  <section v-else class="panel state-panel">
    <h1>{{ route.name === 'forbidden' ? '暂无访问权限' : '页面不可用' }}</h1>
    <p>请检查当前账号的菜单授权，或从左侧导航进入。</p>
    <RouterLink v-if="home() !== '/403'" :to="home()">返回工作台</RouterLink>
  </section>
</template>
