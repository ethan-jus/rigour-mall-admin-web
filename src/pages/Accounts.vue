<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { choices, dictLabel, loadDicts, type DictMap } from '../api/dicts'
import { downloadCsv, mutate, query, read } from '../api/http'
import {
  getAccounts,
  getOptions,
  remove,
  save,
  system,
  when,
  type Account,
  type AccountForm,
  type Options,
  type Page,
} from '../api/system'
import { can, hasGlobalPermission, reconcile, staff } from '../router'
import { useTask } from '../task'
import { toast } from '../toast'
import PageTitle from '../components/PageTitle.vue'
import StatStrip from '../components/StatStrip.vue'
import Pager from '../components/Pager.vue'
import EditorDialog from '../components/EditorDialog.vue'
import RolePanel from '../components/RolePanel.vue'
import AccountDetailDialog from '../views/AccountDetailDialog.vue'
import AccountFormDialog from '../views/AccountFormDialog.vue'
type Action = '新建' | '查看' | '编辑' | '停用' | '启用' | '重置密码' | '删除'
const { busy, error, run } = useTask()
const filters = reactive({ keyword: '', role: '', enabled: '' }),
  applied = ref({ ...filters })
const data = ref<Page<Account>>({ items: [], page: 1, total: 0, size: 10 })
const options = ref<Options>({ roles: [], filterRoles: [], units: [] }),
  summary = ref<{ total: number; enabled: number; disabled: number; roles: number }>()
const statusDict = 'iam_account_status'
const dicts = ref<DictMap>({})
const statuses = computed(() => choices(dicts.value, statusDict).filter(item =>
  item.code === 'ENABLED' || item.code === 'DISABLED'))
const statusLabel = (enabled: boolean) => dictLabel(dicts.value, statusDict, enabled ? 'ENABLED' : 'DISABLED')
const roleCounts = computed(() => new Map(options.value.filterRoles.map((r) => [r.code, r.accountCount])))
const cards = computed(() => [
  {
    label: '账号总数',
    value: summary.value?.total,
    unit: '个',
    tone: 'violet',
    icon: '⚙',
    foot: hasGlobalPermission('accounts') ? '全部后台账号' : '当前数据范围',
  },
  { label: '启用账号', value: summary.value?.enabled, unit: '个', tone: 'green', icon: '↗', foot: '可正常登录' },
  {
    label: '停用账号',
    value: summary.value?.disabled,
    unit: '个',
    tone: 'orange',
    icon: '○',
    foot: '已冻结登录',
  },
  {
    label: '角色数',
    value: summary.value?.roles,
    unit: '个',
    tone: 'cyan',
    icon: '◈',
    foot: '可自定义权限',
  },
])
const action = ref<Action | null>(null),
  row = ref<Account>(),
  roleDialog = ref(false),
  rolePanel = ref<InstanceType<typeof RolePanel>>()
