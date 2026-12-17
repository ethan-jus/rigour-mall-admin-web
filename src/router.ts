import { shallowRef } from 'vue'
import {
  createRouter, createWebHistory, START_LOCATION, isNavigationFailure, NavigationFailureType,
  type RouteLocationNormalized, type RouteRecordRaw,
} from 'vue-router'
import { ApiError, clearAccessToken, getAccessToken, request } from './api/http'
import { navigationMenus, shouldReloadMenu } from './menu-navigation'
import { type Session } from './api/system'
import Login from './views/LoginView.vue'
import State from './views/RouteState.vue'

const views = import.meta.glob('./pages/*.vue')
export const staff = shallowRef<Session | null>(null)
export const can = (code: string) => !!staff.value?.permissions[code]
export const hasGlobalPermission = (code: string) => staff.value?.permissions[code] === 'ALL'
export const linkFor = (code: string) =>
  staff.value?.menus.find((m) => m.permissionCode === code && m.path)?.path
export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', name: 'login', component: Login },
    { path: '/', name: 'entry', component: State },
    { path: '/connection', name: 'connection', component: State },
    { path: '/403', name: 'forbidden', component: State },
    { path: '/:pathMatch(.*)*', name: 'missing', component: State },
  ],
})
let removers: Array<() => void> = []
let signature = ''
let initialized = false
let loading: Promise<void> | undefined
export function clearSession() {
  clearAccessToken()
  staff.value = null
  for (const remove of removers) remove()
  removers = []
  signature = ''
}
export function refreshSession() {
  if (loading) return loading
  loading = (async () => {
    if (!getAccessToken()) {
      clearSession()
      initialized = true
      return
    }
    try {
      // 所有菜单共享本次权限查询，连接挂起时须释放 loading，让下一次导航可以重试。
      const response = await request('/api/admin/v1/auth/me', { signal: AbortSignal.timeout(10_000) })
      const s: Session = await response.json()
      s.menus = navigationMenus(s.menus)
      const routes = s.menus.filter((m) => m.path && m.viewKey)
      const next = JSON.stringify(routes)
      if (signature !== next) {
        const records: RouteRecordRaw[] = routes.map((m) => {
          const load = views['./pages/' + m.viewKey + '.vue']
          if (!load) throw new Error('页面组件与服务端版本不一致，请联系管理员')
          return {
            path: m.path!,
            name: 'menu:' + m.id,
            component: load as RouteRecordRaw['component'],
            meta: { id: m.id, title: m.title, resourceId: m.resourceId },
          } as RouteRecordRaw
        })
        for (const remove of removers) remove()
        removers = records.map((record) => router.addRoute(record))
        signature = next
      }
      staff.value = s
      initialized = true
    } catch (cause) {
      if (!(cause instanceof ApiError) || cause.status !== 401) throw cause
      clearSession()
      initialized = true
    }
  })().finally(() => {
    loading = undefined
  })
  return loading
}
export function home() {
  return linkFor('overview') || staff.value?.menus.find((m) => m.path)?.path || '/403'
}
export const pendingRoute = shallowRef<RouteLocationNormalized>()
router.beforeEach(async (to) => {
  pendingRoute.value = to
  if (to.name === 'connection') return true
  if (!initialized || to.name !== 'login') {
    try {
      await refreshSession()
    } catch {
      return { name: 'connection', query: { next: to.fullPath } }
    }
  }
  if (!staff.value) return to.name === 'login' ? true : { name: 'login', query: { next: to.fullPath } }
  if (to.name === 'login' || to.name === 'entry') return home()
  if (router.resolve(to.fullPath).name !== to.name) return to.fullPath
  return true
})
router.onError((error, to, from) => {
  // 快速切换菜单时，过期的加载失败不能把用户带回上一次点击的页面。
  if (pendingRoute.value !== to) return
  pendingRoute.value = undefined
  if (typeof to.name === 'string' && to.name.startsWith('menu:') && navigator.onLine &&
      shouldReloadMenu(error, to.fullPath, window.location.href, from === START_LOCATION)) {
    window.location.assign(to.fullPath)
    return
  }
  console.error('页面加载失败', error)
  if (to.name !== 'connection') void router.replace({ name: 'connection', query: { next: to.fullPath } })
})
router.afterEach((to, _from, failure) => {
  if (pendingRoute.value === to || isNavigationFailure(failure, NavigationFailureType.duplicated)) {
    pendingRoute.value = undefined
  }
  if (failure) return
  document.title = (to.meta.title || (to.name === 'login' ? '登录' : '运营管理台')) + ' · 瑞盖体育商城'
})
export async function reconcile() {
  await refreshSession()
  const current = router.currentRoute.value
  if (!staff.value) await router.replace({ name: 'login', query: { next: current.fullPath } })
  else if (typeof current.name === 'string' && current.name.startsWith('menu:')) {
    const target = staff.value.menus.find((m) => m.id === current.meta.id)?.path
    if (!target) await router.replace('/403')
    else if (target !== current.path) await router.replace(target)
  }
}
