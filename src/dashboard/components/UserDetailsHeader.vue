<script setup lang="ts">
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import { FALLBACK_AVATAR } from "../../utils/avatar"
import type { UserMetadata } from "../../types/database"

const props = defineProps<{ userInfo: UserMetadata }>()
const emit = defineEmits<{ back: [], openProfile: [] }>()

const { t } = useI18n()

const avatar = computed(() => props.userInfo.avatarURL || FALLBACK_AVATAR)
const displayName = computed(() => props.userInfo.fullName || props.userInfo.username)

/** Instagram CDN links expire; swap a broken picture for the placeholder. */
function swapToPlaceholder(event: Event): void {
  const img = event.target as HTMLImageElement
  img.src = FALLBACK_AVATAR
}
</script>

<template>
  <header class="mb-6">
    <button type="button" class="text-sm font-semibold text-muted hover:text-ink" @click="emit('back')">
      ← {{ t("dashboard.details.back") }}
    </button>

    <div class="mt-5 flex flex-wrap items-center gap-4">
      <img
        :src="avatar"
        :alt="userInfo.username"
        class="h-16 w-16 shrink-0 rounded-full bg-sunken object-cover"
        @error="swapToPlaceholder"
      />
      <div class="min-w-0 flex-1">
        <h1 class="truncate text-3xl font-bold tracking-tight">
          {{ displayName }}
        </h1>
        <p class="truncate text-muted">@{{ userInfo.username }}</p>
      </div>
      <button type="button" class="btn-quiet" @click="emit('openProfile')">
        ↗ {{ t("dashboard.user_card.open_profile") }}
      </button>
    </div>
  </header>
</template>
