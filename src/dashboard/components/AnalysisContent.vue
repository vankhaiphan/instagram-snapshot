<script setup lang="ts">
import { onMounted } from "vue"
import { useI18n } from "vue-i18n"
import { useAnalysis } from "../../composables/useAnalysis"
import { useTimeFormat } from "../../composables/useTimeFormat"
import UserChangesList from "./UserChangesList.vue"

// Shown in the shared modal: who, as of the snapshot at `timestamp`, isn't
// mutual in each direction. The work happens in useAnalysis; this only renders it.
const props = defineProps<{ userId: string, timestamp: number }>()
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const { formatDate } = useTimeFormat()
const analysis = useAnalysis()
const { result: outcome, loading: pending, error: failure } = analysis

onMounted(() => analysis.analyze(props.userId, props.timestamp))
</script>

<template>
  <div>
    <div class="mb-5 flex items-start justify-between gap-3">
      <div>
        <h3 class="text-lg font-bold tracking-tight">{{ t("dashboard.details.analysis.title") }}</h3>
        <p class="text-sm text-muted tabular-nums">{{ formatDate(timestamp) }}</p>
      </div>
      <button type="button" class="icon-btn" aria-label="Close" @click="emit('close')">✕</button>
    </div>

    <div v-if="pending" class="flex justify-center py-8">
      <div class="h-8 w-8 animate-spin rounded-full border-2 border-line border-t-wave"></div>
    </div>

    <p v-else-if="failure" class="rounded-xl bg-ebb-wash px-3 py-2 text-sm text-ebb">
      {{ t("dashboard.details.analysis.error") }}
    </p>

    <div v-else-if="outcome" class="space-y-5">
      <UserChangesList
        color-class="red"
        :title="t('dashboard.details.analysis.followers_not_followed_back')"
        :user-map="outcome.userMap"
        :users="outcome.followersNotFollowedBack"
      />
      <UserChangesList
        color-class="red"
        :title="t('dashboard.details.analysis.following_not_following_back')"
        :user-map="outcome.userMap"
        :users="outcome.followingNotFollowingBack"
      />
    </div>
  </div>
</template>
