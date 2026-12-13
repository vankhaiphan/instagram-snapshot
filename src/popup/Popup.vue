<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import { ActionType, type ExtensionMessage } from "../constants/actions"
import { useCronValidation } from "../composables/useCronValidation"
import { useAppStore } from "../stores/app.store"
import { database } from "../utils/database"
import { sendMessageToActiveTab, sendMessageToActiveTabWithRetry } from "../utils/browser"
import { createLogger } from "../utils/logger"
import { browser } from "../utils/polyfill"
import type { TrackedUser } from "../types/database"

/** Interval offered when a profile has no schedule yet. */
const FALLBACK_SCHEDULE_HOURS = 24

/** The content script can take a moment to boot, so the uid lookup is retried. */
const UID_LOOKUP_RETRY = { maxRetries: 10, retryDelayMs: 500, timeoutMs: 5000 }

const log = createLogger("Popup")
const { t } = useI18n()
const store = useAppStore()

/** Pulls the profile handle out of an instagram.com profile URL, or null for anything else. */
function handleFromUrl(url: string | undefined): string | null {
  if (!url) return null
  const found = /^https:\/\/www\.instagram\.com\/([^/?#]+)\/?/.exec(url)
  return found ? found[1] : null
}

// The handle comes straight from the tab URL, so it can be shown right away.
// The numeric uid needs a round-trip to the content script and arrives later;
// until then `profileUid` stays null and the snapshot button stays disabled.
const profileHandle = ref<string | null>(null)
const profileUid = ref<string | null>(null)
const record = ref<TrackedUser | null>(null)
const readingTab = ref(true)

async function readActiveTabHandle(): Promise<string | null> {
  try {
    const [active] = await browser.tabs.query({ active: true, currentWindow: true })
    return handleFromUrl(active?.url)
  } catch (error) {
    log.error("Could not inspect the active tab", error)
    return null
  } finally {
    readingTab.value = false
  }
}

async function lookUpUid(handle: string): Promise<void> {
  try {
    const request = { type: ActionType.GET_USER_INFO, payload: handle } satisfies ExtensionMessage
    const reply = await sendMessageToActiveTabWithRetry<string>(request, UID_LOOKUP_RETRY)
    if (!reply.success || !reply.payload) return

    profileUid.value = reply.payload
    record.value = await database.getTrackedUser(reply.payload)
  } catch (error) {
    log.error("Could not look up the uid for this profile", error)
  }
}

onMounted(async () => {
  await store.loadLocks()

  const handle = await readActiveTabHandle()
  if (handle === null) return

  profileHandle.value = handle
  await lookUpUid(handle)
})

const busy = computed(() => profileUid.value !== null && profileUid.value in store.activeLocks)

const snapshotLabel = computed(() => {
  if (busy.value) return t("popup.status.processing")
  return profileUid.value ? t("popup.take_snapshot") : t("popup.status.syncing")
})

const lastSnapshotText = computed(() =>
  record.value?.lastSnapshot ? new Date(record.value.lastSnapshot).toLocaleString() : "",
)

async function startSnapshot() {
  const uid = profileUid.value
  const username = profileHandle.value
  if (!uid || !username) return

  // Another context may already hold the lock for this profile.
  if (!(await store.tryLockUser(uid))) return

  const request = { type: ActionType.TAKE_SNAPSHOT, payload: { uid, username } } satisfies ExtensionMessage
  await sendMessageToActiveTab(request)
}

async function releaseLock() {
  const uid = profileUid.value
  if (uid) await store.unlockUser(uid)
}

function showDashboard() {
  browser.runtime.openOptionsPage()
}

// Scheduling: same validator as the dashboard's form, so both reject the same input.
const scheduleOn = ref(false)
const scheduleHours = ref<number>(FALLBACK_SCHEDULE_HOURS)
const { error: scheduleProblem } = useCronValidation(scheduleHours)

watch(profileUid, async (uid) => {
  if (!uid) return
  await store.loadSnapshotCrons()
  const saved = store.snapshotCrons.find(entry => entry.uid === uid)
  if (!saved) return
  scheduleOn.value = true
  scheduleHours.value = saved.interval
})

async function onScheduleToggled(event: Event) {
  const box = event.target as HTMLInputElement
  const uid = profileUid.value
  if (!uid) return

  if (!box.checked) {
    await store.removeSnapshotCron(uid)
    scheduleOn.value = false
    return
  }

  // Refuse to switch on with an invalid interval: undo the tick instead.
  if (scheduleProblem.value) {
    box.checked = false
    return
  }
  await store.saveSnapshotCron(uid, scheduleHours.value)
  scheduleOn.value = true
}

async function onScheduleHoursChanged() {
  const uid = profileUid.value
  if (uid === null || !scheduleOn.value || scheduleProblem.value) return
  await store.saveSnapshotCron(uid, scheduleHours.value)
}
</script>

<template>
  <div class="w-80 bg-page p-4 text-ink">
    <p class="text-sm font-semibold text-muted">📸 {{ t("popup.title") }}</p>

    <p v-if="readingTab" class="mt-4 text-sm text-muted">{{ t("popup.status.syncing") }}</p>

    <p v-else-if="profileHandle === null" class="mt-4 rounded-xl bg-surface p-4 text-sm text-muted">
      {{ t("popup.no_profile") }}
    </p>

    <template v-else>
      <div class="mt-3 rounded-2xl border border-line bg-surface p-4">
        <p class="truncate text-xl font-bold tracking-tight" :class="{ 'text-muted': !profileUid }">@{{ profileHandle }}</p>

        <div v-if="record" class="mt-1 text-sm text-muted tabular-nums">
          <p>{{ t("popup.snapshot_count", { count: record.snapshotCount }) }}</p>
          <p v-if="lastSnapshotText">{{ t("popup.last_snapshot") }}: {{ lastSnapshotText }}</p>
        </div>
        <p v-else-if="profileUid" class="mt-1 text-sm text-muted">{{ t("popup.never_tracked") }}</p>

        <button class="btn-primary mt-4 w-full py-2.5" type="button" :disabled="!profileUid || busy" @click="startSnapshot">
          {{ snapshotLabel }}
        </button>

        <button
          v-if="busy"
          class="mt-2 w-full text-xs text-muted underline hover:text-ink"
          type="button"
          @click="releaseLock"
        >{{ t("popup.force_unlock") }}</button>
      </div>

      <div v-if="profileUid" class="mt-3 rounded-2xl border border-line bg-surface p-4">
        <label class="flex cursor-pointer items-center justify-between gap-3 text-sm font-medium">
          {{ t("popup.cron.automatic") }}
          <input :checked="scheduleOn" class="h-4 w-4 accent-[var(--wave)]" type="checkbox" @change="onScheduleToggled" />
        </label>

        <div v-if="scheduleOn" class="mt-3 flex items-center justify-between gap-2">
          <label for="cron-interval" class="text-sm text-muted">{{ t("popup.cron.interval") }}</label>
          <input
            id="cron-interval"
            v-model.number="scheduleHours"
            class="field w-20 py-1 text-right tabular-nums"
            type="number"
            min="1"
            max="168"
            @change="onScheduleHoursChanged"
          />
        </div>
        <p v-if="scheduleOn && scheduleProblem" class="mt-1 text-xs text-ebb">{{ scheduleProblem }}</p>
      </div>
    </template>

    <button class="btn-quiet mt-3 w-full" type="button" @click="showDashboard">{{ t("popup.open_dashboard") }}</button>
  </div>
</template>
