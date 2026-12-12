<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { downloadCsv, mutate, query, read } from '../api/http'
import {
  getAccounts,
  getOptions,
  remove,
  save,
  system,
  when,
  type Account,
  type Options,
  type Page,
} from '../api/system'
import { can, reconcile, staff } from '../router'
import { useTask } from '../task'
import PageTitle from '../components/PageTitle.vue'
import StatStrip from '../components/StatStrip.vue'
import Pager from '../components/Pager.vue'
import EditorDialog from '../components/EditorDialog.vue'
import RolePanel from '../components/RolePanel.vue'
type Action = '新建' | '查看' | '编辑' | '停用' | '启用' | '重置密码' | '删除' | '新增组织'
const { busy, error, notice, run } = useTask()
const filters = reactive({ keyword: '', role: '', enabled: '' }),
  applied = ref({ ...filters })
const data = ref<Page<Account>>({ items: [], page: 1, total: 0, size: 10 })
const options = ref<Options>({ roles: [], filterRoles: [], units: [] }),
  summary = ref<{ total: number; enabled: number; disabled: number; roles: number }>()
const cards = computed(() => [
  {
    label: '账号总数',
    value: summary.value?.total,
    unit: '个',
    tone: 'violet',
    icon: '⚙',
    foot: '当前数据范围',
  },
  { label: '启用账号', value: summary.value?.enabled, unit: '个', tone: 'green', icon: '↗', foot: '已启用' },
  {
    label: '停用账号',
    value: summary.value?.disabled,
    unit: '个',
    tone: 'orange',
    icon: '○',
    foot: '已停用登录',
  },
  {
    label: '角色数',
    value: summary.value?.roles,
    unit: '个',
    tone: 'cyan',
    icon: '◈',
    foot: '当前可管理角色',
  },
])
const action = ref<Action | null>(null),
  row = ref<Account>(),
  rolePanel = ref<HTMLElement>()
