<script setup lang="ts">
import { computed, onMounted, ref } from "vue"
import { useI18n } from "vue-i18n"
import { isReportClean, runIntegrityCheck, type UserIntegrityReport } from "../../utils/integrity"
import { createLogger } from "../../utils/logger"
import type { TrackedUser } from "../../types/database"

const { trackedUsers } = defineProps<{ trackedUsers: TrackedUser[] }>()

const log = createLogger("IntegrityPanel")
const { t } = useI18n()

const checking = ref(true)
const results = ref<UserIntegrityReport[]>([])

/** Only the profiles with at least one finding are listed. */
const flagged = computed(() => results.value.filter(entry => !isReportClean(entry)))

async function check(): Promise<void> {
  checking.value = true
  try {
    results.value = await runIntegrityCheck()
  } catch (error) {
    log.error("Could not run the data check", error)
  } finally {
    checking.value = false
  }
}

onMounted(check)

function labelFor(uid: string): string {
  const owner = trackedUsers.find(candidate => candidate.id === uid)
  if (!owner) return uid
  return owner.fullName || owner.username
}
</script>

<template>
  <div class="bg-surface p-5 sm:p-6">
    <div class="mb-2 flex items-center justify-between gap-3">
      <h3 class="section-title">{{ t("dashboard.integrity.title") }}</h3>
      <button class="btn-quiet btn-small" type="button" :disabled="checking" @click="check">
        {{ t("dashboard.integrity.recheck") }}
      </button>
    </div>
    <p class="mb-4 max-w-prose text-sm text-muted">{{ t("dashboard.integrity.description") }}</p>

    <div v-if="checking" class="flex justify-center py-4">
      <div class="h-6 w-6 animate-spin rounded-full border-2 border-line border-t-wave"></div>
    </div>

    <p v-else-if="!results.length" class="text-sm text-muted">{{ t("dashboard.integrity.no_tracked_users") }}</p>

    <ul v-else-if="flagged.length" class="space-y-2">
      <li v-for="entry in flagged" :key="entry.uid" class="rounded-xl bg-warn-wash p-3 text-sm">
        <p class="font-semibold"><span aria-hidden="true">⚠️ </span><span>{{ labelFor(entry.uid) }}</span></p>
        <ul class="mt-1 space-y-0.5 text-xs text-warn">
          <li v-if="!entry.hasCheckpoint">{{ t("dashboard.integrity.no_checkpoint") }}</li>
          <li v-if="entry.brokenChain">{{ t("dashboard.integrity.broken_chain") }}</li>
          <li v-if="entry.duplicateTimestamps.length">
            {{ t("dashboard.integrity.duplicate_timestamps", { count: entry.duplicateTimestamps.length }) }}
          </li>
        </ul>
      </li>
    </ul>

    <p v-else class="pill-flow">✓ {{ t("dashboard.integrity.all_clean", { count: results.length }) }}</p>
  </div>
</template>
