<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import {
  categoryStatusLabels,
  categorySummary,
  deleteCategory,
  listCategories,
  saveCategory,
  setCategoryPublished,
  type CategoryDraft,
  type CategoryFilters,
  type CategoryItem,
  type CategoryStatus,
  type CategorySummary,
} from '../api/categories'
import { when, type Page } from '../api/system'
import { can } from '../router'
import { useTask } from '../task'
import PageTitle from '../components/PageTitle.vue'
import StatStrip from '../components/StatStrip.vue'
import Pager from '../components/Pager.vue'
import EditorDialog from '../components/EditorDialog.vue'

const { run, error, notice, busy } = useTask()

const emptyFilters: CategoryFilters = { keyword: '', status: '', published: '' }
const filters = reactive<CategoryFilters>({ ...emptyFilters })
const applied = ref<CategoryFilters>({ ...emptyFilters })
const data = ref<Page<CategoryItem>>({ items: [], page: 1, size: 20, total: 0 })
const summary = ref<CategorySummary>()

const dialogMode = ref<'closed' | 'view' | 'edit' | 'delete'>('closed')
const current = ref<CategoryItem>()

const draft = reactive<CategoryDraft>({
  code: '',
  name: '',
  shortName: '',
  alias: '',
  iconKey: '▣',
  description: '',
  sortOrder: 0,
  status: 'ENABLED',
  published: true,
})

const cards = computed(() => [
  { label: '品类数量', value: summary.value?.total, unit: '个', tone: 'violet', icon: '▣', foot: '全部未删品类' },
  { label: '在售品类数', value: summary.value?.published, unit: '个', tone: 'green', icon: '↗', foot: '已发布可用' },
  { label: '停售 / 待发布', value: summary.value?.unpublished, unit: '个', tone: 'orange', icon: '○', foot: '草稿 / 停用 / 归档' },
])

async function load(page = 1, updateFilters = false) {
  const params = { ...(updateFilters ? filters : applied.value) }
  const [rows, totals] = await Promise.all([
    listCategories(params, page, data.value.size),
    categorySummary(),
  ])
  data.value = rows
  summary.value = totals
  applied.value = params
}

function reset() {
  Object.assign(filters, emptyFilters)
  void run(() => load(1, true))
}

function openCreate() {
  current.value = undefined
  Object.assign(draft, {
    code: '',
    name: '',
    shortName: '',
    alias: '',
    iconKey: '▣',
    description: '',
    sortOrder: 0,
    status: 'ENABLED' as CategoryStatus,
    published: true,
  })
  error.value = ''
  dialogMode.value = 'edit'
}

function openEdit(item: CategoryItem) {
  current.value = item
  Object.assign(draft, {
    code: item.code,
    name: item.name,
    shortName: item.shortName || '',
    alias: item.alias || '',
    iconKey: item.iconKey || '▣',
    description: item.description || '',
    sortOrder: item.sortOrder,
    status: item.status,
    published: item.published,
  })
  error.value = ''
  dialogMode.value = 'edit'
}

function openView(item: CategoryItem) {
  current.value = item
  dialogMode.value = 'view'
}

function openDelete(item: CategoryItem) {
  current.value = item
  error.value = ''
  dialogMode.value = 'delete'
}

function closeDialog() {
  if (busy.value) return
  dialogMode.value = 'closed'
  current.value = undefined
  error.value = ''
}

function submitEdit() {
  const editing = current.value
  void run(async () => {
    await saveCategory(draft, editing)
    dialogMode.value = 'closed'
    current.value = undefined
    await load(editing ? data.value.page : 1, !editing)
  }, editing ? '品类信息已更新' : '品类已新增')
}

function togglePublish(item: CategoryItem) {
  const nextPublished = !item.published
  void run(async () => {
    await setCategoryPublished(item, nextPublished)
    await load(data.value.page)
  }, nextPublished ? '品类已发布，可在商品与在售管理中选用' : '品类已取消发布')
}

function confirmDelete() {
  const target = current.value
  if (!target) return
  void run(async () => {
    await deleteCategory(target)
    dialogMode.value = 'closed'
    current.value = undefined
    const targetPage = data.value.items.length === 1 ? Math.max(1, data.value.page - 1) : data.value.page
    await load(targetPage)
  }, '品类已删除')
}