const form = reactive({
  username: '',
  name: '',
  phone: '',
  password: '',
  roles: [] as string[],
  units: [] as string[],
  kind: 'DEPARTMENT',
})
async function load(page = data.value.page) {
  const [result, opt, counts] = await Promise.all([
    getAccounts({ ...applied.value, page, size: data.value.size }),
    getOptions(),
    read<NonNullable<typeof summary.value>>(system + 'accounts/summary'),
  ])
  data.value = result
  options.value = opt
  summary.value = counts
  if (page > 1 && !result.items.length) await load(Math.max(1, Math.ceil(result.total / result.size)))
}
onMounted(() => run(() => load(1)))
function search(reset = false) {
  if (reset) Object.assign(filters, { keyword: '', role: '', enabled: '' })
  applied.value = { ...filters }
  void run(() => load(1))
}
function open(mode: Action, item?: Account) {
  row.value = item
  action.value = mode
  error.value = ''
  notice.value = ''
  Object.assign(form, {
    username: item?.username || '',
    name: item?.name || '',
    phone: item?.phone || '',
    password: '',
    roles: item?.roles.map((r) => r.code) || [],
    units: item?.units.map((u) => u.id) || [],
    kind: 'DEPARTMENT',
  })
}
function close() {
  action.value = null
  form.password = ''
  error.value = ''
}
const title = computed(() =>
  action.value === '新建'
    ? '新增账号'
    : action.value === '重置密码' || action.value === '新增组织'
      ? action.value
      : (action.value || '') + '账号',
)
function submit() {
  void run(async () => {
    const item = row.value,
      mode = action.value
    if (mode === '新增组织') {
      await mutate(system + 'units', 'POST', { name: form.name.trim(), kind: form.kind })
    } else if (mode === '编辑' || mode === '新建') {
      if (!form.roles.length) throw new Error('请至少选择一个角色')
      await save('accounts', item?.id || null, {
        username: form.username,
        name: form.name,
        phone: form.phone,
        password: mode === '新建' ? form.password : undefined,
        roles: form.roles,
        units: form.units,
        version: item?.version || 0,
      })
    } else if (item) {
      if (mode === '删除') await remove('accounts', item.id, item.version)
      if (mode === '启用' || mode === '停用')
        await mutate(system + 'accounts/' + item.id + '/status', 'PUT', {
          enabled: mode === '启用',
          version: item.version,
        })
      if (mode === '重置密码')
        await mutate(system + 'accounts/' + item.id + '/password', 'PUT', {
          password: form.password,
          version: item.version,
        })
    }
    close()
    await reconcile()
    await load()
  }, '已保存')
}
</script>
<template>
  <PageTitle
    eyebrow="MODULE 24 · ACCOUNTS &amp; ROLES"
    description="账号与角色模块权限集中配置，新增账号按角色继承页面、按钮及数据范围。"
  /><StatStrip :cards="cards" />
  <section class="panel">
    <div class="toolbar">
      <span class="operations-title">OPERATIONS · 操作区</span><span class="spacer"></span
      ><button
        v-if="can('roles')"
        class="btn btn-soft"
        @click="rolePanel?.scrollIntoView({ behavior: 'smooth' })"
      >
        ⚙ 角色权限配置</button
      ><button v-if="can('accounts.create')" class="btn btn-primary" @click="open('新建')">＋ 新增账号</button
      ><button v-if="can('accounts.units')" class="btn" @click="open('新增组织')">新增部门 / 仓库</button>
    </div>
  </section>
  <section class="panel">
    <form class="filter-panel filter-row" @submit.prevent="search()">
      <label class="field"
        ><span>姓名 / 账号</span><input v-model="filters.keyword" placeholder="请输入姓名或登录账号" /></label
      ><label class="field"
        ><span>角色</span
        ><select v-model="filters.role">
          <option value="">全部角色</option>
          <option v-for="r in options.filterRoles" :value="r.code" :key="r.code">{{ r.name }}</option>
        </select></label
      >
      <label class="field"
        ><span>状态</span
        ><select v-model="filters.enabled">
          <option value="">全部状态</option>
          <option value="true">启用</option>
          <option value="false">停用</option>
        </select></label
      >
      <div class="filter-actions">
        <button class="btn btn-primary" :disabled="busy">查询</button
        ><button type="button" class="btn" @click="search(true)">重置</button>
      </div>
    </form>
  </section>
  <p v-if="error && !action" role="alert" class="error">
    {{ error }} <button class="btn btn-sm" @click="run(() => load())">重试</button>
  </p>
  <p v-if="notice" role="status" class="notice">{{ notice }}</p>
  <section class="panel">
    <div class="panel-heading">
      <div>
        <span class="eyebrow">DATA LIST</span>
        <h2>系统账号管理清单</h2>
      </div>
      <div class="right">
        <span class="count-badge">共 {{ data.total }} 条</span
        ><button
          v-if="can('accounts.export')"
          class="btn btn-sm"
          :disabled="busy"
          @click="
            run(
              () => downloadCsv(system + 'accounts/export?' + query(applied), '系统账号.csv'),
              '账号列表已导出',
            )
          "
        >
          导出列表
        </button>
      </div>
    </div>
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th
              v-for="key in [
                '序号',
                '姓名',
                '登录账号',
                '角色',
                '所属部门 / 仓库',
                '手机号',
                '最后登录',
                '创建时间',
                '状态',
              ]"
              :key="key"
            >
              {{ key }}
            </th>
            <th class="op-cell">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(r, index) in data.items" :key="r.id">
            <td class="idx">{{ (data.page - 1) * data.size + index + 1 }}</td>
            <td>
              <b>{{ r.name }}</b>
            </td>
            <td>{{ r.username }}</td>
            <td>{{ r.roles.map((v) => v.name).join('、') || '—' }}</td>
            <td>{{ r.units.map((v) => v.name).join('、') || '—' }}</td>
            <td>{{ r.phone || '—' }}</td>
            <td>{{ when(r.lastLogin) }}</td>
            <td>{{ when(r.createdAt) }}</td>
            <td>
              <span :class="['chip', r.enabled ? 'chip-success' : 'chip-muted']">{{
                r.enabled ? '启用' : '停用'
              }}</span>
            </td>
            <td class="op-cell">
              <div class="op-group">
                <button class="op-btn" @click="open('查看', r)">查看</button
                ><template v-if="r.username !== staff?.username"
                  ><button v-if="r.actions.includes('accounts.edit')" class="op-btn" @click="open('编辑', r)">
                    编辑</button
                  ><button
                    v-if="r.actions.includes('accounts.status')"
                    class="op-btn"
                    @click="open(r.enabled ? '停用' : '启用', r)"
                  >
                    {{ r.enabled ? '停用' : '启用' }}</button
                  ><button
                    v-if="r.actions.includes('accounts.reset')"
                    class="op-btn"
                    @click="open('重置密码', r)"
                  >
                    重置密码</button
                  ><button
                    v-if="r.actions.includes('accounts.delete')"
                    class="op-btn danger"
                    @click="open('删除', r)"
                  >
                    删除
                  </button></template
                >
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="!data.items.length && !busy && !error" class="empty-state">暂无符合条件的账号</p>
    <Pager v-bind="data" @change="(p) => run(() => load(p))" />
  </section>
  <div v-if="can('roles')" ref="rolePanel"><RolePanel /></div>
  <EditorDialog v-if="action" :title="title" @close="close"
    ><p v-if="error" class="error" role="alert">{{ error }}</p>
    <dl v-if="action === '查看' && row" class="facts">
      <template
        v-for="[k, v] in [
          ['姓名', row.name],
          ['登录账号', row.username],
          ['手机号', row.phone],
          ['角色', row.roles.map((x) => x.name).join('、')],
          ['所属部门 / 仓库', row.units.map((x) => x.name).join('、')],
          ['状态', row.enabled ? '启用' : '停用'],
          ['最后登录', when(row.lastLogin)],
          ['创建时间', when(row.createdAt)],
        ]"
        :key="k"
        ><dt>{{ k }}</dt>
        <dd>{{ v || '—' }}</dd></template
      >
    </dl>
    <form v-else class="form-stack" @submit.prevent="submit">
      <template v-if="action === '编辑' || action === '新建'"
        ><label class="field"
          ><span>姓名 *</span><input v-model.trim="form.name" required maxlength="80" /></label
        ><label class="field"
          ><span>登录账号 *</span
          ><input
            v-model.trim="form.username"
            required
            maxlength="80"
            autocomplete="off"
            :readonly="action === '编辑'"
        /></label>
        <label class="field"
          ><span>手机号</span><input v-model.trim="form.phone" type="tel" maxlength="24"
        /></label>
        <fieldset>
          <legend>角色 *</legend>
          <div class="choices">
            <label v-for="r in options.roles" :key="r.code"
              ><input v-model="form.roles" type="checkbox" :value="r.code" />{{ r.name }}</label
            >
          </div>
        </fieldset>
        <fieldset>
          <legend>所属部门 / 仓库</legend>
          <div class="choices">
            <label v-for="u in options.units" :key="u.id"
              ><input v-model="form.units" type="checkbox" :value="u.id" />{{ u.name }}</label
            >
          </div>
        </fieldset></template
      >
      <template v-if="action === '新增组织'"
        ><label class="field"
          ><span>组织名称 *</span><input v-model.trim="form.name" maxlength="80" required /></label
        ><label class="field"
          ><span>组织类型</span
          ><select v-model="form.kind">
            <option value="DEPARTMENT">部门</option>
            <option value="WAREHOUSE">仓库</option>
          </select></label
        ></template
      >
      <label v-if="action === '新建' || action === '重置密码'" class="field"
        ><span>{{ action === '新建' ? '初始密码' : '新密码' }} *</span
        ><input
          v-model="form.password"
          type="password"
          minlength="8"
          maxlength="20"
          autocomplete="new-password"
          placeholder="8–20 位，包含字母与数字"
          required
      /></label>
      <p v-if="['停用', '启用', '删除', '重置密码'].includes(action)">
        确认对「{{ row?.name }} · {{ row?.username }}」执行{{ action }}操作？
      </p>
      <div class="form-actions">
        <button type="button" class="btn" @click="close">取消</button
        ><button class="btn btn-primary" :disabled="busy">
          确认{{ ['删除', '停用', '启用'].includes(action) ? action : '保存' }}
        </button>
      </div>
    </form></EditorDialog
  >
</template>
