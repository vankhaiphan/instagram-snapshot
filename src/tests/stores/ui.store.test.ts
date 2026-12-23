import { createPinia, setActivePinia } from "pinia"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useUIStore } from "../../stores/ui.store"

beforeEach(() => {
  setActivePinia(createPinia())
})

describe("useUIStore", () => {
  it("starts idle with no notification", () => {
    const store = useUIStore()
    expect(store.loading).toBe(false)
    expect(store.isNotifyVisible).toBe(false)
  })

  it("setLoading tracks progress and resets it when loading stops", () => {
    const store = useUIStore()
    store.setLoading(true)
    store.setLoadingProgress(5, "followers")
    expect(store.progress).toEqual({ loaded: 5, target: "followers" })

    store.setLoading(false)
    expect(store.progress).toEqual({ loaded: 0, target: "" })
  })

  it("shows a notification and auto-hides it after the given duration", () => {
    vi.useFakeTimers()
    const store = useUIStore()

    store.showNotification("Saved!", "success", 1000)
    expect(store.isNotifyVisible).toBe(true)
    expect(store.notifyMessage).toBe("Saved!")
    expect(store.notifyType).toBe("success")

    vi.advanceTimersByTime(999)
    expect(store.isNotifyVisible).toBe(true)

    vi.advanceTimersByTime(1)
    expect(store.isNotifyVisible).toBe(false)
    vi.useRealTimers()
  })

  it("hideNotification can dismiss manually before the timeout", () => {
    vi.useFakeTimers()
    const store = useUIStore()

    store.showNotification("Hello", "info", 5000)
    store.hideNotification()
    expect(store.isNotifyVisible).toBe(false)

    // the cleared timeout must not fire later and flip visibility back on
    vi.advanceTimersByTime(5000)
    expect(store.isNotifyVisible).toBe(false)
    vi.useRealTimers()
  })

  it("a new notification replaces a pending one instead of double-hiding", () => {
    vi.useFakeTimers()
    const store = useUIStore()

    store.showNotification("First", "info", 1000)
    vi.advanceTimersByTime(500)
    store.showNotification("Second", "success", 1000)

    vi.advanceTimersByTime(500) // total 1000ms since "First", but only 500ms since "Second"
    expect(store.isNotifyVisible).toBe(true)
    expect(store.notifyMessage).toBe("Second")

    vi.advanceTimersByTime(500)
    expect(store.isNotifyVisible).toBe(false)
    vi.useRealTimers()
  })

  it("askWhoStayed opens a question that answerQuestion settles and closes", async () => {
    const store = useUIStore()
    const question = { list: "followers" as const, candidates: [], maxStillThere: 1, minStillThere: 0, confirmed: [] }

    const answer = store.askWhoStayed(question, "tracked")
    expect(store.question).toMatchObject({ username: "tracked", maxStillThere: 1 })

    store.answerQuestion(["42"])
    await expect(answer).resolves.toEqual(["42"])
    expect(store.question).toBeNull()
  })

  it("a new question cancels one still open", async () => {
    const store = useUIStore()
    const question = { list: "followers" as const, candidates: [], maxStillThere: 1, minStillThere: 0, confirmed: [] }

    const first = store.askWhoStayed(question, "a")
    store.askWhoStayed(question, "b")

    await expect(first).resolves.toBeNull()
    expect(store.question?.username).toBe("b")
  })
})
