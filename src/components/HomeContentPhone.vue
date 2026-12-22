<script setup lang="ts">
import { computed, ref } from 'vue'
import type { HomeNotices } from '../api/announcements'
import type { HotLabels } from '../api/homeContentDisplay'
import type { HomeHotProducts } from '../api/hotProducts'
import { imageAddress, parseBannerContent } from '../views/bannerContent'
import { hotModeLabel, hotPrice, hotRows } from '../views/hotContent'

const props = defineProps<{
  notices?: HomeNotices | null
  hot?: HomeHotProducts | null
  labels?: HotLabels
  previewNotice?: { title: string; content: string } | null
  showHot?: boolean
}>()

const notice = computed(() => {
  if (props.previewNotice) return props.previewNotice
  const items = props.notices?.items ?? []
  return items.length ? { title: items[0].title, content: '' } : undefined
})
const noticeCount = computed(() => props.notices?.items.length ?? 0)
const blocks = computed(() => parseBannerContent(props.previewNotice?.content ?? ''))
const cells = computed(() => {
  const list: { key: string; item: HomeHotProducts['items'][number] }[] = []
  for (const row of hotRows(props.hot?.items ?? [])) {
    if (row.left) list.push({ key: `${row.rowNo}:1`, item: row.left })
    if (row.right) list.push({ key: `${row.rowNo}:2`, item: row.right })
  }
  return list
})
const mode = computed(() => hotModeLabel(props.hot?.mode, props.labels))
const failedImages = ref(new Set<string>())

function imageKey(cell: { key: string; item: HomeHotProducts['items'][number] }) {
  return `${cell.key}:${imageAddress(cell.item.imageUrl)}`
}
</script>

<template>
  <section class="phone" aria-label="小程序首页预览">
    <header>
      <img src="/brand/mall.svg" width="23" height="23" alt="" />
      <strong>瑞盖体育商城</strong>
      <span aria-hidden="true">•••</span>
    </header>
    <div class="screen">
      <div v-if="previewNotice" class="notice-article">
        <h2>{{ previewNotice.title || '公告标题' }}</h2>
        <template v-for="(block, i) in blocks" :key="i">
          <component :is="'h' + (block.level + 2)" v-if="block.type === 'heading'">{{ block.text }}</component>
          <ul v-else-if="block.type === 'list'">
            <li v-for="(item, j) in block.items" :key="j">{{ item }}</li>
          </ul>
          <p v-else>{{ block.text }}</p>
        </template>
        <p v-if="!blocks.length" class="muted">填写正文后，这里会显示公告内容。</p>
      </div>
      <div v-else class="homepage">
        <button v-if="notice" type="button" class="notice-bar" disabled>
          <span class="notice-tag">公告</span>
          <span class="notice-title">{{ notice.title }}</span>
          <span v-if="noticeCount > 1" class="notice-count">+{{ noticeCount - 1 }}</span>
        </button>
        <p v-else class="notice-empty">暂无展示中的公告</p>
        <template v-if="showHot">
          <div class="hot-heading">
            <strong>热销推荐</strong>
            <span>{{ mode }}</span>
          </div>
          <div v-if="cells.length" class="hot-grid">
            <div v-for="cell in cells" :key="cell.key" class="hot-cell">
              <img
                v-if="imageAddress(cell.item.imageUrl) && !failedImages.has(imageKey(cell))"
                :src="imageAddress(cell.item.imageUrl)" alt="" referrerpolicy="no-referrer"
                @error="failedImages.add(imageKey(cell))"
              />
              <span v-else class="placeholder">{{ imageAddress(cell.item.imageUrl) ? '图片加载失败' : '商品图' }}</span>
              <b>{{ cell.item.name }}</b>
              <small>{{ hotPrice(cell.item.priceFrom) }}</small>
            </div>
          </div>
          <p v-else class="muted">暂无热销商品，{{ mode }}。</p>
        </template>
        <p v-else class="muted">公告发布后将在首页顶部展示，点击可查看正文。</p>
      </div>
    </div>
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
.screen { flex: 1; overflow: auto; min-height: 0; }
.homepage, .notice-article { padding: 12px; }
.notice-bar { display: flex; align-items: center; gap: 6px; width: 100%; padding: 8px 10px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface-2); color: var(--text-1); text-align: left; }
.notice-tag { flex: none; padding: 1px 6px; border-radius: 6px; background: var(--brand-soft); color: var(--brand-ink); font-size: 10px; font-weight: 700; }
.notice-title { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.notice-count { flex: none; color: var(--text-3); font-size: 10px; }
.notice-empty { margin: 0; padding: 8px 10px; border: 1px dashed var(--line-strong); border-radius: 10px; color: var(--text-3); text-align: center; }
.hot-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; margin: 14px 0 8px; }
.hot-heading strong { font-size: 13px; }
.hot-heading span { color: var(--text-3); font-size: 10px; }
.hot-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.hot-cell { min-width: 0; padding: 6px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface-2); }
.hot-cell img, .hot-cell .placeholder { display: block; width: 100%; aspect-ratio: 1.6; object-fit: cover; border-radius: 7px; }
.hot-cell .placeholder { display: grid; place-items: center; background: var(--surface-3); color: var(--text-3); font-size: 10px; }
.hot-cell b { display: block; margin-top: 5px; font-size: 11px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.hot-cell small { color: var(--brand); font-weight: 700; }
.notice-article { text-align: left; line-height: 1.7; }
.notice-article h2 { font-size: 16px; margin-bottom: 6px; }
.notice-article h3 { font-size: 15px; }
.notice-article h4 { font-size: 14px; }
.notice-article h5 { font-size: 13px; }
.notice-article p { white-space: pre-wrap; margin: 6px 0; }
.notice-article ul { padding-left: 16px; }
.homepage { text-align: center; }
.homepage .muted { margin-top: 10px; font-size: 11px; }
</style>
