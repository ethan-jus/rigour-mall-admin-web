<script setup lang="ts">
import { ref } from 'vue'
import { useRoute } from 'vue-router'
import { login, ApiError } from '../api/http'
import { home, refreshSession, router, staff } from '../router'
import { theme, setTheme } from '../theme'

const route = useRoute()
const key = 'rg-staff-account'
const username = ref(localStorage.getItem(key) || '')
const password = ref('')
const remember = ref(Boolean(username.value))
const visible = ref(false)
const busy = ref(false)
const error = ref('')
const forgot = ref(false)

async function submit() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  forgot.value = false
  try {
    await login(username.value, password.value)
    await refreshSession()
    if (!staff.value) throw new Error('登录会话未建立，请重试')
    if (remember.value) localStorage.setItem(key, username.value)
    else localStorage.removeItem(key)
    const next = typeof route.query.next === 'string' ? route.query.next : ''
    await router.replace(staff.value.menus.some((m) => m.path === next.split(/[?#]/)[0]) ? next : home())
  } catch (cause) {
    error.value =
      cause instanceof ApiError && [401, 429].includes(cause.status)
        ? cause.message
        : '登录未完成，请检查连接后重试'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main class="login-split">
    <section class="login-visual">
      <img class="lv-bg" src="/brand/sports-mall.jpg" alt="瑞盖体育商城 · AI 智能体育装备与数据运营" />
      <span class="lv-mask"></span>
      <span class="lv-grid"></span>
      <div class="lv-inner">
        <header class="lv-top">
          <div class="lv-brand">
            <img src="/brand/mall.svg" alt="瑞盖体育商城" />
            <span><strong>瑞盖体育商城</strong><small>RIGOUR SPORTS MALL</small></span>
          </div>
          <span class="lv-tag">运营管理台 · V1.0</span>
        </header>

        <div class="lv-hero">
          <span class="lv-eyebrow">RIGOUR SPORTS · INTELLIGENT COMMERCE</span>
          <h1>让每一件体育装备<br /><em>都连接数据与俱乐部</em></h1>
          <p>
            从俱乐部下单、城市仓出库、总部仓流转，到自动签收、售后退换与财务开票，瑞盖体育商城把商品、订单、仓储与鹰眼设备数据收拢在同一个运营中枢。
          </p>
          <div class="lv-feats">
            <div class="lv-feat">
              <span class="fi">▧</span><strong>全链路订单履约</strong
              ><small>下单 → 出库 → 签收 → 售后，一站处理</small>
            </div>
            <div class="lv-feat">
              <span class="fi">▤</span><strong>全国城市仓协同</strong
              ><small>本地仓 + 总部仓库存与流转统一管理</small>
            </div>
            <div class="lv-feat">
              <span class="fi">◎</span><strong>鹰眼设备数据回传</strong
              ><small>设备打点数据同步至商城商品维度</small>
            </div>
          </div>
          <div class="lv-gallery">
            <img src="/brand/products.jpg" alt="瑞盖体育商城商品：台呢、鹰眼设备与智能终端" />
            <div class="g-copy">
              商城精选 · 赛事级台呢 / 鹰眼 AI 轨迹识别设备 / 智能终端<br />支持单个与整箱采购，现金支付享 8
              折、账期自动生成电子合同
            </div>
          </div>
        </div>

        <footer class="lv-foot">
          <span>© 2026 瑞盖科技 RigourTech · 瑞盖体育商城</span>
        </footer>
      </div>
    </section>
    <section class="login-form-pane">
      <div class="login-card">
        <div class="lc-top">
          <span class="lc-badge">商城后台 · 安全登录</span>
          <button
            class="mode-toggle"
            type="button"
            @click="setTheme(theme === 'tech' ? 'lilac' : 'tech')"
            aria-label="切换界面风格"
            title="切换浅紫 / 科技风格"
          >
            <span>{{ theme === 'tech' ? '☀' : '☾' }}</span>
          </button>
        </div>
        <h2>欢迎回来</h2>
        <p class="lc-sub">登录瑞盖体育商城运营管理台，管理订单、仓储、商品与财务全流程。</p>

        <div class="lc-tabs" id="authTabs" role="tablist" aria-label="登录方式">
          <button class="is-active" type="button" data-tab="password" role="tab" aria-selected="true">
            账号密码
          </button>
          <button type="button" disabled title="当前开放员工账号密码登录" role="tab" aria-selected="false">
            短信验证码
          </button>
        </div>

        <form @submit.prevent="submit">
          <div data-pane="password">
            <div class="lc-field">
              <label for="loginAccount">登录账号</label>
              <div class="lc-input">
                <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="12" cy="8.2" r="3.6" stroke="currentColor" stroke-width="1.8" />
                  <path
                    d="M4.8 19.4c1.3-3.1 4-4.8 7.2-4.8s5.9 1.7 7.2 4.8"
                    stroke="currentColor"
                    stroke-width="1.8"
                    stroke-linecap="round"
                  />
                </svg>
                <input
                  id="loginAccount"
                  v-model.trim="username"
                  required
                  type="text"
                  placeholder="admin@rigour.com"
                  autocomplete="username"
                />
              </div>
            </div>
            <div class="lc-field">
              <label for="loginPassword">登录密码</label>
              <div class="lc-input">
                <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <rect
                    x="5"
                    y="10.4"
                    width="14"
                    height="9"
                    rx="2.2"
                    stroke="currentColor"
                    stroke-width="1.8"
                  />
                  <path d="M8.4 10.4V8a3.6 3.6 0 0 1 7.2 0v2.4" stroke="currentColor" stroke-width="1.8" />
                </svg>
                <input
                  id="loginPassword"
                  v-model="password"
                  :type="visible ? 'text' : 'password'"
                  required
                  placeholder="请输入登录密码"
                  autocomplete="current-password"
                />
                <button
                  class="eye"
                  type="button"
                  :aria-label="visible ? '隐藏密码' : '显示密码'"
                  @click="visible = !visible"
                >
                  {{ visible ? '隐藏' : '显示' }}
                </button>
              </div>
            </div>
            <div class="lc-row">
              <label><input type="checkbox" v-model="remember" /> 记住账号</label>
              <button class="link-btn" type="button" @click="forgot = true">忘记密码？</button>
            </div>
          </div>

          <p v-if="!error && route.query.changed" class="lc-msg" role="status">
            密码已修改，请使用新密码登录。
          </p>
          <p v-if="error" class="lc-msg" role="alert">{{ error }}</p>
          <p v-if="forgot" class="lc-msg" role="status">请联系超级管理员在「系统账号管理」中重置密码。</p>
          <button class="lc-submit" type="submit" :disabled="busy">{{ busy ? '登录中…' : '登 录' }}</button>
        </form>
        <div class="lc-or"><span>或</span></div>
        <button class="lc-wechat" type="button" disabled title="当前开放员工账号密码登录">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" style="width: 18px; height: 18px">
            <path
              d="M9.3 4.2c-3.8 0-6.9 2.6-6.9 5.8 0 1.8 1 3.4 2.5 4.5l-.7 2.2 2.5-1.3c.8.3 1.7.4 2.6.4h.5a5.5 5.5 0 0 1-.2-1.5c0-3 2.9-5.4 6.4-5.4h.4c-.6-2.7-3.5-4.7-7.1-4.7Z"
              fill="currentColor"
            />
            <path
              d="M21.6 14.6c0-2.6-2.6-4.7-5.8-4.7s-5.8 2.1-5.8 4.7 2.6 4.7 5.8 4.7c.7 0 1.4-.1 2-.3l2.1 1.1-.6-1.9c1.4-.9 2.3-2.2 2.3-3.6Z"
              fill="currentColor"
            />
          </svg>
          微信扫码登录
        </button>
        <p class="lc-agree">当前开放员工账号密码登录</p>
      </div>
    </section>
  </main>
</template>
