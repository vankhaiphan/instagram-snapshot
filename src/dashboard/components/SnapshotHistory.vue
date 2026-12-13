<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from "vue"
import { useI18n } from "vue-i18n"
import { database } from "../../utils/database"
import { createLogger } from "../../utils/logger"
import { LRUCache } from "../../utils/lru-cache"
import { useTimeFormat } from "../../composables/useTimeFormat"
import { useModalStore } from "../../stores/modal.store"
import UserChangesList from "./UserChangesList.vue"
import AnalysisContent from "./AnalysisContent.vue"
import type { CombinedHistoryEntry, DiffCounts } from "../../types/etc"
import type { UserMetadata } from "../../types/database"

type Side = "followers" | "following"

/** How many expanded rows keep their loaded people lists around before the oldest is dropped. */
const DETAIL_CACHE_LIMIT = 50

interface PeopleDelta {
  added: string[]
  removed: string[]
}

interface RowDetail {
  followers: PeopleDelta
  following: PeopleDelta
  userMap: Record<string, UserMetadata>
}

const props = withDefaults(
  defineProps<{
    entries: CombinedHistoryEntry[]
    userId: string
    mode?: "both" | Side
    title?: string
  }>(),
  { mode: "both" },
)
const emit = defineEmits<{ snapshotDeleted: [] }>()

const log = createLogger("SnapshotHistory")
const { t } = useI18n()
const { formatDay, formatClock, formatRelativeTime } = useTimeFormat()
const modals = useModalStore()

// Open rows and rows whose details are in flight. Each change swaps in a new
// Set so the shallow ref notices it.
const openRows = shallowRef<ReadonlySet<number>>(new Set())
const fetching = shallowRef<ReadonlySet<number>>(new Set())

// The LRU itself isn't reactive; bumping this counter tells the template to re-read it.
const details = new LRUCache<number, RowDetail>(DETAIL_CACHE_LIMIT)
const detailsRevision = ref(0)

// The row whose delete button is under the pointer (or focused), if any.
const deleteTarget = ref<number | null>(null)

function withMember(set: ReadonlySet<number>, value: number): Set<number> {
  return new Set(set).add(value)
}

function withoutMember(set: ReadonlySet<number>, value: number): Set<number> {
  const copy = new Set(set)
  copy.delete(value)
  return copy
}

const heading = computed(() => {
  if (props.title) return props.title
  switch (props.mode) {
    case "followers":
      return t("dashboard.details.history.followers_changes")
    case "following":
      return t("dashboard.details.history.following_changes")
    default:
      return t("dashboard.details.history.snapshot_timeline")
  }
})

function sideVisible(side: Side): boolean {
  return props.mode === side || props.mode === "both"
}

const PANELS = [
  { side: "followers", change: "added", label: "dashboard.details.changes.new_followers", tone: "green" },
  { side: "followers", change: "removed", label: "dashboard.details.changes.followers_gone", tone: "red" },
  { side: "following", change: "added", label: "dashboard.details.changes.new_following", tone: "green" },
  { side: "following", change: "removed", label: "dashboard.details.changes.following_gone", tone: "red" },
] as const

const visiblePanels = computed(() => PANELS.filter(panel => sideVisible(panel.side)))

function detailOf(timestamp: number): RowDetail | undefined {
  void detailsRevision.value
  return details.get(timestamp)
}

function lookupSnapshot(timestamp: number) {
  return database.snapshots.where("[belongToId+timestamp]").equals([props.userId, timestamp]).first()
}

async function fetchDetail(timestamp: number): Promise<void> {
  fetching.value = withMember(fetching.value, timestamp)
  try {
    const row = await lookupSnapshot(timestamp)
    if (row) {
      const people = await database.userMetadata.toArray()
      details.set(timestamp, {
        followers: { added: row.followers.add, removed: row.followers.rem },
        following: { added: row.following.add, removed: row.following.rem },
        userMap: Object.fromEntries(people.map(person => [person.id, person])),
      })
      detailsRevision.value++
    }
  } catch (err) {
    log.error("Failed to load snapshot details", err)
  } finally {
    fetching.value = withoutMember(fetching.value, timestamp)
  }
}

async function onRowClick(timestamp: number): Promise<void> {
  const wasOpen = openRows.value.has(timestamp)
  openRows.value = wasOpen ? withoutMember(openRows.value, timestamp) : withMember(openRows.value, timestamp)
  if (!wasOpen && !details.has(timestamp)) await fetchDetail(timestamp)
}

/**
 * The timestamps that `database.deleteSnapshot` removes when asked to delete
 * `timestamp`: the row itself plus every later delta built on it, up to (not
 * including) the next checkpoint. `entries` arrive newest first, so "later in
 * time" means the rows above the target in the list.
 */
