<script setup lang="ts">
import { computed, ref } from "vue"
import { useI18n } from "vue-i18n"
import { useCronValidation } from "../../composables/useCronValidation"
import type { TrackedUser } from "../../types/database"

const props = withDefaults(
  defineProps<{
    /** Pre-selected profile (always set when editing). */
    cronUid?: string | null
    /** Starting interval in hours. */
    cronInterval?: number
    /** Editing an existing schedule: the profile is fixed and the picker is hidden. */
    editingCron?: boolean
    trackedUsers: TrackedUser[]
    /** Called with the chosen profile and interval when the form is submitted. */
    onSave: (uid: string, interval: number) => void
  }>(),
  { cronUid: null, cronInterval: 24, editingCron: false },
)
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()

const chosenUid = ref<string | null>(props.cronUid)
const hours = ref<number>(props.cronInterval)
const { error: hoursProblem, isValid: hoursOk } = useCronValidation(hours)

const fixedUserLabel = computed(() => {
  const match = props.trackedUsers.find(candidate => candidate.id === chosenUid.value)
  return match?.fullName || match?.username
})
const heading = computed(() => (props.editingCron ? t("dashboard.cron.edit_title") : t("dashboard.cron.add_title")))
const submittable = computed(() => chosenUid.value != null && hoursOk.value)

function cancel() {
  emit("close")
}

function submit() {
  const uid = chosenUid.value
  if (uid == null || !submittable.value) return
  props.onSave(uid, hours.value)
  cancel()
}

function optionLabel(entry: TrackedUser): string {
  return `${entry.fullName || entry.username} (@${entry.username})`
}
</script>

<template>
  <div>
    <h3 class="mb-5 text-lg font-bold tracking-tight">{{ heading }}</h3>

    <div class="space-y-4">
      <div v-if="editingCron" class="text-sm font-medium">{{ fixedUserLabel }}</div>
      <div v-else>
        <label class="mb-1 block text-sm font-medium text-muted">{{ t("dashboard.cron.select_user") }}</label>
        <select v-model="chosenUid" class="field w-full">
          <option disabled :value="null">{{ t("dashboard.cron.select_user") }}</option>
          <option v-for="entry in trackedUsers" :key="entry.id" :value="entry.id">{{ optionLabel(entry) }}</option>
        </select>
      </div>

      <div>
        <label class="mb-1 block text-sm font-medium text-muted">{{ t("dashboard.cron.interval") }}</label>
        <input v-model.number="hours" class="field w-full" max="168" min="1" type="number" />
        <p v-if="hoursProblem" class="mt-1 text-xs text-ebb">{{ hoursProblem }}</p>
      </div>
    </div>

    <div class="mt-6 flex gap-3">
      <button class="btn-quiet flex-1" type="button" @click="cancel">{{ t("dashboard.cron.cancel") }}</button>
      <button class="btn-primary flex-1" type="button" :disabled="!submittable" @click="submit">
        {{ t("dashboard.cron.save") }}
      </button>
    </div>
  </div>
</template>
