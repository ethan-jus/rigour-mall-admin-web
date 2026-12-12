<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { downloadCsv, query, read } from '../api/http'
import { system, when, type Audit, type Page } from '../api/system'
import { can } from '../router'
import { useTask } from '../task'
import PageTitle from '../components/PageTitle.vue'
import StatStrip from '../components/StatStrip.vue'
import Pager from '../components/Pager.vue'
import EditorDialog from '../components/EditorDialog.vue'
const { busy, error, notice, run } = useTask(),
  detail = ref<Audit>()
const filters = reactive({ keyword: '', area: '', result: '', date: '' }),
  applied = ref({ ...filters })
const data = ref<Page<Audit>>({ page: 1, size: 20, total: 0, items: [] })
const stats = ref<{ today: number; week: number; failures: number; actors: number }>()
const cards = computed(() => [
  { label: '今日操作', value: stats.value?.today, unit: '次', tone: 'violet', icon: '⚙', foot: '实时记录' },
  { label: '本周操作', value: stats.value?.week, unit: '次', tone: 'cyan', icon: '▤', foot: '近 7 天' },
  {
    label: '失败操作',
    value: stats.value?.failures,
    unit: '次',
    tone: 'red',
    icon: '!',
    foot: '累计失败记录',
  },
  {
    label: '活跃操作人',
    value: stats.value?.actors,
    unit: '人',
    tone: 'green',
    icon: '◉',
    foot: '有操作记录的员工',
  },
])
async function load(page = data.value.page) {
  const [items, summary] = await Promise.all([
    read<Page<Audit>>(system + 'logs?' + query({ ...applied.value, page, size: data.value.size })),
    read<NonNullable<typeof stats.value>>(system + 'logs/summary'),
  ])
  data.value = items
  stats.value = summary
}
onMounted(() => run(() => load(1)))
function search(reset = false) {
  if (reset) Object.assign(filters, { keyword: '', area: '', result: '', date: '' })
  applied.value = { ...filters }
  void run(() => load(1))
}
function download() {
  void run(async () => {
    await downloadCsv(system + 'logs/export?' + query(applied.value), '系统操作记录.csv')
    await load()
  }, '日志已导出')
}
</script>
<template>
  <PageTitle
    eyebrow="MODULE 25 · AUDIT LOG"
    description="后台关键操作留痕，支持按操作人、动作、时间、模块与结果检索。"
  /><StatStrip :cards="cards" />
  <section v-if="can('logs.export')" class="panel">
    <div class="toolbar">
      <span class="operations-title">OPERATIONS · 操作区</span><span class="spacer"></span
      ><button class="btn" :disabled="busy" @click="download">⇩ 导出操作日志</button>
    </div>
  </section>
  <section class="panel">
    <form class="filter-panel filter-row" @submit.prevent="search()">
      <label class="field"
        ><span>操作人 / 动作</span><input v-model="filters.keyword" placeholder="请输入操作人或动作" /></label
      ><label class="field"
        ><span>操作模块</span
        ><select v-model="filters.area">
          <option value="">全部模块</option>
          <option
            v-for="m in [
              '登录安全',
              '账号管理',
              '角色授权',
              '菜单管理',
              '系统操作记录',
              '系统管理',
              '访问控制',
              '客户服务',
            ]"
            :key="m"
          >
            {{ m }}
          </option>
        </select></label
      >
      <label class="field"
        ><span>操作结果</span
        ><select v-model="filters.result">
          <option value="">全部结果</option>
          <option value="SUCCESS">成功</option>
          <option value="FAILURE">失败</option>
        </select></label
      ><label class="field"><span>操作日期</span><input v-model="filters.date" type="date" /></label>
      <div class="filter-actions">
        <button class="btn btn-primary" :disabled="busy">查询</button
        ><button type="button" class="btn" @click="search(true)">重置</button>
      </div>
    </form>
  </section>
  <p v-if="error" class="error" role="alert">
    {{ error }} <button class="btn btn-sm" @click="run(() => load())">重试</button>
  </p>
  <p v-if="notice" class="notice" role="status">{{ notice }}</p>
  <section class="panel">
    <div class="panel-heading">
      <div>
        <span class="eyebrow">DATA LIST</span>
        <h2>系统操作记录清单</h2>
      </div>
      <div class="right">
        <span class="count-badge">{{ data.total }} 条记录</span>
      </div>
    </div>
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th
              v-for="h in [
                '序号',
                '日志编号',
                '操作人',
                '角色',
                '操作模块',
                '操作动作',
                'IP 地址',
                '操作时间',
                '结果',
              ]"
              :key="h"
            >
              {{ h }}
            </th>
            <th class="op-cell">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(r, i) in data.items" :key="r.id">
            <td>{{ (data.page - 1) * data.size + i + 1 }}</td>
            <td>#{{ r.id }}</td>
            <td>{{ r.actorName || '—' }}</td>
            <td>{{ r.roles || '—' }}</td>
            <td>{{ r.area }}</td>
            <td>
              <b>{{ r.actionName }}</b>
            </td>
            <td>{{ r.ip || '—' }}</td>
            <td>{{ when(r.occurredAt) }}</td>
            <td>
              <span :class="['chip', r.result === 'SUCCESS' ? 'chip-success' : 'chip-danger']">{{
                r.result === 'SUCCESS' ? '成功' : '失败'
              }}</span>
            </td>
            <td class="op-cell"><button class="op-btn" @click="detail = r">查看</button></td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="!data.items.length && !busy && !error" class="empty-state">暂无符合条件的操作记录</p>
    <Pager v-bind="data" @change="(p) => run(() => load(p))" />
  </section>
  <EditorDialog v-if="detail" title="操作记录详情" @close="detail = undefined"
    ><dl class="facts">
      <template
        v-for="[k, v] in [
          ['日志编号', '#' + detail.id],
          ['操作人', detail.actorName],
          ['角色', detail.roles],
          ['操作模块', detail.area],
          ['操作动作', detail.actionName],
          ['操作对象', detail.target],
          ['结果', detail.result === 'SUCCESS' ? '成功' : '失败'],
          ['时间', when(detail.occurredAt)],
          ['IP 地址', detail.ip],
          ['变更明细', detail.details],
        ]"
        :key="k"
        ><dt>{{ k }}</dt>
        <dd>{{ v || '—' }}</dd></template
      >
    </dl></EditorDialog
  >
</template>
