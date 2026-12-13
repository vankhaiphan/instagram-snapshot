import { createPinia } from "pinia"
import { render, screen } from "@testing-library/vue"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import ScheduledSnapshots from "../../dashboard/components/ScheduledSnapshots.vue"
import { i18n } from "../../i18n"
import type { SnapshotCron, TrackedUser } from "../../types/database"

const trackedUsers: TrackedUser[] = [
  { id: "u1", username: "alice", fullName: "Alice", avatarURL: "", updatedAt: 0, snapshotCount: 1, lastSnapshot: 1 },
]

function renderList(crons: SnapshotCron[]) {
  return render(ScheduledSnapshots, {
    props: { crons, trackedUsers },
    global: { plugins: [createPinia(), i18n] },
  })
}

describe("ScheduledSnapshots", () => {
  it("shows an empty state when there are no schedules", () => {
    renderList([])
    expect(screen.getByText(/No schedules yet/i)).toBeTruthy()
  })

  it("lists a cron by the tracked user's display name", () => {
    renderList([{ uid: "u1", interval: 24, lastRun: 0, dueSince: null, notified: false, lastError: null }])
    expect(screen.getByText("Alice")).toBeTruthy()
  })

  it("shows a due-since indicator only when the cron is currently due", () => {
    renderList([{ uid: "u1", interval: 24, lastRun: 0, dueSince: Date.now(), notified: true, lastError: null }])
    expect(screen.getByText(/Due since/i)).toBeTruthy()
  })

  it("does not show a due-since indicator when the cron isn't due", () => {
    renderList([{ uid: "u1", interval: 24, lastRun: Date.now(), dueSince: null, notified: false, lastError: null }])
    expect(screen.queryByText(/Due since/i)).toBeNull()
  })

  it("surfaces the last error's category and message", () => {
    renderList([
      {
        uid: "u1",
        interval: 24,
        lastRun: 0,
        dueSince: Date.now(),
        notified: true,
        lastError: { category: "rate_limited", message: "Instagram API returned HTTP 429" },
      },
    ])
    expect(screen.getByText(/Rate limited/i)).toBeTruthy()
    expect(screen.getByText(/HTTP 429/)).toBeTruthy()
  })

  it("emits delete after confirmation", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true))
    const { emitted } = renderList([
      { uid: "u1", interval: 24, lastRun: 0, dueSince: null, notified: false, lastError: null },
    ])

    await userEvent.click(screen.getByRole("button", { name: /Delete/i }))
    expect(emitted().delete).toEqual([["u1"]])
    vi.unstubAllGlobals()
  })

  it("does not emit delete when the confirmation is cancelled", async () => {
    vi.stubGlobal("confirm", vi.fn(() => false))
    const { emitted } = renderList([
      { uid: "u1", interval: 24, lastRun: 0, dueSince: null, notified: false, lastError: null },
    ])

    await userEvent.click(screen.getByRole("button", { name: /Delete/i }))
    expect(emitted().delete).toBeUndefined()
    vi.unstubAllGlobals()
  })

  it("disables 'Add schedule' when there are no tracked users", () => {
    render(ScheduledSnapshots, {
      props: { crons: [], trackedUsers: [] },
      global: { plugins: [createPinia(), i18n] },
    })
    expect((screen.getByRole("button", { name: /Add schedule/i }) as HTMLButtonElement).disabled).toBe(true)
  })
})
