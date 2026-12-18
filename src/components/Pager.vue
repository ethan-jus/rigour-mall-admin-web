<script setup lang="ts">
import { computed, ref, watch } from 'vue'
const props = defineProps<{
  page: number
  total: number
  size: number
  supply?: boolean
  anchor?: HTMLElement
  numbered?: boolean
  selectable?: boolean
  busy?: boolean
}>()
const last = computed(() => Math.max(1, Math.ceil(props.total / props.size)))
const numbers = computed(() => {
  if (last.value <= 7) return Array.from({ length: last.value }, (_, i) => i + 1)
  const neighbours = Array.from({ length: 5 }, (_, i) => props.page + i - 2)
  return [1, ...neighbours.filter((n) => n > 1 && n < last.value), last.value]
})
const emit = defineEmits<{ change: [page: number]; resize: [size: number] }>()
const sizes = computed(() => props.supply ? [10, 20, 50, 100] : [8, 10, 20, 50, 100])
const footer = ref<HTMLElement>()
watch(() => [props.page, props.size] as const, ([page, size], [previous, count]) => {
  if (!props.supply || (page === previous && size === count)) return
  const target = props.anchor?.nextElementSibling ?? footer.value?.previousElementSibling
  if (!target) return
  target.scrollTop = 0
  target.scrollIntoView({ block: 'start' })
}, { flush: 'post' })
const target = ref('')
const destination = computed(() => /^[1-9]\d*$/.test(target.value) ? Number(target.value) : 0)
const canJump = computed(() => !props.busy && destination.value > 0 &&
  destination.value <= last.value && destination.value !== props.page)
watch(() => [props.page, props.size, props.total], () => { target.value = '' })

function resize(event: Event) {
  const select = event.currentTarget as HTMLSelectElement
  const size = Number(select.value)
  // 由列表查询成功后更新条数，失败时仍显示当前数据对应的分页。
  select.value = String(props.size)
  if (!props.busy && size !== props.size && sizes.value.includes(size)) emit('resize', size)
}
function jump() {
  if (canJump.value) emit('change', destination.value)
}
</script>
<template>
  <footer v-if="numbered || selectable" ref="footer" class="pagination" :class="{ selectable, supply }">
    <span>共 <b>{{ total }}</b> 条<template v-if="!selectable"> · 每页 {{ size }} 条</template></span>
    <label v-if="selectable">
      每页
      <select :value="size" aria-label="每页条数" :disabled="busy" @change="resize">
        <option v-for="n in sizes" :key="n" :value="n">{{ n }}</option>
      </select>
      条
    </label>
    <span class="pages">
      <button type="button" class="page-btn" aria-label="上一页" :disabled="busy || page <= 1" @click="emit('change', page - 1)">‹</button>
      <template v-for="(n, i) in numbers" :key="n">
        <span v-if="selectable && i && n > numbers[i - 1] + 1" aria-hidden="true">…</span>
        <button
          type="button" class="page-btn"
          :class="{ 'is-active': page === n }" :aria-current="page === n ? 'page' : undefined"
          :disabled="busy || page === n" @click="emit('change', n)"
        >{{ n }}</button>
      </template>
      <button type="button" class="page-btn" aria-label="下一页" :disabled="busy || page >= last" @click="emit('change', page + 1)">›</button>
    </span>
    <span v-if="selectable && last > 1" class="jump">
      <label>
        跳至
        <input v-model.trim="target" inputmode="numeric" aria-label="跳转页码" :placeholder="String(page)"
          :disabled="busy" @keydown.enter.prevent="jump" />
        / {{ last }} 页
      </label>
      <button type="button" class="page-btn" :disabled="!canJump" @click="jump">跳转</button>
    </span>
  </footer>
  <footer v-else class="pager">
    <span>共 {{ total }} 条 · 每页 {{ size }} 条</span>
    <div>
      <button type="button" class="btn btn-sm" :disabled="busy || page <= 1" @click="emit('change', page - 1)">上一页</button>
      <span>{{ page }} / {{ last }}</span>
      <button type="button" class="btn btn-sm" :disabled="busy || page * size >= total" @click="emit('change', page + 1)">
        下一页
      </button>
    </div>
  </footer>
</template>

<style scoped>
.supply { min-width: 0; padding-inline: 8px; gap: 8px; white-space: normal; }
.supply .pages { max-width: 100%; margin-inline: auto; justify-content: center; }
.supply .jump { flex-wrap: wrap; }
.supply label { white-space: nowrap; }
.supply .page-btn { flex-shrink: 0; }
.selectable, .selectable .pages { flex-wrap: wrap; align-items: center; }
.selectable label, .jump { display: inline-flex; align-items: center; gap: 5px; }
.selectable input, .selectable select {
  height: 28px;
  padding: 0 5px;
  border: 1px solid var(--line-strong);
  border-radius: 7px;
  background: var(--surface-2);
  color: var(--text-1);
  font-size: inherit;
}
.selectable input { width: 50px; text-align: center; }
@media (max-width: 750px) {
  .selectable .pages { width: 100%; order: 1; justify-content: center; }
  .jump { margin-left: auto; }
}
</style>
