<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref } from "vue"
import { useI18n } from "vue-i18n"
import { database } from "../utils/database"
import { createLogger } from "../utils/logger"
import UserDetailsHeader from "./components/UserDetailsHeader.vue"
import UserStatsGrid from "./components/UserStatsGrid.vue"
import SnapshotHistory from "./components/SnapshotHistory.vue"
import type { HistoryEntry, ProfileCounts, UserMetadata } from "../types/database"
import type { CombinedHistoryEntry, DiffCounts } from "../types/etc"

// The chart pulls in ECharts, which is heavy; loading it on demand keeps it in a
// separate chunk that is only fetched once a chart is actually shown.
const UserActivityChart = defineAsyncComponent(() => import("./components/UserActivityChart.vue"))

const TABS = ["overview", "followers", "following"] as const
type DetailTab = (typeof TABS)[number]

const props = defineProps<{ userId: string }>()
const emit = defineEmits<{ back: [] }>()

const log = createLogger("UserDetails")
const { t } = useI18n()

const busy = ref(true)
const profile = ref<UserMetadata | null>(null)
const snapshotTotal = ref(0)
const latestAt = ref<number | null>(null)
const followerTotal = ref(0)
const followingTotal = ref(0)
/** Instagram's own counts, from the newest snapshot that recorded them. */
const profileCounts = ref<ProfileCounts | null>(null)
const tab = ref<DetailTab>("overview")
const chartVisible = ref(false)
const timeline = ref<CombinedHistoryEntry[]>([])

/** SnapshotHistory filters by list side; the overview tab shows both. */
const historyMode = computed<"both" | "followers" | "following">(() => (tab.value === "overview" ? "both" : tab.value))

function countsOf(item: HistoryEntry): DiffCounts {
  return { addedCount: item.addedCount, removedCount: item.removedCount, totalCount: item.totalCount }
}

/**
 * Joins the per-list histories into one row per snapshot timestamp. A side with
 * no entry for a timestamp shows zero changes. Rows come out newest first,
 * which SnapshotHistory relies on when it previews a delete cascade.
 */
function mergeHistories(followerItems: HistoryEntry[], followingItems: HistoryEntry[]): CombinedHistoryEntry[] {
  const rows = new Map<number, CombinedHistoryEntry>()

  const rowFor = (item: HistoryEntry): CombinedHistoryEntry => {
    let row = rows.get(item.timestamp)
    if (row === undefined) {
      row = {
        timestamp: item.timestamp,
        isCheckpoint: item.isCheckpoint,
        followers: { addedCount: 0, removedCount: 0 },
        following: { addedCount: 0, removedCount: 0 },
      }
      rows.set(item.timestamp, row)
    }
    return row
  }

  followerItems.forEach((item) => {
    rowFor(item).followers = countsOf(item)
  })
  followingItems.forEach((item) => {
    rowFor(item).following = countsOf(item)
  })

  return [...rows.values()].sort((left, right) => right.timestamp - left.timestamp)
}

async function refresh(): Promise<void> {
  busy.value = true
  try {
    const uid = props.userId
    profile.value = (await database.userMetadata.get(uid)) ?? null

    const stored = await database.snapshots.where("belongToId").equals(uid).toArray()
    snapshotTotal.value = stored.length
    let newest: number | null = null
    let counted: { timestamp: number, counts: ProfileCounts } | null = null
    for (const snap of stored) {
      if (newest === null || snap.timestamp > newest) newest = snap.timestamp
      if (snap.profileCounts && (counted === null || snap.timestamp > counted.timestamp)) {
        counted = { timestamp: snap.timestamp, counts: snap.profileCounts }
      }
    }
    latestAt.value = newest
    profileCounts.value = counted?.counts ?? null

    const [followerItems, followingItems] = await Promise.all([
      database.getSnapshotHistory(uid, true),
      database.getSnapshotHistory(uid, false),
    ])
    timeline.value = mergeHistories(followerItems, followingItems)

    if (stored.length === 0) return
    const [followerIds, followingIds] = await Promise.all([
      database.getFullList(uid, undefined, true),
      database.getFullList(uid, undefined, false),
    ])
    followerTotal.value = followerIds.size
    followingTotal.value = followingIds.size
  } catch (err) {
    log.error("Failed to load user details", err)
  } finally {
    busy.value = false
  }
}

function visitInstagram(): void {
  const handle = profile.value?.username
  if (handle) window.open(`https://www.instagram.com/${handle}/`, "_blank", "noopener")
}

onMounted(refresh)
</script>

<template>
  <div>
    <div v-if="busy" class="flex justify-center py-16">
      <div class="h-10 w-10 animate-spin rounded-full border-2 border-line border-t-wave"></div>
    </div>

    <div v-else-if="profile">
      <UserDetailsHeader :user-info="profile" @back="emit('back')" @open-profile="visitInstagram" />

      <UserStatsGrid
        :current-followers-count="followerTotal"
        :current-following-count="followingTotal"
        :profile-counts="profileCounts"
        :total-snapshots="snapshotTotal"
        :last-snapshot="latestAt"
      />

      <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" class="inline-flex rounded-full bg-sunken p-1">
          <button
            v-for="option in TABS"
            :key="option"
            role="tab"
            type="button"
            class="rounded-full px-4 py-1.5 text-sm font-semibold transition-colors"
            :class="tab === option ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'"
            :aria-selected="tab === option"
            @click="tab = option"
          >
            {{ t(`dashboard.details.tabs.${option}`) }}
          </button>
        </div>
        <button type="button" class="btn-quiet btn-small" :aria-pressed="chartVisible" @click="chartVisible = !chartVisible">
          {{ t(chartVisible ? "dashboard.details.hide_chart" : "dashboard.details.show_chart") }}
        </button>
      </div>

      <div v-if="chartVisible && timeline.length > 0" class="mb-6 rounded-2xl border border-line bg-surface p-4">
        <UserActivityChart :mode="tab" :timeline="timeline" />
      </div>

      <SnapshotHistory :user-id="userId" :mode="historyMode" :entries="timeline" @snapshot-deleted="refresh" />
    </div>

    <p v-else class="rounded-xl bg-ebb-wash px-4 py-3 text-ebb">
      {{ t("dashboard.details.failed_to_load") }}
    </p>
  </div>
</template>
