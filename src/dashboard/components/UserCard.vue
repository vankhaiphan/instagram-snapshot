<script setup lang="ts">
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import { useTimeFormat } from "../../composables/useTimeFormat"
import { FALLBACK_AVATAR } from "../../utils/avatar"
import type { TrackedUser } from "../../types/database"
import type { SideSummary } from "../../utils/historySummary"

const { user, followers = null } = defineProps<{ user: TrackedUser, followers?: SideSummary | null }>()
const emit = defineEmits<{
  viewDetails: [id: string]
  openProfile: [username: string]
  delete: [id: string]
}>()

const { t } = useI18n()
const { formatRelativeTime: ago } = useTimeFormat()

const displayName = computed(() => user.fullName || user.username)
const avatarSrc = computed(() => user.avatarURL || FALLBACK_AVATAR)

// Followers gained/lost in the newest snapshot; null when that snapshot is a full checkpoint.
const delta = computed(() => followers?.latest ?? null)
const unchanged = computed(() => delta.value !== null && delta.value.added === 0 && delta.value.removed === 0)

/** Broken or expired CDN pictures get replaced by the built-in placeholder. */
function swapToFallbackAvatar(event: Event) {
  (event.target as HTMLImageElement).src = FALLBACK_AVATAR
}
</script>

<template>
  <li
    class="flex cursor-pointer items-center gap-4 px-4 py-3.5 transition-colors hover:bg-sunken sm:px-5"
    @click="emit('viewDetails', user.id)"
  >
    <img
      :alt="user.username"
      :src="avatarSrc"
      class="h-11 w-11 shrink-0 rounded-full bg-sunken object-cover"
      @error="swapToFallbackAvatar"
    />

    <div class="flex-1 min-w-0">
      <p class="truncate font-semibold">{{ displayName }}</p>
      <p class="truncate text-sm text-muted">@{{ user.username }}</p>
    </div>

    <div v-if="followers" class="hidden shrink-0 flex-col items-end gap-1 sm:flex">
      <div class="flex gap-1.5">
        <span v-if="!delta" class="text-sm text-muted">{{ t("dashboard.user_card.first_only") }}</span>
        <template v-else>
          <span v-if="delta.added > 0" class="pill-flow">👋 +{{ delta.added }}</span>
          <span v-if="delta.removed > 0" class="pill-ebb">💔 −{{ delta.removed }}</span>
          <span v-if="unchanged" class="text-sm text-muted">{{ t("dashboard.user_card.no_change") }}</span>
        </template>
      </div>
      <span v-if="typeof followers.total === 'number'" class="text-xs text-muted tabular-nums">
        {{ t("dashboard.user_card.followers_total", { count: followers.total }) }}
      </span>
    </div>

    <div class="hidden w-24 shrink-0 text-right md:block">
      <p class="text-sm font-medium tabular-nums">{{ ago(user.lastSnapshot) }}</p>
      <p class="text-xs text-muted tabular-nums">{{ t("dashboard.user_card.snapshots", { count: user.snapshotCount }) }}</p>
    </div>

    <div class="flex shrink-0 gap-1" @click.stop>
      <button
        :aria-label="t('dashboard.user_card.open_profile')"
        :title="t('dashboard.user_card.open_profile')"
        class="icon-btn"
        type="button"
        @click="emit('openProfile', user.username)"
      >↗</button>
      <button
        :aria-label="t('dashboard.user_card.delete')"
        :title="t('dashboard.user_card.delete')"
        class="icon-btn hover:text-ebb"
        type="button"
        @click="emit('delete', user.id)"
      >🗑</button>
    </div>
  </li>
</template>
