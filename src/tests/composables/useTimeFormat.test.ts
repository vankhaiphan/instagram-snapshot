import { createApp } from "vue"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useTimeFormat } from "../../composables/useTimeFormat"
import { Hour, Minute } from "../../constants/time"
import { i18n } from "../../i18n"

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

const NOW = 1_700_000_000_000

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

describe("formatRelativeTime", () => {
  it("returns 'Never' for null", () => {
    const { formatRelativeTime } = withSetup(useTimeFormat)
    expect(formatRelativeTime(null)).toBe("Never")
  })

  it("returns 'Just now' for under a minute ago", () => {
    const { formatRelativeTime } = withSetup(useTimeFormat)
    expect(formatRelativeTime(NOW - 30_000)).toBe("Just now")
  })

  it("formats minutes ago", () => {
    const { formatRelativeTime } = withSetup(useTimeFormat)
    expect(formatRelativeTime(NOW - 5 * Minute)).toBe("5m ago")
  })

  it("formats hours ago", () => {
    const { formatRelativeTime } = withSetup(useTimeFormat)
    expect(formatRelativeTime(NOW - 3 * Hour)).toBe("3h ago")
  })

  it("formats days ago", () => {
    const { formatRelativeTime } = withSetup(useTimeFormat)
    expect(formatRelativeTime(NOW - 2 * Hour * 24)).toBe("2d ago")
  })
})

describe("formatDate", () => {
  it("returns 'Never' for null", () => {
    const { formatDate } = withSetup(useTimeFormat)
    expect(formatDate(null)).toBe("Never")
  })

  it("returns a locale date string for a real timestamp", () => {
    const { formatDate } = withSetup(useTimeFormat)
    expect(formatDate(NOW)).toBe(new Date(NOW).toLocaleString())
  })
})

describe("formatIntervalTime", () => {
  it("formats sub-day intervals in hours", () => {
    const { formatIntervalTime } = withSetup(useTimeFormat)
    expect(formatIntervalTime(6)).toBe("6h")
  })

  it("formats exact-day intervals in days", () => {
    const { formatIntervalTime } = withSetup(useTimeFormat)
    expect(formatIntervalTime(48)).toBe("2d")
  })

  it("formats mixed day+hour intervals", () => {
    const { formatIntervalTime } = withSetup(useTimeFormat)
    expect(formatIntervalTime(50)).toBe("2d 2h")
  })
})

describe("formatDay / formatClock", () => {
  // 2023-11-14T22:13:20Z — compare against Intl directly so the test doesn't depend on the machine's timezone.
  it("formats a short day in the UI locale", () => {
    const { formatDay } = withSetup(useTimeFormat)
    expect(formatDay(NOW)).toBe(new Date(NOW).toLocaleDateString("en", { month: "short", day: "numeric" }))
  })

  it("formats hours and minutes, without seconds", () => {
    const { formatClock } = withSetup(useTimeFormat)
    expect(formatClock(NOW)).toBe(new Date(NOW).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" }))
  })
})
