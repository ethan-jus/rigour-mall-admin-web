<script setup lang="ts">
import { useRoute } from 'vue-router'
defineProps<{ description?: string; title?: string; eyebrow?: string }>()
const route = useRoute()
</script>
<template>
  <header class="page-heading">
    <div>
      <span v-if="eyebrow" class="eyebrow">{{ eyebrow }}</span>
      <h1>{{ title || route.meta.title }}</h1>
      <p v-if="description">{{ description }}</p>
    </div>
    <slot />
  </header>
</template>
