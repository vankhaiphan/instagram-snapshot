<script setup lang="ts">
import { computed } from "vue"
import { useVirtualList } from "@vueuse/core"
import { useI18n } from "vue-i18n"
import { FALLBACK_AVATAR } from "../../utils/avatar"
import type { UserMetadata } from "../../types/database"

/** Fixed row height; the virtual list needs it to work out which rows are in view. */
const ROW_PX = 56
/** The list scrolls once it would grow past this. */
const LIST_CAP_PX = 280

const props = withDefaults(
  defineProps<{
    users: string[]
    userMap: Record<string, UserMetadata>
    title: string
    colorClass?: "green" | "red"
  }>(),
  { colorClass: "green" },
)

const { t } = useI18n()

/** People we have no stored metadata for still get a row, labelled by their id. */
function placeholderFor(id: string): UserMetadata {
  return { id, username: id, fullName: "", avatarURL: "", updatedAt: 0 }
}

const people = computed(() => props.users.map(id => props.userMap[id] ?? placeholderFor(id)))

const { list: visibleRows, containerProps, wrapperProps } = useVirtualList(people, { itemHeight: ROW_PX })

const profileUrl = (username: string): string => `https://www.instagram.com/${username}/`

function showPlaceholderAvatar(event: Event): void {
  const img = event.target as HTMLImageElement
  img.src = FALLBACK_AVATAR
}

function visit(username: string): void {
  window.open(profileUrl(username), "_blank", "noopener")
}
</script>

<template>
  <div>
    <p class="mb-2 text-sm font-semibold" :class="colorClass === 'red' ? 'text-ebb' : 'text-flow'">
      {{ title }} <span class="tabular-nums">({{ people.length }})</span>
    </p>
    <div
      v-if="people.length"
      v-bind="containerProps"
      class="rounded-xl border border-line bg-surface"
      :style="{ maxHeight: `${LIST_CAP_PX}px` }"
    >
      <div v-bind="wrapperProps">
        <a
          v-for="{ data: person } in visibleRows"
          :key="person.id"
          :href="profileUrl(person.username)"
          target="_blank"
          rel="noopener"
          class="flex items-center gap-3 px-3 hover:bg-sunken"
          :style="{ height: `${ROW_PX}px` }"
          @click.prevent="visit(person.username)"
        >
          <img
            :src="person.avatarURL || FALLBACK_AVATAR"
            alt=""
            class="h-8 w-8 shrink-0 rounded-full bg-sunken object-cover"
            @error="showPlaceholderAvatar"
          />
          <span class="min-w-0">
            <span class="block truncate text-sm font-medium">{{ person.fullName || person.username }}</span>
            <span class="block truncate text-xs text-muted">@{{ person.username }}</span>
          </span>
        </a>
      </div>
    </div>
    <p v-else class="text-sm text-muted">{{ t("dashboard.details.changes.none") }}</p>
  </div>
</template>
