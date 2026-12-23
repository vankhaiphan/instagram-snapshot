<script setup lang="ts">
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import { useTimeFormat } from "../../composables/useTimeFormat"
import type { ProfileCounts } from "../../types/database"

// The headline numbers above a profile's history: Instagram's own counts on
// the left (what the profile page shows), snapshot count and age of the newest
// one on the right. When the saved list is shorter than the count, the gap is
// people Instagram counts but never lists, and that's said under the number.
const props = defineProps<{
  currentFollowersCount: number
  currentFollowingCount: number
  profileCounts?: ProfileCounts | null
  totalSnapshots: number
  lastSnapshot: number | null
}>()

const { t } = useI18n()
const time = useTimeFormat()

function stat(label: string, saved: number, counted: number | null | undefined) {
  const value = counted ?? saved
  return { label, value, saved, unlisted: counted != null && counted !== saved }
}

const headline = computed(() => [
  stat("dashboard.details.stats.followers", props.currentFollowersCount, props.profileCounts?.followers),
  stat("dashboard.details.stats.following", props.currentFollowingCount, props.profileCounts?.following),
])
</script>

<template>
  <div class="mb-6 flex flex-wrap items-baseline gap-x-8 gap-y-2 border-y border-line py-5">
    <div v-for="item in headline" :key="item.label">
      <p class="flex items-baseline gap-2">
        <span class="text-4xl font-bold tabular-nums">{{ item.value }}</span>
        <span class="text-muted lowercase">{{ t(item.label) }}</span>
      </p>
      <p v-if="item.unlisted" class="mt-1 text-xs text-muted">
        {{ t("dashboard.details.stats.saved", { saved: item.saved }) }}
      </p>
    </div>
    <p class="text-sm text-muted sm:ml-auto">
      {{ t("dashboard.details.stats.summary", { time: time.formatRelativeTime(lastSnapshot), count: totalSnapshots }) }}
    </p>
  </div>
</template>
