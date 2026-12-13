<script setup lang="ts">
import { useModalStore } from "../stores/modal.store"

const modal = useModalStore()

/** A click on the dimmed area dismisses the dialog, except while it is busy. */
function dismissFromBackdrop() {
  if (modal.isLoading) return
  modal.closeModal()
}

function dismiss() {
  modal.closeModal()
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="modal.isOpen"
      class="fixed inset-0 z-[1000] flex items-center justify-center bg-ink/40 p-4 backdrop-blur-sm"
      @click.self="dismissFromBackdrop"
    >
      <div
        class="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-line bg-surface p-6 text-ink shadow-2xl"
        aria-modal="true"
        role="dialog"
      >
        <component :is="modal.content" v-bind="modal.props" @close="dismiss" />
      </div>
    </div>
  </Teleport>
</template>
