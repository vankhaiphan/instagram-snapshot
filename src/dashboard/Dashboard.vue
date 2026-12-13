<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import { useAppStore } from "../stores/app.store"
import { createLogger } from "../utils/logger"
import { database } from "../utils/database"
import { summarizeSide, type SideSummary } from "../utils/historySummary"
import type { TrackedUser } from "../types/database"
import StatsCard from "./components/StatsCard.vue"
import UserCard from "./components/UserCard.vue"
import Pagination from "./components/Pagination.vue"
import ScheduledSnapshots from "./components/ScheduledSnapshots.vue"
import BackupPanel from "./components/BackupPanel.vue"
import IntegrityPanel from "./components/IntegrityPanel.vue"
import Modal from "../shared-components/Modal.vue"
import UserDetails from "./UserDetails.vue"

/** How many profile rows fit on one page of the list. */
const PAGE_SIZE = 8

const log = createLogger("Dashboard")
const { t } = useI18n()
const store = useAppStore()

// null while the list is on screen; a uid while that profile's detail page is open.
const openedUid = ref<string | null>(null)
const page = ref(1)
const failure = ref<string | null>(null)
// Changing this remounts the integrity panel, so a restore gets checked afresh.
const integrityRun = ref(0)
const followerDigest = ref<Record<string, SideSummary>>({})

async function digestFollowers(users: TrackedUser[]): Promise<Record<string, SideSummary>> {
  const digest: Record<string, SideSummary> = {}
  await Promise.all(users.map(async ({ id }) => {
    const history = await database.getSnapshotHistory(id, true)
    digest[id] = summarizeSide(history)
  }))
  return digest
}

watch(() => store.trackedUsers, async (users) => {
  followerDigest.value = await digestFollowers(users)
}, { immediate: true })

async function refresh() {
  failure.value = null
  try {
    await Promise.all([store.loadTrackedUsers(), store.loadSnapshotCrons(), store.loadStorageMetadata()])
  } catch (error) {
    log.error("Could not load the dashboard", error)
    failure.value = t("dashboard.main.load_error")
  }
}

onMounted(refresh)

const pageCount = computed(() => Math.max(1, Math.ceil(store.trackedUsers.length / PAGE_SIZE)))
const visibleUsers = computed(() => {
  const offset = PAGE_SIZE * (page.value - 1)
  return store.trackedUsers.slice(offset, offset + PAGE_SIZE)
})
const snapshotTotal = computed(() => {
  let total = 0
  for (const entry of store.trackedUsers) total += entry.snapshotCount
  return total
})
const showEmptyState = computed(() => store.trackedUsersLoaded && store.trackedUsers.length === 0)

function showDetails(uid: string) {
  openedUid.value = uid
}

function showList() {
  openedUid.value = null
}

function visitInstagram(username: string) {
  window.open(`https://www.instagram.com/${username}/`, "_blank", "noopener")
}

async function forgetUser(uid: string) {
  const sure = confirm(t("dashboard.main.confirm_delete_user"))
  if (!sure) return
  await store.deleteTrackedUser(uid)
  // Removing the last row of the last page would leave us on an empty page.
  page.value = Math.min(page.value, pageCount.value)
}

async function storeSchedule(uid: string, interval: number) {
  await store.saveSnapshotCron(uid, interval)
}

async function dropSchedule(uid: string) {
  await store.removeSnapshotCron(uid)
}

async function afterRestore() {
  await refresh()
  integrityRun.value += 1
}
</script>

<template>
  <div class="min-h-screen bg-page text-ink">
    <div class="mx-auto max-w-4xl px-5 py-8 sm:px-8 sm:py-10">
      <header v-if="openedUid === null" class="mb-8 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <p class="text-sm font-semibold text-muted">📸 InstagramSnapshot</p>
          <h1 class="mt-1 text-3xl font-bold tracking-tight">{{ t("dashboard.main.title") }}</h1>
        </div>
        <StatsCard
          :storage-used-bytes="store.storageMetadata?.usage ?? 0"
          :total-snapshots="snapshotTotal"
          :tracked-user-count="store.trackedUsers.length"
        />
      </header>

      <main>
        <UserDetails v-if="openedUid !== null" :user-id="openedUid" @back="showList" />

        <template v-else>
          <p v-if="failure" class="mb-4 rounded-xl bg-ebb-wash px-4 py-3 text-sm text-ebb">{{ failure }}</p>

          <div v-if="showEmptyState" class="rounded-2xl border border-dashed border-line px-6 py-14 text-center">
            <p aria-hidden="true" class="text-4xl">🌊</p>
            <p class="mx-auto mt-3 max-w-md text-muted">{{ t("dashboard.main.no_tracked_users") }}</p>
          </div>

          <template v-else>
            <ul class="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
              <UserCard
                v-for="entry in visibleUsers"
                :key="entry.id"
                :followers="followerDigest[entry.id] ?? null"
                :user="entry"
                @delete="forgetUser"
                @open-profile="visitInstagram"
                @view-details="showDetails"
              />
            </ul>
            <Pagination v-model:current-page="page" :total-pages="pageCount" />
          </template>

          <section class="mt-12">
            <h2 class="mb-4 text-lg font-bold tracking-tight">{{ t("dashboard.main.settings_title") }}</h2>
            <div class="grid gap-px overflow-hidden rounded-2xl border border-line bg-line lg:grid-cols-2">
              <ScheduledSnapshots
                :crons="store.snapshotCrons"
                :tracked-users="store.trackedUsers"
                class="lg:col-span-2"
                @delete="dropSchedule"
                @save="storeSchedule"
              />
              <BackupPanel @restored="afterRestore" />
              <IntegrityPanel :key="integrityRun" :tracked-users="store.trackedUsers" />
            </div>
          </section>
        </template>
      </main>
    </div>

    <Modal />
  </div>
</template>
