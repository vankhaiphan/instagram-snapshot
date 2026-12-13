<script setup lang="ts">
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import { MegaByte, UnitStep } from "../../constants/time"

const { trackedUserCount, totalSnapshots, storageUsedBytes } = defineProps<{
  trackedUserCount: number
  totalSnapshots: number
  storageUsedBytes: number
}>()

const { t } = useI18n()

/** Human-readable storage figure: whole KB below one megabyte, one decimal of MB above. */
const usedStorage = computed(() =>
  storageUsedBytes < MegaByte
    ? `${(storageUsedBytes / UnitStep).toFixed(0)} KB`
    : `${(storageUsedBytes / MegaByte).toFixed(1)} MB`,
)
</script>

<template>
  <p class="text-sm text-muted tabular-nums">
    <span class="font-semibold text-ink">{{ trackedUserCount }}</span> {{ t("dashboard.stats.tracked_users") }},
    <span class="font-semibold text-ink">{{ totalSnapshots }}</span> {{ t("dashboard.stats.total_snapshots") }},
    <span class="font-semibold text-ink">{{ usedStorage }}</span> {{ t("dashboard.stats.storage_used") }}
  </p>
</template>