onMounted(() => run(() => load()))
</script>

<template>
  <PageTitle
    eyebrow="MODULE 05 · CATEGORY"
    description="维护商品主数据品类体系；品类编码自动生成，发布后可在商品列表与在售商品中选用。"
  />
  <StatStrip :cards="cards" />

  <section v-if="can('categories.create')" class="panel supply-operations">
    <div class="supply-actions">
      <button class="btn btn-primary" :disabled="busy" @click="openCreate">＋ 新增品类</button>
    </div>
  </section>

  <form class="panel filter-panel" @submit.prevent="run(() => load(1, true))">
    <div class="filter-row">
      <label class="field">
        <span>品类名称 / 编码</span>
        <input v-model.trim="filters.keyword" placeholder="名称、编码、简称或别名" maxlength="80" />
      </label>
      <label class="field">
        <span>品类状态</span>
        <select v-model="filters.status">
          <option value="">全部状态</option>
          <option value="ENABLED">启用</option>
          <option value="DISABLED">停用</option>
          <option value="DRAFT">草稿</option>
          <option value="ARCHIVED">归档</option>
        </select>
      </label>
      <label class="field">
        <span>发布状态</span>
        <select v-model="filters.published">
          <option value="">全部</option>
          <option value="true">已发布</option>
          <option value="false">待发布</option>
        </select>
      </label>
      <div class="filter-actions">
        <button class="btn btn-primary" :disabled="busy">查询</button>
        <button class="btn" type="button" :disabled="busy" @click="reset">重置</button>
      </div>
    </div>
  </form>

  <p v-if="error && dialogMode === 'closed'" class="error" role="alert">{{ error }}</p>
  <p v-if="notice" class="notice" role="status">{{ notice }}</p>

  <section class="panel" :aria-busy="busy">
    <div class="panel-heading supply-heading">
      <h2>品类列表清单</h2>
      <div class="right">
        <span class="count-badge">共 {{ data.total }} 条</span>
      </div>
    </div>

    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>序号</th>
            <th>品类名称</th>
            <th>品类编码</th>
            <th>关联商品</th>
            <th>排序号</th>
            <th>品类状态</th>
            <th>发布状态</th>
            <th>更新时间</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!data.items.length">
            <td colspan="9" class="empty">暂无符合条件的品类记录</td>
          </tr>
          <tr v-for="(item, idx) in data.items" :key="item.id">
            <td>{{ (data.page - 1) * data.size + idx + 1 }}</td>
            <td>
              <strong>{{ item.iconKey ? item.iconKey + ' ' : '' }}{{ item.name }}</strong>
              <small v-if="item.shortName || item.alias" class="muted">
                {{ [item.shortName, item.alias].filter(Boolean).join(' · ') }}
              </small>
            </td>
            <td><code>{{ item.code }}</code></td>
            <td>{{ item.productCount }} 个</td>
            <td>{{ item.sortOrder }}</td>
            <td>
              <span class="badge" :class="item.status === 'ENABLED' ? 'ok' : 'muted'">
                {{ categoryStatusLabels[item.status] }}
              </span>
            </td>
            <td>
              <span class="badge" :class="item.published ? 'ok' : 'warn'">
                {{ item.published ? '已发布' : '待发布' }}
              </span>
            </td>
            <td>{{ when(item.updatedAt) }}</td>
            <td class="actions">
              <button class="btn btn-sm" :disabled="busy" @click="openView(item)">查看</button>
              <button v-if="can('categories.edit')" class="btn btn-sm" :disabled="busy" @click="openEdit(item)">编辑</button>
              <button
                v-if="can('categories.publish')"
                class="btn btn-sm"
                :disabled="busy"
                @click="togglePublish(item)"
              >
                {{ item.published ? '下线' : '发布' }}
              </button>
              <button
                v-if="can('categories.delete')"
                class="btn btn-sm danger"
                :disabled="busy || item.productCount > 0"
                :title="item.productCount > 0 ? '存在关联商品，不可删除' : '删除该品类'"
                @click="openDelete(item)"
              >
                删除
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <Pager :page="data.page" :size="data.size" :total="data.total" @change="(p) => run(() => load(p))" />
  </section>

  <EditorDialog
    v-if="dialogMode === 'edit'"
    size="lg"
    :title="current ? '编辑品类' : '新增品类'"
    @close="closeDialog"
  >
    <form class="form-stack" @submit.prevent="submitEdit">
      <label class="field">
        <span>品类名称 *</span>
        <input v-model.trim="draft.name" required maxlength="80" placeholder="如：赛事级台呢" />
      </label>
      <div class="form-grid">
        <label class="field">
          <span>品类编码</span>
          <input
            v-model.trim="draft.code"
            :disabled="Boolean(current)"
            maxlength="64"
            placeholder="留空自动生成（如 CAT000001）"
          />
        </label>
        <label class="field">
          <span>品类简称</span>
          <input v-model.trim="draft.shortName" maxlength="40" placeholder="如：台呢" />
        </label>
      </div>
      <div class="form-grid">
        <label class="field">
          <span>品类别名 / 搜索同义词</span>
          <input v-model.trim="draft.alias" maxlength="120" placeholder="多个词用逗号分隔" />
        </label>
        <label class="field">
          <span>图标标识</span>
          <input v-model.trim="draft.iconKey" maxlength="64" placeholder="如：▣" />
        </label>
      </div>
      <div class="form-grid">
        <label class="field">
          <span>品类状态</span>
          <select v-model="draft.status">
            <option value="ENABLED">启用</option>
            <option value="DRAFT">草稿</option>
            <option value="DISABLED">停用</option>
            <option value="ARCHIVED">归档</option>
          </select>
        </label>
        <label class="field">
          <span>排序号</span>
          <input v-model.number="draft.sortOrder" type="number" min="0" max="99999" />
        </label>
      </div>
      <label class="field">
        <span><input v-model="draft.published" type="checkbox" :disabled="draft.status !== 'ENABLED'" /> 立即发布（在商品与在售管理中可选）</span>
      </label>
      <label class="field">
        <span>品类描述</span>
        <textarea v-model.trim="draft.description" rows="3" maxlength="500" placeholder="品类说明与适用范围" />
      </label>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <div class="form-actions">
        <button type="button" class="btn" :disabled="busy" @click="closeDialog">取消</button>
        <button type="submit" class="btn btn-primary" :disabled="busy">{{ busy ? '保存中…' : '保存' }}</button>
      </div>
    </form>
  </EditorDialog>

  <EditorDialog v-if="dialogMode === 'view' && Boolean(current)" size="lg" title="品类详情" @close="closeDialog">
    <dl v-if="current" class="detail-grid">
      <div><dt>品类名称</dt><dd>{{ current.name }}</dd></div>
      <div><dt>品类编码</dt><dd><code>{{ current.code }}</code></dd></div>
      <div><dt>品类简称</dt><dd>{{ current.shortName || '—' }}</dd></div>
      <div><dt>品类别名</dt><dd>{{ current.alias || '—' }}</dd></div>
      <div><dt>品类状态</dt><dd>{{ categoryStatusLabels[current.status] }}</dd></div>
      <div><dt>发布状态</dt><dd>{{ current.published ? '已发布' : '待发布' }}</dd></div>
      <div><dt>排序号</dt><dd>{{ current.sortOrder }}</dd></div>
      <div><dt>关联商品数</dt><dd>{{ current.productCount }} 个</dd></div>
      <div><dt>创建时间</dt><dd>{{ when(current.createdAt) }}</dd></div>
      <div><dt>更新时间</dt><dd>{{ when(current.updatedAt) }}</dd></div>
      <div class="full"><dt>品类描述</dt><dd>{{ current.description || '—' }}</dd></div>
    </dl>
    <div class="form-actions">
      <button type="button" class="btn btn-primary" @click="closeDialog">关闭</button>
    </div>
  </EditorDialog>

  <EditorDialog v-if="dialogMode === 'delete' && Boolean(current)" size="sm" title="确认删除品类" @close="closeDialog">
    <p v-if="current">确认逻辑删除品类「<strong>{{ current.name }}</strong>」（<code>{{ current.code }}</code>）吗？删除后将不再显示在列表中。</p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div class="form-actions">
      <button type="button" class="btn" :disabled="busy" @click="closeDialog">取消</button>
      <button type="button" class="btn danger" :disabled="busy" @click="confirmDelete">确认删除</button>
    </div>
  </EditorDialog>
</template>
