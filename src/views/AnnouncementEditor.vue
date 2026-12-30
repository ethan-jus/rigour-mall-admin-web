<script setup lang="ts">
import BusinessDate from '../components/BusinessDate.vue'
import { computed, ref } from 'vue'
import { validateRequired } from '../fieldValidation'
import { ApiError } from '../api/http'
import type { AnnouncementRow } from '../api/announcements'
import type { NoticeLabels } from '../api/homeContentDisplay'
import { formatCatalogTime } from '../api/catalogTime'
import { createAnnouncement, updateAnnouncement } from '../api/announcements'
import EditorDialog from '../components/EditorDialog.vue'
import HomeContentPhone from '../components/HomeContentPhone.vue'
import { hasGlobalPermission as can } from '../router'
import { useTask } from '../task'
import { wordCount } from './bannerContent'
import {
  noticeContentLimit, noticeDraft, noticeTitleLimit, returnsToDraft, toAnnouncementConfig,
} from './announcementContent'
import { createUuidKey } from './requestKey'

const props = defineProps<{
  detail?: AnnouncementRow
  readonly?: boolean
  labels: NoticeLabels
}>()
const emit = defineEmits<{ close: []; saved: [] }>()
const { busy, run } = useTask()
const fields = ref<HTMLFieldSetElement>()
const draft = ref(noticeDraft(props.detail))
const requestKey = createUuidKey()
const locked = ref(false)
const canSave = computed(() => !props.readonly && can('banners') &&
  can(props.detail ? 'banners.notice.edit' : 'banners.notice.create'))
const previewNotice = computed(() => ({ title: draft.value.title.trim(), content: draft.value.content }))

function save() {
  if (!canSave.value || busy.value || locked.value) return
  if (!fields.value || !validateRequired(fields.value)) return
  run(async () => {
    const config = toAnnouncementConfig(draft.value)
    try {
      if (props.detail) await updateAnnouncement(props.detail, config)
      else await createAnnouncement(config, requestKey)
    } catch (cause) {
      if (!(cause instanceof ApiError) || cause.status >= 500 || cause.status === 408) {
        locked.value = true
        throw new Error(`${cause instanceof Error ? cause.message : '网络异常'}。请关闭后刷新列表，先核对保存结果。`)
      }
      if (cause.status === 409 || cause.status === 404) {
        locked.value = true
        throw new Error(`${cause.message}。请关闭后刷新列表，再重新编辑。`)
      }
      throw cause
    }
    emit('saved')
  })
}
</script>

<template>
  <EditorDialog
    size="lg" :title="readonly ? '查看公告' : detail ? '编辑公告' : '新增公告'"
    :description="readonly ? '查看当前保存的公告及首页展示效果' : '请确认公告标题、正文及展示排期。'"
    @close="!busy && emit('close')"
  >
    <div class="layout">
      <fieldset ref="fields" class="form-stack" :disabled="readonly || busy || locked">
        <div v-if="detail" class="field">
          <span>管理状态</span>
          <strong>
            {{ labels.statuses[detail.status] || detail.status }}
            · {{ labels.phases[detail.displayPhase] || detail.displayPhase }}
          </strong>
          <small>
            首次发布 {{ detail.firstPublishedAt ? formatCatalogTime(detail.firstPublishedAt) : '尚未发布' }}
            · 更新于 {{ formatCatalogTime(detail.updatedAt) }} · 员工 ID {{ detail.updatedBy || '—' }}
          </small>
        </div>
        <label class="field">
          <span>公告标题 * <small>{{ wordCount(draft.title) }} / {{ noticeTitleLimit }}</small></span>
          <input v-model="draft.title" maxlength="100" placeholder="输入公告标题" required />
        </label>
        <label class="field">
          <span>公告正文 * <small>{{ wordCount(draft.content) }} / {{ noticeContentLimit }}</small></span>
          <textarea v-model="draft.content" rows="10" required placeholder="输入公告正文、规则和注意事项" />
          <small v-if="!readonly">空行分段。行首用 #、##、### 加空格设置标题，用 - 或 * 加空格创建列表；不支持 HTML 或链接。</small>
        </label>
        <div class="schedule">
          <label class="field">
            <span>展示开始 *</span>
            <BusinessDate v-model="draft.startAt" type="datetime" required />
          </label>
          <label class="field">
            <span>展示结束 *</span>
            <BusinessDate v-model="draft.endAt" type="datetime" required />
          </label>
        </div>
        <small class="muted">时间按上海时区录入，开始即展示，截止即移除；到期自动隐藏，不改发布状态。</small>
        <p v-if="detail && returnsToDraft(detail) && !readonly" class="notice">
          当前公告已{{ labels.statuses[detail.status] || detail.status }}。保存后公告将回到草稿并下线，需重新发布才会上线。
        </p>
      </fieldset>
      <aside>
        <h3>{{ readonly ? '手机预览' : '实时预览' }}</h3>
        <HomeContentPhone :preview-notice="previewNotice" />
        <p class="muted">预览仅展示公告条与正文，实际展示以排期为准。</p>
      </aside>
    </div>
    <template #footer>
      <button class="btn" :disabled="busy" @click="emit('close')">{{ readonly || locked ? '关闭' : '取消' }}</button>
      <button v-if="canSave" class="btn btn-primary" :disabled="busy || locked" @click="save">
        {{ busy ? '保存中…' : detail ? '保存修改' : '保存公告' }}
      </button>
    </template>
  </EditorDialog>
</template>

<style scoped>
.layout { display: grid; grid-template-columns: minmax(0, 1fr) 340px; align-items: start; gap: 30px; }
fieldset { border: 0; min-width: 0; padding: 0; }
.field, .field input, .field select { min-width: 0; }
.field strong { overflow-wrap: anywhere; }
.field > span small { float: right; }
.schedule { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
aside { position: sticky; top: 0; text-align: center; background: var(--surface-2); border-radius: 18px; padding: 18px 10px; }
aside h3 { margin: 0 0 12px; font-size: 14px; }
aside p { margin: 16px 0 0; font-size: 11px; }
@media (max-width: 740px) {
  .layout, .schedule { grid-template-columns: minmax(0, 1fr); }
  aside { position: static; }
}
</style>