const unit = ref<{ name: string; kind: string }>()
const { busy: unitBusy, run: runUnit } = useTask()
function addUnit() {
  unit.value = { name: '', kind: 'DEPARTMENT' }
}
function saveUnit() {
  const draft = unit.value
  if (!draft || !can('accounts.units')) return
  void runUnit(async () => {
    await mutate(system + 'units', 'POST', draft)
    unit.value = undefined
    await run(async () => {
      options.value = await getOptions()
    })
  }, '授权组织已新增')
}
const resetPassword = ref('')
async function load(page = data.value.page) {
  const [result, opt, counts, labels] = await Promise.all([
    getAccounts({ ...applied.value, page, size: data.value.size }),
    getOptions(),
    read<NonNullable<typeof summary.value>>(system + 'accounts/summary'),
    loadDicts([statusDict]),
  ])
  dicts.value = labels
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
  if (mode === '新建' && !hasGlobalPermission('accounts.create')) {
    toast('当前账号仅可在所属范围内新增员工，请联系全局账号管理员', 'info')
    return
  }
  row.value = item
  action.value = mode
  if ((mode === '新建' || mode === '编辑') && statuses.value.length !== 2) {
    void run(async () => { dicts.value = await loadDicts([statusDict]) })
  }
  resetPassword.value = ''
}
function close() {
  action.value = null
  row.value = undefined
  resetPassword.value = ''
}
const title = computed(() => action.value === '重置密码' ? action.value : (action.value || '') + '账号')
function saveAccount(account: AccountForm) {
  const item = row.value
  if (item ? !item.actions.includes('accounts.edit') : !hasGlobalPermission('accounts.create')) return
  void run(async () => {
    await save('accounts', item?.id ?? null, {
      ...account,
      units: item?.units.map(u => u.id) ?? [],
      version: item?.version ?? 0,
    })
    close()
    await reconcile()
    await load(item ? data.value.page : 1)
  }, '已保存')
}
function submit() {
  void run(async () => {
    const item = row.value,
      mode = action.value
    if (item) {
      if (mode === '删除') await remove('accounts', item.id, item.version)
      if (mode === '启用' || mode === '停用')
        await mutate(system + 'accounts/' + item.id + '/status', 'PUT', {
          enabled: mode === '启用',
          version: item.version,
        })
      if (mode === '重置密码')
        await mutate(system + 'accounts/' + item.id + '/password', 'PUT', {
          password: resetPassword.value,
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
    title="系统账号管理"
    description="账号与角色模块权限集中配置；勾选权限后新增账号即可按角色继承模块访问范围。"
  />
  <StatStrip :cards="cards" @select="run(() => load(1))" />
  <section class="panel">
    <div class="toolbar">
      <span class="operations-title">OPERATIONS · 操作区</span>
      <span class="spacer"></span>
      <button v-if="can('roles')" class="btn btn-soft" @click="roleDialog = true">
        <span>⚙</span>角色权限配置
      </button>
      <button v-if="can('accounts.create')" class="btn btn-primary" @click="open('新建')">
        <span>＋</span>新增账号
      </button>
    </div>
  </section>
  <section class="panel filter-panel">
    <form class="filter-row" @submit.prevent="search()">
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
          <option v-for="item in statuses" :key="item.code" :value="String(item.code === 'ENABLED')">
            {{ item.label }}
          </option>
        </select></label
      >
      <div class="filter-actions">
        <button class="btn btn-primary" :disabled="busy">查询</button
        ><button type="button" class="btn" :disabled="busy" @click="search(true)">重置</button>
      </div>
    </form>
  </section>
  <button v-if="error && !action && !data.items.length" class="btn btn-sm" @click="run(() => load())">重试</button>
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
            <th>序号</th>
            <th>姓名</th>
            <th>登录账号</th>
            <th>角色</th>
            <th>手机号</th>
            <th>最后登录</th>
            <th>创建时间</th>
            <th class="state-cell">状态</th>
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
            <td>{{ r.phone || '—' }}</td>
            <td><span class="muted">{{ when(r.lastLogin).slice(0, 16) }}</span></td>
            <td><span class="muted">{{ when(r.createdAt).slice(0, 16) }}</span></td>
            <td class="state-cell">
              <span :class="['chip', r.enabled ? 'chip-success' : 'chip-muted']">{{
                statusLabel(r.enabled)
              }}</span>
            </td>
            <td class="op-cell">
              <div class="op-group">
                <button class="op-btn" @click="open('查看', r)">查看</button>
                <template v-if="r.username !== staff?.username">
                  <button v-if="r.actions.includes('accounts.edit')" class="op-btn" @click="open('编辑', r)">
                    编辑
                  </button>
                  <button v-if="r.actions.includes('accounts.delete')" class="op-btn danger" @click="open('删除', r)">
                    删除
                  </button>
                  <button
                    v-if="r.actions.includes('accounts.status')"
                    class="op-btn muted"
                    @click="open(r.enabled ? '停用' : '启用', r)"
                  >
                    {{ r.enabled ? '停用' : '启用' }}
                  </button>
                </template>
              </div>
            </td>
          </tr>
          <tr v-if="!data.items.length && !busy && !error">
            <td colspan="9">
              <div class="empty-state"><span class="empty-icon">▤</span>暂无符合条件的数据，请调整筛选条件</div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <Pager
      numbered :page="data.page" :size="data.size" :total="data.total" :busy="busy"
      @change="(p) => run(() => load(p))"
    />
  </section>
  <EditorDialog
    class="role-dialog"
    :class="{ 'root-permissions': rolePanel?.rootRole }"
    v-show="!rolePanel?.creating"
    v-if="roleDialog && can('roles')"
    size="xl"
    eyebrow="ROLE PERMISSION"
    title="角色模块权限配置"
    @close="roleDialog = false"
  >
    <RolePanel ref="rolePanel" :role-counts="roleCounts" in-dialog @changed="run(() => load())" />
    <template #footer>
      <button class="btn" @click="roleDialog = false">关闭</button>
      <button
        v-if="rolePanel?.showSave" class="btn btn-primary" :disabled="rolePanel.busy || !rolePanel.writable"
        :title="rolePanel.rootRole ? '超级管理员权限受保护，只可查看' : undefined"
        @click="rolePanel.submit()"
      >
        保存权限配置
      </button>
    </template>
  </EditorDialog>
  <AccountFormDialog
    v-if="(action === '新建' && can('accounts.create')) || (action === '编辑' && row?.actions.includes('accounts.edit'))"
    :key="row?.id" :account="row" :options="options" :statuses="statuses" :busy="busy"
    @close="close" @save="saveAccount"
  />
  <AccountDetailDialog
    v-else-if="action === '查看' && row" :account="row" :status="statusLabel(row.enabled)"
    @close="close" @edit="open('编辑', row)" @reset="open('重置密码', row)"
  >
    <button v-if="can('accounts.units')" class="op-btn" @click="addUnit">新增部门 / 仓库</button>
  </AccountDetailDialog>
  <EditorDialog v-else-if="action && !['编辑', '新建', '查看'].includes(action)" :title="title" @close="close">
    <form class="form-stack" @submit.prevent="submit">
      <label v-if="action === '重置密码'" class="field"
        ><span>新密码 *</span
        ><input
          v-model="resetPassword"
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
    </form>
  </EditorDialog>
  <EditorDialog v-if="unit && can('accounts.units')" title="新增部门 / 仓库" @close="!unitBusy && (unit = undefined)">
    <form class="form-stack" @submit.prevent="saveUnit">
      <label class="field">
        <span>组织名称 *</span><input v-model.trim="unit.name" maxlength="80" required />
      </label>
      <label class="field">
        <span>组织类型</span>
        <select v-model="unit.kind">
          <option value="DEPARTMENT">部门</option>
          <option value="WAREHOUSE">仓库</option>
        </select>
      </label>
      <div class="form-actions">
        <button type="button" class="btn" :disabled="unitBusy" @click="unit = undefined">取消</button>
        <button class="btn btn-primary" :disabled="unitBusy">确认保存</button>
      </div>
    </form>
  </EditorDialog>
</template>
<style scoped>
.role-dialog :deep(.reference-dialog-heading) { font-size: 16px; padding-top: 18px; }
.root-permissions :deep(.btn-primary:disabled) { opacity: 1; }
.root-permissions :deep(.perm-tree input:checked:disabled) {
  appearance: none;
  display: grid;
  place-content: center;
  width: 14px;
  height: 14px;
  border-radius: 2px;
  background: var(--brand);
  cursor: not-allowed;
}
.root-permissions :deep(.perm-tree input.chk:checked:disabled) {
  width: 13px;
  height: 13px;
  background: #0075ff;
}
.root-permissions :deep(.perm-tree input:checked:disabled)::before {
  content: '';
  width: 4px;
  height: 8px;
  border: solid white;
  border-width: 0 2px 2px 0;
  transform: translateY(-1px) rotate(40deg);
}
@media (min-width: 760px) {
  .role-dialog :deep(.perm-tree) { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
.toolbar { border-bottom: 0; border-radius: 15px; }
.filter-row .field > span { font-size: 11px; }
.data-table { --pin-right: 168px; }
.data-table th:first-child { width: 56px; }
.data-table .op-cell { width: var(--pin-right); }
@media (max-width: 620px) {
  .data-table .state-cell { position: static; }
}
</style>
