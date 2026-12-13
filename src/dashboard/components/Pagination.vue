<script setup lang="ts">
import { computed } from "vue"

const props = defineProps<{
  /** 1-based index of the page being shown. */
  currentPage: number
  totalPages: number
}>()
const emit = defineEmits<{ "update:currentPage": [page: number] }>()

const pageNumbers = computed(() => {
  const numbers: number[] = []
  for (let n = 1; n <= props.totalPages; n++) numbers.push(n)
  return numbers
})
const onFirst = computed(() => props.currentPage === 1)
const onLast = computed(() => props.currentPage === props.totalPages)

/** Asks the parent to move to `target`; out-of-range and same-page requests are ignored. */
function requestPage(target: number) {
  const inRange = target >= 1 && target <= props.totalPages
  if (inRange && target !== props.currentPage) emit("update:currentPage", target)
}
</script>

<template>
  <div v-if="totalPages > 1" class="mt-4 flex items-center justify-center gap-1">
    <button
      class="icon-btn disabled:cursor-not-allowed disabled:opacity-40"
      type="button"
      :disabled="onFirst"
      @click="requestPage(currentPage - 1)"
    >‹</button>

    <button
      v-for="n in pageNumbers"
      :key="n"
      class="icon-btn text-sm font-semibold tabular-nums"
      :class="{ 'bg-ink text-page hover:bg-ink hover:text-page': n === currentPage }"
      type="button"
      @click="requestPage(n)"
    >{{ n }}</button>

    <button
      class="icon-btn disabled:cursor-not-allowed disabled:opacity-40"
      type="button"
      :disabled="onLast"
      @click="requestPage(currentPage + 1)"
    >›</button>
  </div>
</template>
