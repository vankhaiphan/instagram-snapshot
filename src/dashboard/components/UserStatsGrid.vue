<script setup lang="ts">
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import { useTimeFormat } from "../../composables/useTimeFormat"

// The headline numbers above a profile's history: current list sizes on the
// left, snapshot count and age of the newest one on the right.
const props = defineProps<{
  currentFollowersCount: number
  currentFollowingCount: number
  totalSnapshots: number
  lastSnapshot: number | null
}>()

const { t } = useI18n()
const time = useTimeFormat()

const headline = computed(() => [
  { label: "dashboard.details.stats.followers", value: props.currentFollowersCount },
  { label: "dashboard.details.stats.following", value: props.currentFollowingCount },
])
</script>

<template>
  <div class="mb-6 flex flex-wrap items-baseline gap-x-8 gap-y-2 border-y border-line py-5">
    <p v-for="stat in headline" :key="stat.label" class="flex items-baseline gap-2">
      <span class="text-4xl font-bold tabular-nums">{{ stat.value }}</span>
      <span class="text-muted lowercase">{{ t(stat.label) }}</span>
    </p>
    <p class="text-sm text-muted sm:ml-auto">
      {{ t("dashboard.details.stats.summary", { time: time.formatRelativeTime(lastSnapshot), count: totalSnapshots }) }}
    </p>
  </div>
</template>
