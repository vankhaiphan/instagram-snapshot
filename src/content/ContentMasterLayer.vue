<script setup lang="ts">
import { computed } from "vue"
import { storeToRefs } from "pinia"
import { useI18n } from "vue-i18n"
import { useUIStore, type NotifyType } from "../stores/ui.store"
import WhoStayedDialog from "./WhoStayedDialog.vue"

// Root of the overlay drawn over instagram.com: a snapshot progress card and one toast.
const ui = useUIStore()
const { loading, progress, isNotifyVisible, notifyMessage, notifyType, question } = storeToRefs(ui)
const { t } = useI18n()

const toastTone: Record<NotifyType, string> = {
  success: "border-flow bg-flow-wash text-flow",
  error: "border-ebb bg-ebb-wash text-ebb",
  info: "border-line bg-surface text-ink",
}
const toastClass = computed(() => toastTone[notifyType.value])

const dismissToast = () => ui.hideNotification()
</script>

<template>
  <div class="fixed inset-0 flex flex-col items-center gap-3 pt-10">
    <Transition name="isnap-overlay">
      <div
        v-if="loading && !question"
        class="pointer-events-auto rounded-2xl border border-line bg-surface px-6 py-4 text-center font-sans text-ink shadow-xl"
        role="status"
      >
        <p class="font-semibold">
          {{ t("content.snapshot.loading") }}
        </p>
        <p
          v-if="progress.target"
          class="mt-1 text-sm text-muted tabular-nums"
        >
          {{ t("content.snapshot.progress", { loaded: progress.loaded, target: progress.target }) }}
        </p>
      </div>
    </Transition>

    <Transition name="isnap-overlay">
      <div
        v-if="isNotifyVisible"
        class="pointer-events-auto flex max-w-md items-start gap-3 rounded-2xl border px-4 py-3 font-sans text-sm font-medium shadow-xl"
        :class="toastClass"
        role="alert"
      >
        <span>{{ notifyMessage }}</span>
        <button
          class="opacity-80 hover:opacity-100 leading-none"
          aria-label="Dismiss"
          type="button"
          @click="dismissToast"
        >
          ✕
        </button>
      </div>
    </Transition>

    <WhoStayedDialog />
  </div>
</template>

<style scoped>
.isnap-overlay-enter-from,
.isnap-overlay-leave-to {
  opacity: 0;
}

.isnap-overlay-enter-active,
.isnap-overlay-leave-active {
  transition: opacity 0.2s ease;
}
</style>
