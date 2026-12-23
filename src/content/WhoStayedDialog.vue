<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { storeToRefs } from "pinia"
import { useI18n } from "vue-i18n"
import { useUIStore } from "../stores/ui.store"

// Asks the person taking a snapshot which of the missing people are still
// there, when Instagram's list and every automatic check leave it open.
const ui = useUIStore()
const { question } = storeToRefs(ui)
const { t } = useI18n()

const picked = ref<Set<string>>(new Set())
// The checks' finds start ticked and stay ticked: they're proven still there.
const confirmed = computed(() => new Set(question.value?.confirmed ?? []))
watch(question, () => {
  picked.value = new Set(confirmed.value)
}, { immediate: true })

const listName = computed(() => question.value ? t(`content.snapshot.list.${question.value.list}`) : "")
const tooMany = computed(() => question.value !== null && picked.value.size > question.value.maxStillThere)
const tooFew = computed(() => question.value !== null && picked.value.size < question.value.minStillThere)
const leaving = computed(() => question.value ? question.value.candidates.length - picked.value.size : 0)

function toggle(id: string) {
  if (confirmed.value.has(id)) return
  const next = new Set(picked.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  picked.value = next
}

const profileUrl = (username: string) => `https://www.instagram.com/${encodeURIComponent(username)}/`

const save = () => ui.answerQuestion([...picked.value])
const cancel = () => ui.answerQuestion(null)
</script>

<template>
  <div
    v-if="question"
    class="pointer-events-auto fixed inset-0 flex items-center justify-center bg-black/40 p-4 font-sans"
    role="dialog"
    aria-modal="true"
    aria-labelledby="isnap-who-stayed-title"
  >
    <div class="flex max-h-[85vh] w-full max-w-md flex-col rounded-2xl border border-line bg-surface text-ink shadow-xl">
      <div class="border-b border-line px-5 pt-5 pb-4">
        <h2 id="isnap-who-stayed-title" class="text-base font-semibold">
          {{ t("content.who_stayed.title", { list: listName, username: `@${question.username}` }) }}
        </h2>
        <p class="mt-2 text-sm text-muted">
          {{ t("content.who_stayed.explain", { count: question.candidates.length, max: question.maxStillThere }) }}
        </p>
        <p class="mt-2 text-sm text-muted">
          {{ t(`content.who_stayed.how_to_check.${question.list}`, { username: `@${question.username}` }) }}
        </p>
      </div>

      <ul class="flex-1 overflow-y-auto px-2 py-2">
        <li v-for="person in question.candidates" :key="person.id">
          <label
            class="flex items-center gap-3 rounded-lg px-3 py-2"
            :class="confirmed.has(person.id) ? 'cursor-default' : 'cursor-pointer hover:bg-sunken'"
          >
            <input
              type="checkbox"
              class="h-4 w-4 accent-[var(--wave)]"
              :checked="picked.has(person.id)"
              :disabled="confirmed.has(person.id)"
              @change="toggle(person.id)"
            />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm font-medium">@{{ person.username || person.id }}</span>
              <span v-if="person.fullName" class="block truncate text-xs text-muted">{{ person.fullName }}</span>
              <span v-if="confirmed.has(person.id)" class="block truncate text-xs text-muted">
                {{ t(`content.who_stayed.found.${question.list}`) }}
              </span>
            </span>
            <a
              v-if="person.username"
              class="text-xs text-muted underline hover:text-ink"
              :href="profileUrl(person.username)"
              target="_blank"
              rel="noopener noreferrer"
              @click.stop
            >{{ t("content.who_stayed.open_profile") }}</a>
          </label>
        </li>
      </ul>

      <div class="border-t border-line px-5 py-4">
        <p class="text-sm" :class="tooMany || tooFew ? 'text-ebb' : 'text-muted'" role="status">
          <template v-if="tooMany">{{ t("content.who_stayed.too_many", { max: question.maxStillThere }) }}</template>
          <template v-else-if="tooFew">{{ t("content.who_stayed.too_few", { min: question.minStillThere }) }}</template>
          <template v-else>{{ t("content.who_stayed.summary", { stayed: picked.size, left: leaving }) }}</template>
        </p>
        <div class="mt-3 flex gap-2">
          <button class="btn-quiet flex-1" type="button" @click="cancel">
            {{ t("content.who_stayed.cancel") }}
          </button>
          <button class="btn-primary flex-1 py-2" type="button" :disabled="tooMany || tooFew" @click="save">
            {{ t("content.who_stayed.save") }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
