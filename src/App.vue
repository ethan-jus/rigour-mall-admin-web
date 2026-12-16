<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { toast } from './toast'
import { RouterLink, RouterView, useRoute } from 'vue-router'
import { clearSession, home, linkFor, pendingRoute, reconcile, router, staff } from './router'
import { logout } from './api/http'
import { setTheme, theme } from './theme'
import AppToast from './components/AppToast.vue'
import NavigationBranch from './components/NavigationBranch.vue'
const route = useRoute()
const compact = ref(false),
  mobile = ref(false),
  accountOpen = ref(false),
  refreshFailed = ref(false),
  search = ref('')
const links = computed(
  () => staff.value?.menus.filter((n) => n.path && n.title.includes(search.value.trim())) || [],
)
const crumbs = computed(() => {
  const items = staff.value?.menus || [],
    titles: string[] = []
  let active = items.find((n) => n.id === route.meta.id)
  while (active) {
    titles.unshift(active.title)
    active = items.find((n) => n.id === active?.parentId)
  }
  return titles
})
function openNavigation() {
  mobile.value = true
  compact.value = false
}
async function signOut() {
  try {
    await logout()
    clearSession()
    await router.replace('/login')
  } catch {
    toast('退出失败，请重试', 'error')
  }
}
async function updated() {
  if (staff.value)
    try {
      await reconcile()
      refreshFailed.value = false
    } catch {
      refreshFailed.value = true
      toast('无法刷新权限，请检查连接后重试', 'error')
    }
}
function visibility() {
  if (document.visibilityState === 'visible') void updated()
}
watch(
  () => route.fullPath,
  () => {
    mobile.value = false
    accountOpen.value = false
    search.value = ''
  },
)
onMounted(() => {
  window.addEventListener('staff-access-changed', updated)
  document.addEventListener('visibilitychange', visibility)
})
onUnmounted(() => {
  window.removeEventListener('staff-access-changed', updated)
  document.removeEventListener('visibilitychange', visibility)
})
</script>
<template>
  <AppToast />
  <RouterView v-if="!staff || route.name === 'login'" />
  <div v-else class="app-shell" :class="{ compact, 'mobile-open': mobile }">
    <button v-if="mobile" class="nav-backdrop" aria-label="关闭导航" @click="mobile = false"></button>
    <aside class="sidebar" :class="{ 'is-collapsed': compact }" aria-label="主导航">
      <div class="brand">
        <img class="brand-logo" src="/brand/mall.svg" alt="瑞盖体育商城" />
        <div class="brand-text">
          <span class="brand-name">RIGOUR SPORTS</span
          ><span class="brand-subtitle">瑞盖体育商城 · 运营管理台</span>
        </div>
        <button class="sidebar-collapse" aria-label="展开或收起菜单" @click="compact = !compact">‹</button>
      </div>
      <div class="tenant-card">
        <span class="eyebrow">当前组织 / CURRENT TENANT</span><strong>瑞盖体育 · 全国运营中心</strong
        ><span class="tenant-meta">商城主体：瑞盖体育商城（总部）</span>
      </div>
      <nav class="nav-scroll">
        <div class="nav-list" @click="compact = false">
          <NavigationBranch :items="staff.menus" :parent="null" />
        </div>
      </nav>
      <div class="sidebar-bottom">瑞盖体育商城后台 · 运营管理台</div>
    </aside>
    <div class="workspace">
      <header class="topbar">
        <button
          class="mobile-toggle btn"
          aria-label="打开导航"
          @click="openNavigation"
        >
          ☰
        </button>
        <div v-if="pendingRoute" class="navigation-progress" role="status">正在打开{{ pendingRoute.meta.title || '页面' }}…</div>
        <div class="breadcrumb">
          <RouterLink :to="home()">运营管理</RouterLink
          ><span v-for="(c, i) in crumbs" :key="i"> / {{ c }}</span>
        </div>
        <div class="topbar-actions">
          <div class="global-search">
            <input
              v-model="search"
              placeholder="搜索已授权菜单"
              aria-label="搜索菜单"
              @keydown.esc="search = ''"
            />
            <div v-if="search.trim()" class="search-results">
              <RouterLink v-for="entry in links" :key="entry.id" :to="entry.path!">{{
                entry.title
              }}</RouterLink
              ><span v-if="!links.length">没有匹配的菜单</span>
            </div>
          </div>
          <div class="theme-switch">
            <button
              class="theme-button"
              :class="{ 'is-selected': theme === 'lilac' }"
              @click="setTheme('lilac')"
            >
              浅紫风格</button
            ><button
              class="theme-button"
              :class="{ 'is-selected': theme === 'tech' }"
              @click="setTheme('tech')"
            >
              科技电商风
            </button>
          </div>
          <div class="account-wrap">
            <button class="account" :aria-expanded="accountOpen" @click="accountOpen = !accountOpen">
              <span class="avatar">{{ staff.name.slice(0, 1) }}</span
              >{{ staff.name }}
            </button>
            <div v-if="accountOpen" class="account-menu">
              <span>{{ staff.roles.map((r) => r.name).join('、') }}</span
              ><RouterLink
                v-for="key in ['accounts', 'password', 'logs'].filter((k) => linkFor(k))"
                :key="key"
                :to="linkFor(key)!"
                >{{ staff.menus.find((m) => m.permissionCode === key)?.title }}</RouterLink
              >
              <button v-if="refreshFailed" @click="updated">重新加载权限</button>
              <button @click="signOut">退出系统</button>
            </div>
          </div>
        </div>
      </header>
      <main class="content">
        <RouterView :key="String(route.name)" />
      </main>
    </div>
  </div>
</template>

<style scoped>
.navigation-progress {
  position: absolute;
  top: 100%;
  left: 50%;
  transform: translateX(-50%);
  padding: 6px 14px;
  background: var(--topbar-bg);
  border: 1px solid var(--line);
  border-radius: 0 0 8px 8px;
  pointer-events: none;
}
</style>
