<script setup lang="ts">
import { ref } from 'vue'
import { RouterLink } from 'vue-router'
import type { Link } from '../api/system'
const props = defineProps<{ items: Link[]; parent: string | null; level?: number }>()
const folded = ref<string[]>([])
const glyph: Record<string, string> = {
  dashboard: '▦',
  users: '◉',
  club: '◫',
  box: '◈',
  warehouse: '▤',
  stock: '◇',
  tag: '▣',
  orders: '▧',
  finance: '¥',
  device: '◎',
  mobile: '▥',
  settings: '⚙',
}
function toggle(id: string) {
  folded.value = folded.value.includes(id) ? folded.value.filter((k) => k !== id) : [...folded.value, id]
}
function pageMarker(icon: string) {
  return /^\d{2}[a-z]?$/.test(icon) ? icon.toUpperCase() : glyph[icon] || '›'
}
</script>
<template>
  <template v-for="item in props.items.filter((x) => x.parentId === parent)" :key="item.id">
    <RouterLink v-if="item.path" :to="item.path" class="nav-item" active-class="is-active"
      ><span class="nav-index" aria-hidden="true">{{ pageMarker(item.icon) }}</span><span>{{ item.title }}</span></RouterLink
    >
    <div v-else class="nav-group">
      <button class="nav-group-head" :aria-expanded="!folded.includes(item.id)" @click="toggle(item.id)">
        <span class="nav-group-icon" aria-hidden="true">{{ glyph[item.icon] || '◇' }}</span
        ><span class="nav-group-title">{{ item.title }}</span
        ><span class="nav-group-chevron"></span>
      </button>
      <div v-if="!folded.includes(item.id)" class="nav-group-body">
        <NavigationBranch :items="items" :parent="item.id" :level="(level || 0) + 1" />
      </div>
    </div>
  </template>
</template>
