import { createApp, ref } from "vue"
import { describe, expect, it } from "vitest"
import { useCronValidation } from "../../composables/useCronValidation"
import { i18n } from "../../i18n"

/** Composables using useI18n() need an active component instance with the i18n plugin installed. */
function withSetup<T>(composable: () => T): T {
  let result!: T
  const app = createApp({
    setup() {
      result = composable()
      return () => null
    },
  })
  app.use(i18n)
  app.mount(document.createElement("div"))
  return result
}

describe("useCronValidation", () => {
  it("is valid for an interval within [1, 168]", () => {
    const interval = ref(24)
    const { isValid, error } = withSetup(() => useCronValidation(interval))
    expect(isValid.value).toBe(true)
    expect(error.value).toBeNull()
  })

  it("rejects null/undefined as required", () => {
    const interval = ref<number | null>(null)
    const { isValid, error } = withSetup(() => useCronValidation(interval))
    expect(isValid.value).toBe(false)
    expect(error.value).toBeTruthy()
  })

  it("rejects non-integer values", () => {
    const interval = ref(2.5)
    const { isValid } = withSetup(() => useCronValidation(interval))
    expect(isValid.value).toBe(false)
  })

  it("rejects a value below the minimum", () => {
    const interval = ref(0)
    const { isValid } = withSetup(() => useCronValidation(interval))
    expect(isValid.value).toBe(false)
  })

  it("rejects a value above the maximum", () => {
    const interval = ref(169)
    const { isValid } = withSetup(() => useCronValidation(interval))
    expect(isValid.value).toBe(false)
  })

  it("accepts the exact boundary values", () => {
    const interval = ref(1)
    const { isValid: minValid } = withSetup(() => useCronValidation(interval))
    expect(minValid.value).toBe(true)

    const interval168 = ref(168)
    const { isValid: maxValid } = withSetup(() => useCronValidation(interval168))
    expect(maxValid.value).toBe(true)
  })
})
