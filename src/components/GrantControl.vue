<script setup lang="ts">
import type { Capability, Scope } from '../api/system'
import { scopeNames } from '../views/roleGrants'

defineProps<{
  item: Capability
  scope?: Scope
  options: Scope[]
  readonly?: boolean
  rootRole?: boolean
  blocked?: Scope[]
}>()
defineEmits<{ toggle: [boolean], scopeChange: [Scope] }>()
</script>

<template>
  <div class="grant-control">
    <label>
      <input
        type="checkbox" :checked="rootRole || !!scope" :disabled="readonly || rootRole || !options.length"
        @change="$emit('toggle', ($event.target as HTMLInputElement).checked)"
      />{{ item.name }}
    </label>
    <template v-if="scope && !rootRole && (item.scopeKind === 'ORG' || item.scopeKind === 'ASSIGNED')">
      <select
        v-if="!readonly && options.length > 1"
        :aria-label="item.name + '数据范围'" :value="scope"
        @change="$emit('scopeChange', ($event.target as HTMLSelectElement).value as Scope)"
      >
        <option v-for="s in options" :key="s" :value="s" :disabled="blocked?.includes(s)">
          {{ scopeNames[s] }}
        </option>
      </select>
      <small v-else>{{ scopeNames[scope] }}</small>
    </template>
    <slot />
  </div>
</template>

<style scoped>
.grant-control { display: flex; align-items: center; gap: 4px 8px; flex-wrap: wrap; max-width: 100%; }
label { display: inline-flex; align-items: center; gap: 7px; min-height: 24px; overflow-wrap: anywhere; }
label:has(:enabled) { cursor: pointer; }
input { flex: none; margin: 0; width: 14px; height: 14px; }
select { font-size: 11.5px; color: var(--text-2); background: var(--surface-2); border: 1px solid var(--line); border-radius: 6px; padding: 3px 5px; max-width: 100%; }
small { font-size: 11px; color: var(--text-3); }
</style>