function cascadeOf(timestamp: number): number[] {
  const position = props.entries.findIndex(entry => entry.timestamp === timestamp)
  if (position < 0) return [timestamp]

  const laterRows = props.entries.slice(0, position).reverse()
  const nextCheckpoint = laterRows.findIndex(entry => entry.isCheckpoint)
  const dependents = nextCheckpoint < 0 ? laterRows : laterRows.slice(0, nextCheckpoint)
  return [timestamp, ...dependents.map(entry => entry.timestamp)]
}

function dependentCount(timestamp: number): number {
  return cascadeOf(timestamp).length - 1
}

const previewedForDeletion = computed<ReadonlySet<number>>(() =>
  deleteTarget.value === null ? new Set() : new Set(cascadeOf(deleteTarget.value)),
)

function markedForDeletion(timestamp: number): boolean {
  return previewedForDeletion.value.has(timestamp)
}

async function onDeleteClick(timestamp: number): Promise<void> {
  const extra = dependentCount(timestamp)
  const question = extra > 0
    ? t("dashboard.details.history.confirm_delete_multiple", { count: extra })
    : t("dashboard.details.history.confirm_delete_single")
  if (!confirm(question)) return

  try {
    const row = await lookupSnapshot(timestamp)
    if (row?.id == null) return
    await database.deleteSnapshot(row.id)
    log.info(`Removed the snapshot taken at ${timestamp} together with ${extra} later delta(s)`)
    emit("snapshotDeleted")
  } catch (err) {
    log.error("Failed to delete snapshot", err)
    alert(t("dashboard.details.history.delete_error"))
  }
}

function openAnalysis(timestamp: number): void {
  modals.openModal(AnalysisContent, { userId: props.userId, timestamp })
}

/** The diff counts this view cares about, given the current `mode`. */
function relevantSides(entry: CombinedHistoryEntry): DiffCounts[] {
  if (props.mode === "both") return [entry.followers, entry.following]
  return [entry[props.mode]]
}

function hasNoChanges(side: DiffCounts): boolean {
  return side.addedCount + side.removedCount === 0
}

/** A delta row where nothing happened on the sides being shown. Checkpoints are never quiet. */
function quietRow(entry: CombinedHistoryEntry): boolean {
  return !entry.isCheckpoint && relevantSides(entry).every(hasNoChanges)
}

type DotTone = "count" | "mixed" | "flow" | "ebb" | "quiet"

const DOT_STYLE: Record<DotTone, string> = {
  count: "bg-ink",
  mixed: "bg-[linear-gradient(90deg,var(--flow)_50%,var(--ebb)_50%)]",
  flow: "bg-flow",
  ebb: "bg-ebb",
  quiet: "border-2 border-line bg-surface",
}

/**
 * Timeline dot color. In "both" mode the dot only reflects followers: following
 * changes are the profile's own actions, not people coming or going.
 */
function dotTone(entry: CombinedHistoryEntry): DotTone {
  if (entry.isCheckpoint) return "count"
  const side = props.mode === "both" ? entry.followers : entry[props.mode]
  const came = side.addedCount > 0
  const left = side.removedCount > 0
  if (came && left) return "mixed"
  if (came) return "flow"
  if (left) return "ebb"
  return "quiet"
}

/** Text for a checkpoint row; the oldest row (last in the list) is labelled as the first snapshot. */
function checkpointLabel(entry: CombinedHistoryEntry, index: number): string {
  const oldest = index === props.entries.length - 1
  if (props.mode !== "both") {
    const key = oldest ? "dashboard.details.history.first_snapshot_single" : "dashboard.details.history.full_count_single"
    return t(key, { count: entry[props.mode].totalCount ?? 0 })
  }
  const key = oldest ? "dashboard.details.history.first_snapshot" : "dashboard.details.history.full_count"
  return t(key, { followers: entry.followers.totalCount ?? 0, following: entry.following.totalCount ?? 0 })
}

// Drop the cached people lists with the component rather than waiting on GC of the closure.
onBeforeUnmount(() => details.clear())
</script>

