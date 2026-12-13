<script setup lang="ts">
import { useI18n } from "vue-i18n"
import { useTimeFormat } from "../../composables/useTimeFormat"
import { useModalStore } from "../../stores/modal.store"
import CronForm from "./CronForm.vue"
import type { SnapshotCron, TrackedUser } from "../../types/database"

const { crons, trackedUsers } = defineProps<{
  crons: SnapshotCron[]
  trackedUsers: TrackedUser[]
}>()
const emit = defineEmits<{
  save: [uid: string, interval: number]
  delete: [uid: string]
}>()

const { t } = useI18n()
const { formatRelativeTime, formatIntervalTime } = useTimeFormat()
const modal = useModalStore()

/** Display name for a scheduled profile, falling back to the raw uid if it isn't tracked. */
function nameOf(uid: string): string {
  const owner = trackedUsers.find(candidate => candidate.id === uid)
  return owner?.fullName || owner?.username || uid
}

function describeRun(schedule: SnapshotCron): string {
  const every = t("dashboard.cron.every", { interval: formatIntervalTime(schedule.interval) })
  const last = `${t("dashboard.cron.last_run").toLowerCase()} ${formatRelativeTime(schedule.lastRun || null)}`
  return `${every}, ${last}`
}

function forwardSave(uid: string, interval: number) {
  emit("save", uid, interval)
}

/** Opens the form; pass an existing schedule to edit it, or nothing to create one. */
function showForm(existing?: SnapshotCron) {
  const shared = { trackedUsers, onSave: forwardSave }
  const formProps = existing
    ? { ...shared, editingCron: true, cronUid: existing.uid, cronInterval: existing.interval }
    : { ...shared, editingCron: false }
  modal.openModal(CronForm, formProps)
}

function confirmRemoval(uid: string) {
  const sure = confirm(t("dashboard.cron.confirm_delete"))
  if (sure) emit("delete", uid)
}
</script>

<template>
  <div class="bg-surface p-5 sm:p-6">
    <div class="mb-4 flex items-center justify-between gap-3">
      <h3 class="section-title">{{ t("dashboard.cron.title") }}</h3>
      <button class="btn-primary btn-small" type="button" :disabled="!trackedUsers.length" @click="showForm()">
        + {{ t("dashboard.cron.add") }}
      </button>
    </div>

    <ul v-if="crons.length" class="divide-y divide-line">
      <li
        v-for="schedule in crons"
        :key="schedule.uid"
        class="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
      >
        <div class="flex-1 min-w-0">
          <p class="truncate font-medium">{{ nameOf(schedule.uid) }}</p>
          <p class="text-sm text-muted tabular-nums">{{ describeRun(schedule) }}</p>
          <p
            v-if="schedule.dueSince !== null && schedule.dueSince !== undefined"
            class="mt-1 inline-block rounded-full bg-warn-wash px-2.5 py-0.5 text-xs font-semibold text-warn"
          >
            ⏳ {{ t("dashboard.cron.due_since", { time: formatRelativeTime(schedule.dueSince) }) }}
          </p>
          <p v-if="schedule.lastError" class="mt-1 text-xs text-ebb">
            ⚠️ {{ t(`dashboard.cron.error_categories.${schedule.lastError.category}`) }}: {{ schedule.lastError.message }}
          </p>
        </div>

        <div class="flex shrink-0 gap-2">
          <button class="btn-quiet btn-small" type="button" @click="showForm(schedule)">
            {{ t("dashboard.cron.edit") }}
          </button>
          <button class="btn-quiet btn-small hover:text-ebb" type="button" @click="confirmRemoval(schedule.uid)">
            {{ t("dashboard.cron.delete") }}
          </button>
        </div>
      </li>
    </ul>

    <p v-else class="max-w-prose text-sm text-muted">{{ t("dashboard.cron.empty") }}</p>
  </div>
</template>
