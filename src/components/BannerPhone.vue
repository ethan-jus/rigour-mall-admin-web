<script setup lang="ts">
import { computed, ref, watch, watchEffect } from 'vue'
import {
  getBannerLanding, getHomeArticle,
  type BannerArticle, type BannerSlide, type HomeBanners, type Landing,
} from '../api/banners'
import { imageAddress, parseBannerContent, sameTarget } from '../views/bannerContent'
import { useTask } from '../task'

const props = defineProps<{
  home?: HomeBanners | null
  preview?: BannerArticle
  invalidReason?: string | null
  paused?: boolean
}>()
const emit = defineEmits<{ refresh: [] }>()
const { busy, error, run } = useTask()
const broken = ref(new Set<string>())
const slides = computed(() => {
  if (props.preview) return [props.preview]
  return (props.home?.items ?? []).filter(row => imageAddress(row.imageUrl) && !broken.value.has(row.id))
})
const index = ref(0)
const slide = computed(() => slides.value[index.value] ?? slides.value[0])
const reading = ref(Boolean(props.preview))
const liveArticle = ref<BannerArticle>()
const article = computed(() => props.preview ?? liveArticle.value)
const landing = ref<Landing>()
const blocks = computed(() => parseBannerContent(article.value?.content ?? ''))
const heading = computed(() => landing.value?.title ?? (reading.value ? '活动详情' : '瑞盖体育商城'))

watch(() => props.home, home => {
  broken.value.clear()
  if (reading.value && !home?.items.some(item => item.id === liveArticle.value?.id)) {
    reading.value = false
    landing.value = undefined
    error.value = '活动暂不可用'
  }
})
watch(() => props.preview?.imageUrl, () => broken.value.clear())
watch(() => props.preview?.target, () => {
  landing.value = undefined
  error.value = ''
})
watch(() => slides.value.length, count => {
  if (index.value >= count) index.value = 0
})
watchEffect(onCleanup => {
  if (props.paused || reading.value || busy.value || slides.value.length < 2) return
  const timer = window.setInterval(() => advance(1), props.home?.intervalSeconds === 3 ? 3000 : 5000)
  onCleanup(() => clearInterval(timer))
})

function advance(delta: number) {
  const count = slides.value.length
  if (count > 1 && !busy.value) index.value = (index.value + delta + count) % count
}

let touchStart = 0
function swipe(event: TouchEvent) {
  const delta = event.changedTouches[0].clientX - touchStart
  if (Math.abs(delta) > 30) advance(delta > 0 ? -1 : 1)
}

function showDetail(row: BannerSlide) {
  run(async () => {
    if (!props.preview) {
      liveArticle.value = await getHomeArticle(row.id)
      if (!slides.value.some(item => item.id === row.id)) throw new Error('活动暂不可用')
    }
    reading.value = true
  })
}

function follow(row: BannerArticle) {
  run(async () => {
    // 首页可能在阅读期间被运营调整。跳转前再向服务端校验一次。
    if (!props.preview) {
      const latest = await getHomeArticle(row.id)
      liveArticle.value = latest
      if (!sameTarget(latest.target, row.target)) throw new Error('目标已变更，请核对后再次点击')
    }
    const result = await getBannerLanding(row.target)
    if (reading.value && article.value && sameTarget(article.value.target, row.target)) landing.value = result
  })
}

function back() {
  error.value = ''
  if (landing.value) landing.value = undefined
  else reading.value = false
}
</script>