<template>
  <section>
    <h2 class="mb-3 text-lg font-bold tracking-tight">{{ heading }}</h2>

    <ol class="overflow-hidden rounded-2xl border border-line bg-surface">
      <li
        v-for="(entry, index) in entries"
        :key="entry.timestamp"
        class="border-b border-line transition-colors last:border-b-0"
        :class="markedForDeletion(entry.timestamp) ? 'bg-ebb-wash' : ''"
        :data-testid="`snapshot-row-${entry.timestamp}`"
        :data-affected="markedForDeletion(entry.timestamp)"
      >
        <div
          class="grid cursor-pointer grid-cols-[4.5rem_1.25rem_1fr_auto] items-center gap-x-3 px-4 py-3 hover:bg-sunken sm:grid-cols-[5.5rem_1.25rem_1fr_auto] sm:px-5"
          :aria-expanded="openRows.has(entry.timestamp)"
          @click="onRowClick(entry.timestamp)"
        >
          <div :class="quietRow(entry) ? 'opacity-60' : ''" :title="formatRelativeTime(entry.timestamp)">
            <p class="text-sm font-semibold tabular-nums">{{ formatDay(entry.timestamp) }}</p>
            <p class="text-xs text-muted tabular-nums">{{ formatClock(entry.timestamp) }}</p>
          </div>

          <div class="relative flex h-full min-h-10 items-center justify-center" aria-hidden="true">
            <span
              class="absolute w-px bg-line"
              :class="[index === 0 ? 'top-1/2' : '-top-3', index === entries.length - 1 ? 'bottom-1/2' : '-bottom-3']"
            ></span>
            <span class="relative h-3 w-3 rounded-full" :class="DOT_STYLE[dotTone(entry)]"></span>
          </div>

          <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <p v-if="entry.isCheckpoint" class="text-sm font-medium">{{ checkpointLabel(entry, index) }}</p>
            <p v-else-if="quietRow(entry)" class="text-sm text-muted">{{ t("dashboard.details.history.quiet") }}</p>
            <template v-else>
              <template v-if="sideVisible('followers')">
                <span v-if="entry.followers.addedCount > 0" class="pill-flow">
                  {{ t("dashboard.details.history.came", { count: entry.followers.addedCount }) }}
                </span>
                <span v-if="entry.followers.removedCount > 0" class="pill-ebb">
                  {{ t("dashboard.details.history.left", { count: entry.followers.removedCount }) }}
                </span>
              </template>
              <span v-if="sideVisible('following') && !hasNoChanges(entry.following)" class="text-sm text-muted">
                <template v-if="mode === 'both'">{{ `${t("dashboard.details.tabs.following")}: ` }}</template>
                <span v-if="entry.following.addedCount > 0" class="font-semibold text-flow">
                  {{ t("dashboard.details.history.followed", { count: entry.following.addedCount }) }}
                </span>
                <template v-if="entry.following.addedCount > 0 && entry.following.removedCount > 0">, </template>
                <span v-if="entry.following.removedCount > 0" class="font-semibold text-ebb">
                  {{ t("dashboard.details.history.unfollowed", { count: entry.following.removedCount }) }}
                </span>
              </span>
            </template>
          </div>

          <div class="flex items-center gap-1">
            <button
              type="button"
              class="icon-btn"
              :title="t('dashboard.details.history.analyze')"
              :aria-label="t('dashboard.details.history.analyze')"
              @click.stop="openAnalysis(entry.timestamp)"
            >
              🔁
            </button>
            <button
              type="button"
              class="icon-btn"
              :class="markedForDeletion(entry.timestamp) ? 'bg-ebb-wash text-ebb' : 'hover:text-ebb'"
              :title="t('dashboard.details.history.delete_tooltip', { count: dependentCount(entry.timestamp) })"
              :aria-label="t('dashboard.details.history.delete_tooltip', { count: dependentCount(entry.timestamp) })"
              :data-testid="`delete-btn-${entry.timestamp}`"
              @mouseenter="deleteTarget = entry.timestamp"
              @focus="deleteTarget = entry.timestamp"
              @mouseleave="deleteTarget = null"
              @blur="deleteTarget = null"
              @click.stop="onDeleteClick(entry.timestamp)"
            >
              🗑
            </button>
          </div>
        </div>

        <div v-if="openRows.has(entry.timestamp)" class="border-t border-line bg-page/50 px-4 py-4 sm:px-5">
          <div v-if="fetching.has(entry.timestamp)" class="flex justify-center py-4">
            <div class="h-6 w-6 animate-spin rounded-full border-2 border-line border-t-wave"></div>
          </div>

          <div v-else-if="detailOf(entry.timestamp)" class="grid gap-5 sm:grid-cols-2">
            <UserChangesList
              v-for="panel in visiblePanels"
              :key="panel.label"
              :title="t(panel.label)"
              :color-class="panel.tone"
              :users="detailOf(entry.timestamp)![panel.side][panel.change]"
              :user-map="detailOf(entry.timestamp)!.userMap"
            />
          </div>

          <p v-else class="py-4 text-center text-sm text-muted">
            {{ t("dashboard.details.history.no_data") }}
          </p>
        </div>
      </li>
    </ol>
  </section>
</template>
