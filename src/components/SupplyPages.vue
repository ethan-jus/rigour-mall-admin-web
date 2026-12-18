<script setup lang="ts" generic="T">
import { computed, nextTick, ref, watch } from 'vue'
import Pager from './Pager.vue'
import type { PagePositions } from '../views/supplyMemory'

const props = defineProps<{
  rows: readonly T[]
  focusIndex?: number
  disabled?: boolean
  busy?: boolean
  positions?: PagePositions
  listKey?: string
}>()
const emit = defineEmits<{ range: [offset: number, size: number] }>()
const saved = props.listKey && props.positions?.get(props.listKey)
const size = ref(saved ? saved.size : 10)
const page = ref(saved ? saved.page : 1)
const start = ref<HTMLElement>()
const offset = computed(() => props.disabled ? 0 : (page.value - 1) * size.value)
const part = computed(() => props.disabled ? props.rows : props.rows.slice(offset.value, offset.value + size.value))
const last = computed(() => Math.max(1, Math.ceil(props.rows.length / size.value)))
watch([offset, size], () => emit('range', offset.value, size.value))
watch(last, value => { page.value = Math.min(page.value, value) }, { immediate: true, flush: 'sync' })
watch([page, size], () => {
  if (props.listKey) props.positions?.set(props.listKey, { page: page.value, size: size.value })
})
watch(() => props.focusIndex, index => {
  if (index != null && index >= 0) page.value = Math.floor(index / size.value) + 1
}, { immediate: true })

function resize(value: number) {
  size.value = value
  page.value = 1
}
function reveal(index: number) {
  page.value = Math.min(last.value, Math.floor(index / size.value) + 1)
  void nextTick(() => {
    const container = start.value?.nextElementSibling
    const current = index - offset.value
    const row = container?.matches('.extra') ? container.parentElement?.querySelectorAll('.extra')[current]
      : container?.querySelectorAll('tbody tr')[current]
    row?.scrollIntoView({ block: 'center' })
  })
}
defineExpose({ reveal })
</script>

<template>
  <span v-if="!disabled" ref="start" hidden />
  <slot :part="part" :offset="offset" :size="size" />
  <Pager :anchor="start" v-if="!disabled && rows.length > 1" supply selectable :page="page" :size="size" :total="rows.length"
    :busy="busy" @change="page = $event" @resize="resize" />
</template>