<template>
  <section class="phone" aria-label="小程序手机预览">
    <header>
      <button v-if="reading" type="button" :disabled="busy" @click="back">‹ 返回</button>
      <img v-else src="/brand/mall.svg" width="23" height="23" alt="" />
      <strong>{{ heading }}</strong>
      <span aria-hidden="true">•••</span>
    </header>
    <div :key="landing ? 'target' : reading ? 'detail' : 'home'" class="screen">
      <div v-if="landing" class="article">
        <template v-if="'categories' in landing">
          <p v-if="!landing.categories.length">暂无可展示品类</p>
          <div v-for="category in landing.categories" :key="category.categoryCode" class="catalog-row">
            {{ category.categoryName }}
          </div>
        </template>
        <template v-else-if="'products' in landing">
          <p>共 {{ landing.total }} 款商品 · 预览前 {{ landing.products.length }} 款</p>
          <div v-for="product in landing.products" :key="product.saleProductNo" class="catalog-row">
            {{ product.name }}
            <strong>{{ product.buyable ? '¥' + product.priceFrom : '暂不可购' }}</strong>
          </div>
        </template>
        <template v-else>
          <img
            v-if="imageAddress(landing.product.images[0]?.url)" :src="landing.product.images[0].url"
            class="hero" alt="商品图片" referrerpolicy="no-referrer"
          />
          <h3>{{ landing.product.name }}</h3>
          <p>{{ landing.product.categoryName }} · {{ landing.product.saleProductNo }}</p>
          <strong>¥{{ landing.product.priceFrom }}</strong>
          <p>{{ landing.product.description }}</p>
        </template>
      </div>

      <article v-else-if="reading && article" class="article">
        <img
          v-if="article.imageUrl && !broken.has(article.id)" :src="preview ? article.imageUrl : imageAddress(article.imageUrl)" class="hero"
          alt="活动头图" referrerpolicy="no-referrer" @error="broken.add(article.id)"
        />
        <div v-else class="placeholder">暂无活动图</div>
        <h2>{{ article.title || '活动标题' }}</h2>
        <p v-if="article.subtitle" class="muted">{{ article.subtitle }}</p>
        <template v-for="(block, i) in blocks" :key="i">
          <component :is="'h' + (block.level + 2)" v-if="block.type === 'heading'">{{ block.text }}</component>
          <ul v-else-if="block.type === 'list'">
            <li v-for="(item, j) in block.items" :key="j">{{ item }}</li>
          </ul>
          <p v-else>{{ block.text }}</p>
        </template>
        <p v-if="!blocks.length" class="muted">填写正文后，这里会显示活动说明。</p>
      </article>

      <div v-else class="homepage">
        <button
          v-if="slide" type="button" class="slide" :disabled="busy"
          @click="showDetail(slide)" @touchstart="touchStart = $event.touches[0].clientX" @touchend="swipe"
        >
          <img
            v-if="slide.imageUrl && !broken.has(slide.id)" :src="slide.imageUrl" class="hero"
            alt="" referrerpolicy="no-referrer" @error="broken.add(slide.id)"
          />
          <span v-else class="placeholder">请选择活动图片</span>
          <span class="caption">
            <strong>{{ slide.title || '活动标题' }}</strong>
            <span v-if="slide.subtitle">{{ slide.subtitle }}</span>
          </span>
        </button>
        <img v-else src="/brand/sports-mall.jpg" class="hero" alt="瑞盖体育商城" />
        <div v-if="slides.length > 1" class="dots">
          <button
            v-for="(item, i) in slides" :key="item.id" type="button"
            :aria-label="'第 ' + (i + 1) + ' 张'" :aria-pressed="slide.id === item.id"
            :disabled="busy" @click="index = i"
          />
        </div>
        <p v-if="broken.size && !preview" class="error" role="alert">
          {{ broken.size }} 张图片加载失败，已跳过。
          <button type="button" class="btn btn-sm" @click="emit('refresh')">重试</button>
        </p>
        <p class="muted">{{ slide ? '点击轮播图查看活动详情' : '暂无有效轮播图，显示品牌默认图' }}</p>
        <div class="skeleton" aria-hidden="true"><i /><i /><i /><i /></div>
      </div>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <footer v-if="reading && article && !landing">
      <div v-if="invalidReason" class="error">{{ invalidReason }}</div>
      <button type="button" class="btn btn-primary" :disabled="busy || !!invalidReason" @click="follow(article)">
        {{ busy ? '读取中…' : article.target.buttonText || '选择跳转目标' }}
      </button>
    </footer>
    <small v-if="landing">仅供预览，不进行交易</small>
  </section>
</template>

<style scoped>
.phone {
  width: min(100%, 294px); height: 465px; margin: 0 auto; background: var(--surface);
  display: flex; flex-direction: column; border: 6px solid #232039; border-radius: 29px;
  box-shadow: var(--shadow-lg); font-size: 12px; overflow: hidden; overflow-wrap: anywhere;
}
.phone::after { content: ''; width: 80px; height: 4px; border-radius: 8px; margin: 12px auto 8px; background: var(--text-2); flex: none; }
header { display: grid; grid-template-columns: 46px minmax(0, 1fr) 46px; align-items: center; padding: 14px 12px; border-bottom: 1px solid var(--line); }
header strong { font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: center; }
header span { text-align: right; letter-spacing: 2px; }
header button { border: none; background: transparent; color: var(--brand-ink); padding: 0; }
.screen { flex: 1; overflow: auto; min-height: 0; }
.homepage, .article { padding: 12px; }
.homepage, small { text-align: center; }
.slide { position: relative; display: block; width: 100%; background: none; padding: 0; border: none; touch-action: pan-y; }
.hero, .placeholder { display: block; width: 100%; aspect-ratio: 1.6; object-fit: cover; border-radius: 12px; }
.article .hero { aspect-ratio: auto; }
.placeholder { display: grid; place-items: center; background: var(--surface-3); color: var(--text-3); }
.caption { position: absolute; inset: auto 0 0; text-align: left; color: white; padding: 26px 12px 12px; background: linear-gradient(transparent, rgb(0 0 0 / .76)); border-radius: 0 0 12px 12px; }
.caption > * { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.caption strong { font-size: 15px; margin-bottom: 3px; }
.dots { margin-top: 6px; display: flex; justify-content: center; flex-wrap: wrap; }
.dots button { padding: 6px 3px; border: 0; background: transparent; }
.dots button::before { content: ''; display: block; width: 6px; height: 6px; border-radius: 8px; background: var(--line-strong); }
.dots [aria-pressed='true']::before { width: 16px; background: var(--brand); }
.skeleton { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin: 22px 0; }
.skeleton i { height: 44px; background: var(--surface-3); border-radius: 12px; }
.article { text-align: left; line-height: 1.7; }
.article h2 { font-size: 16px; margin-bottom: 6px; }
.article h3 { font-size: 15px; }
.article h4 { font-size: 14px; }
.article h5 { font-size: 13px; }
.article p { white-space: pre-wrap; margin: 6px 0; }
.article ul { padding-left: 16px; }
.catalog-row { padding: 12px 6px; border-bottom: 1px solid var(--line); display: flex; justify-content: space-between; gap: 6px; }
.catalog-row strong { color: var(--brand); }
footer { padding: 10px 12px 0; border-top: 1px solid var(--line); }
footer button { width: 100%; white-space: normal; overflow-wrap: anywhere; height: auto; min-height: 34px; }
.error { margin: 4px 8px; max-height: 74px; overflow: auto; }
</style>
