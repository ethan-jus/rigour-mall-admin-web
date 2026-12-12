<script setup lang="ts">
import { computed } from 'vue'
import { staff } from '../router'
const sections = computed(
  () =>
    staff.value?.menus
      .filter((m) => !m.path)
      .map((m) => ({
        ...m,
        links: staff.value!.menus.filter(
          (x) => x.parentId === m.id && x.path && x.permissionCode !== 'overview',
        ),
      }))
      .filter((g) => g.links.length) || [],
)
</script>
<template>
  <section class="dash-hero">
    <img class="hero-bg" src="/brand/sports-mall.jpg" alt="" /><span class="hero-mask"></span>
    <div class="hero-inner">
      <div class="hero-copy">
        <span class="eyebrow">RIGOUR SPORTS · 瑞盖体育商城运营指挥舱</span>
        <h1>全国商城经营总览</h1>
        <p>{{ staff?.name }}，欢迎回到瑞盖体育商城运营管理台。</p>
        <div class="hero-meta">
          <span>{{ staff?.roles.map((r) => r.name).join(' · ') }}</span>
        </div>
      </div>
    </div>
  </section>
  <section class="panel">
    <div class="panel-heading">
      <div>
        <span class="eyebrow">WORKSPACE</span>
        <h2>常用入口</h2>
      </div>
    </div>
    <div class="shortcut-list">
      <div v-for="g in sections" :key="g.id">
        <strong>{{ g.title }}</strong>
        <div class="button-row">
          <RouterLink v-for="item in g.links" :key="item.id" class="btn" :to="item.path!"
            >{{ item.title }} ›</RouterLink
          >
        </div>
      </div>
      <p v-if="!sections.length" class="muted">当前角色暂无其他已授权页面。</p>
    </div>
  </section>
</template>
