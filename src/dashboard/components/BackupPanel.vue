<script setup lang="ts">
import { onMounted, ref, useTemplateRef } from "vue"
import { useI18n } from "vue-i18n"
import { buildBackup, importBackupWithSafetyNet, serializeBackup } from "../../utils/backup"
import {
  DEFAULT_AUTO_BACKUP_INTERVAL_HOURS,
  MAX_AUTO_BACKUP_INTERVAL_HOURS,
  MIN_AUTO_BACKUP_INTERVAL_HOURS,
  getAutoBackupConfig,
  setAutoBackupConfig,
  syncAutoBackupAlarm,
} from "../../utils/autoBackup"
import { createLogger } from "../../utils/logger"

const emit = defineEmits<{ restored: [] }>()

const log = createLogger("BackupPanel")
const { t } = useI18n()

const picker = useTemplateRef<HTMLInputElement>("picker")

const savingFile = ref(false)
const readingFile = ref(false)
const restoreFailure = ref<string | null>(null)
const restoreDone = ref(false)

const autoOn = ref(false)
const autoHours = ref(DEFAULT_AUTO_BACKUP_INTERVAL_HOURS)
const autoBusy = ref(false)

async function readAutoSettings(): Promise<void> {
  const { enabled, intervalHours } = await getAutoBackupConfig()
  autoOn.value = enabled
  autoHours.value = intervalHours
}

onMounted(readAutoSettings)

/** e.g. "instagram-snapshot-backup-2026-01-02T03-04-05-678Z.json" */
function fileNameFor(kind: string): string {
  const safeStamp = new Date().toISOString().replace(/[:.]/g, "-")
  return `${kind}-${safeStamp}.json`
}

/** Hands a JSON string to the browser as a file download. */
function saveAsFile(contents: string, name: string): void {
  const href = URL.createObjectURL(new Blob([contents], { type: "application/json" }))
  const link = Object.assign(document.createElement("a"), { href, download: name })
  document.body.append(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(href)
}

async function exportAll(): Promise<void> {
  savingFile.value = true
  try {
    const snapshot = await buildBackup()
    saveAsFile(serializeBackup(snapshot), fileNameFor("instagram-snapshot-backup"))
  } catch (error) {
    log.error("Could not export a backup", error)
  } finally {
    savingFile.value = false
  }
}

function choose(): void {
  picker.value?.click()
}

// A restored v2 backup carries the auto-backup settings with it, so the alarm
// and the toggle below have to catch up. The data is already in place by now,
// which is why a problem here is only logged and the import still counts as done.
async function followRestoredSettings(): Promise<void> {
  try {
    await syncAutoBackupAlarm()
    await readAutoSettings()
  } catch (error) {
    log.error("Could not apply the auto-backup settings from the restored file", error)
  }
}

async function restoreFrom(event: Event): Promise<void> {
  const chosen = (event.target as HTMLInputElement).files?.[0]
  if (!chosen) return

  readingFile.value = true
  restoreDone.value = false
  restoreFailure.value = null

  try {
    const raw = await chosen.text()
    // Before overwriting anything, the current data is offered as a download.
    await importBackupWithSafetyNet(raw, (previous) => {
      saveAsFile(serializeBackup(previous), fileNameFor("instagram-snapshot-before-import"))
    })
    restoreDone.value = true
    emit("restored")
    await followRestoredSettings()
  } catch (error) {
    log.error("Could not import the backup", error)
    restoreFailure.value = error instanceof Error ? error.message : String(error)
  } finally {
    readingFile.value = false
    // Clear the picker so choosing the same file again still fires `change`.
    if (picker.value) picker.value.value = ""
  }
}

async function persistAuto(enabled: boolean): Promise<void> {
  autoBusy.value = true
  try {
    await setAutoBackupConfig({ enabled, intervalHours: autoHours.value })
  } finally {
    autoBusy.value = false
  }
}

async function onAutoToggled(event: Event): Promise<void> {
  const wanted = (event.target as HTMLInputElement).checked
  await persistAuto(wanted)
  autoOn.value = wanted
}

async function onAutoHoursChanged(): Promise<void> {
  if (autoOn.value) await persistAuto(true)
}
</script>

<template>
  <div class="bg-surface p-5 sm:p-6">
    <h3 class="section-title mb-2">{{ t("dashboard.backup.title") }}</h3>
    <p class="mb-4 max-w-prose text-sm text-muted">{{ t("dashboard.backup.description") }}</p>

    <div class="mb-4 flex flex-wrap gap-2">
      <button class="btn-primary" type="button" :disabled="savingFile" @click="exportAll">
        {{ t(savingFile ? "dashboard.backup.exporting" : "dashboard.backup.export") }}
      </button>
      <button class="btn-quiet" type="button" :disabled="readingFile" @click="choose">
        {{ t(readingFile ? "dashboard.backup.importing" : "dashboard.backup.import") }}
      </button>
      <input ref="picker" accept="application/json" class="hidden" type="file" @change="restoreFrom" />
    </div>

    <p v-if="restoreDone" class="pill-flow mb-3">✓ {{ t("dashboard.backup.import_success") }}</p>
    <p v-if="restoreFailure" class="mb-3 rounded-xl bg-ebb-wash px-3 py-2 text-sm text-ebb">
      {{ t("dashboard.backup.import_error", { message: restoreFailure }) }}
    </p>

    <div class="border-t border-line pt-4">
      <label class="flex cursor-pointer items-center justify-between gap-3 text-sm font-medium">
        {{ t("dashboard.backup.auto_backup") }}
        <input
          :checked="autoOn"
          :disabled="autoBusy"
          class="h-4 w-4 accent-[var(--wave)]"
          type="checkbox"
          @change="onAutoToggled"
        />
      </label>

      <div v-if="autoOn" class="mt-3 flex items-center justify-between gap-2">
        <label for="auto-backup-interval" class="text-sm text-muted">{{ t("dashboard.backup.auto_backup_interval") }}</label>
        <input
          id="auto-backup-interval"
          v-model.number="autoHours"
          :max="MAX_AUTO_BACKUP_INTERVAL_HOURS"
          :min="MIN_AUTO_BACKUP_INTERVAL_HOURS"
          class="field w-20 py-1 text-right tabular-nums"
          type="number"
          @change="onAutoHoursChanged"
        />
      </div>
      <p class="mt-2 text-xs text-muted">{{ t("dashboard.backup.auto_backup_hint") }}</p>
    </div>
  </div>
</template>
