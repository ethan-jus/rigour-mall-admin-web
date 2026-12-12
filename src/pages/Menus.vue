<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { getCatalog, remove, save, type Catalog, type Menu } from '../api/system'
import { can, reconcile } from '../router'
import { useTask } from '../task'
import PageTitle from '../components/PageTitle.vue'
import EditorDialog from '../components/EditorDialog.vue'
const { busy, error, notice, run } = useTask()
const catalog = ref<Catalog>({ menus: [], capabilities: [] }),
  folded = ref<string[]>([]),
  search = ref('')
const dialog = ref<'新建' | '编辑' | '删除' | null>(null),
  selected = ref<Menu>()
const form = reactive({
  kind: 'group',
  parentId: '',
  title: '',
  icon: '',
  permissionCode: '',
  path: '',
  sortOrder: 0,
  enabled: true,
})
const groups = computed(() => catalog.value.menus.filter((m) => !m.permissionCode))
const pages = computed(() => catalog.value.capabilities.filter((c) => !c.pageCode))
const flat = computed(() => {
  const rows: { menu: Menu; level: number; buttons: string[] }[] = []
  function add(parent: string | null, level: number) {
    for (const m of catalog.value.menus.filter((r) => r.parentId === parent)) {
      const buttons = m.permissionCode
        ? catalog.value.capabilities.filter((c) => c.pageCode === m.permissionCode).map((c) => c.name)
        : []
      if (!search.value || [m.title, m.routePath, ...buttons].some((s) => s?.includes(search.value)))
        rows.push({ menu: m, level, buttons })
      if (!folded.value.includes(m.id) || search.value) add(m.id, level + 1)
    }
  }
  add(null, 0)
  return rows
})
function toggle(id: string) {
  folded.value = folded.value.includes(id) ? folded.value.filter((x) => x !== id) : [...folded.value, id]
}
async function load() {
  catalog.value = await getCatalog()
}
onMounted(() => run(load))
function open(mode: '新建' | '编辑' | '删除', m?: Menu, parent?: string) {
  selected.value = m
  dialog.value = mode
  error.value = ''
  notice.value = ''
  Object.assign(form, {
    kind: m?.permissionCode ? 'page' : 'group',
    parentId: m?.parentId || parent || '',
    title: m?.title || '',
    icon: m?.icon || '',
    permissionCode: m?.permissionCode || '',
    path: m?.routePath || '',
    sortOrder: m?.sortOrder || 0,
    enabled: m?.enabled ?? true,
  })
}
function canChoose(id: string) {
  let node = catalog.value.menus.find((m) => m.id === id)
  while (node) {
    if (node.id === selected.value?.id) return false
    node = catalog.value.menus.find((m) => m.id === node?.parentId)
  }
  return true
}
function submit() {
  void run(async () => {
    const id = selected.value?.id || null
    if (dialog.value === '删除' && selected.value)
      await remove('menus', selected.value.id, selected.value.version)
    else
      await save('menus', id, {
        parentId: form.parentId || null,
        title: form.title.trim(),
        icon: form.icon,
        permissionCode: form.kind === 'page' ? form.permissionCode : null,
        path: form.kind === 'page' ? form.path.trim() : null,
        sortOrder: form.sortOrder,
        enabled: form.enabled,
        sourceType:
          form.kind === 'page' && form.permissionCode === 'warehouseDetail' ? 'WAREHOUSES' : 'STATIC',
        version: selected.value?.version || 0,
      })
    dialog.value = null
    await load()
    await reconcile()
  }, '菜单配置已保存')
}
</script>
<template>
  <PageTitle
    eyebrow="SYSTEM MANAGEMENT"
    description="调整导航目录、页面路径、显示顺序和状态。页面内的按钮通过角色授权配置。"
  />
  <section class="panel">
    <div class="panel-heading">
      <h2>菜单目录</h2>
      <div class="right">
        <button class="btn" :disabled="busy" @click="run(load)">刷新</button
        ><button v-if="can('menus.create')" class="btn btn-primary" @click="open('新建')">＋ 新增菜单</button>
      </div>
    </div>
    <div class="filter-panel">
      <label class="field"
        ><span>名称 / 路径 / 操作</span><input v-model.trim="search" placeholder="筛选菜单"
      /></label>
    </div>
    <p v-if="error && !dialog" class="error" role="alert">{{ error }}</p>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>菜单名称</th>
            <th>类型</th>
            <th>页面路径 / 按钮</th>
            <th>排序</th>
            <th>状态</th>
            <th class="op-cell">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="{ menu: m, level, buttons } in flat" :key="m.id">
            <td>
              <div :style="{ paddingLeft: level * 16 + 'px' }">
                <button
                  v-if="!m.permissionCode"
                  class="op-btn"
                  :aria-expanded="!folded.includes(m.id)"
                  :aria-label="'展开或收起' + m.title"
                  @click="toggle(m.id)"
                >
                  {{ folded.includes(m.id) ? '▸' : '▾' }}</button
                ><b>{{ m.title }}</b>
              </div>
            </td>
            <td>{{ m.sourceType === 'WAREHOUSES' ? '仓库动态页面' : m.permissionCode ? '页面' : '目录' }}</td>
            <td>
              <code>{{ m.routePath || '—' }}</code>
              <div v-if="buttons.length" class="tag-list">
                <span v-for="b in buttons" :key="b" class="tag">{{ b }}</span>
              </div>
            </td>
            <td>{{ m.sortOrder }}</td>
            <td>
              <span :class="['chip', m.enabled ? 'chip-success' : 'chip-muted']">{{
                m.enabled
                  ? '启用'
                  : m.permissionCode && !pages.find((p) => p.code === m.permissionCode)?.viewKey
                    ? '待接入'
                    : '已隐藏'
              }}</span>
            </td>
            <td class="op-cell">
              <button
                v-if="!m.permissionCode && can('menus.create')"
                class="op-btn"
                @click="open('新建', undefined, m.id)"
              >
                新增下级</button
              ><button v-if="can('menus.edit')" class="op-btn" @click="open('编辑', m)">编辑</button
              ><button v-if="can('menus.delete')" class="op-btn danger" @click="open('删除', m)">删除</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="!flat.length && !busy && !error" class="empty-state">暂无匹配菜单</p>
  </section>
  <EditorDialog v-if="dialog" :title="dialog + '菜单'" @close="dialog = null"
    ><p v-if="error" class="error" role="alert">{{ error }}</p>
    <form class="form-stack" @submit.prevent="submit">
      <p v-if="dialog === '删除'">确认删除「{{ selected?.title }}」？</p>
      <template v-else>
        <label class="field"
          ><span>菜单类型</span
          ><select v-model="form.kind">
            <option value="group">目录</option>
            <option value="page">页面</option>
          </select></label
        >
        <label class="field"
          ><span>上级目录</span
          ><select v-model="form.parentId">
            <option value="">顶级</option>
            <option v-for="g in groups.filter((g) => canChoose(g.id))" :key="g.id" :value="g.id">
              {{ g.title }}
            </option>
          </select></label
        >
        <label class="field"
          ><span>菜单名称 *</span><input v-model="form.title" required maxlength="80"
        /></label>
        <template v-if="form.kind === 'page'"
          ><label class="field"
            ><span>关联页面 *</span
            ><select v-model="form.permissionCode" required>
              <option value="">请选择</option>
              <option v-for="p in pages" :value="p.code" :key="p.code">
                {{ p.name }}{{ p.viewKey ? '' : '（待接入）' }}
              </option>
            </select></label
          ><label class="field"
            ><span>页面路径 *</span><input v-model.trim="form.path" required placeholder="/…" maxlength="160"
          /></label>
          <p v-if="form.permissionCode === 'warehouseDetail'" class="muted">
            仓库明细路径以 /:warehouseId 结尾，每个授权仓库生成独立入口。
          </p></template
        >
        <label class="field"
          ><span>排序</span><input v-model.number="form.sortOrder" type="number" required /></label
        ><label class="check"><input v-model="form.enabled" type="checkbox" />启用菜单</label></template
      >
      <div class="form-actions">
        <button type="button" class="btn" @click="dialog = null">取消</button
        ><button class="btn btn-primary" :disabled="busy">
          {{ dialog === '删除' ? '确认删除' : '保存菜单' }}
        </button>
      </div>
    </form></EditorDialog
  >
</template>
