import { createPinia } from "pinia"
import { render, screen } from "@testing-library/vue"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { i18n } from "../../i18n"
import type { CombinedHistoryEntry } from "../../types/etc"

const mockDb = {
  snapshots: { where: vi.fn() },
  userMetadata: { toArray: vi.fn() },
  deleteSnapshot: vi.fn(),
}
vi.mock("../../utils/database", () => ({ database: mockDb }))

const { default: SnapshotHistory } = await import("../../dashboard/components/SnapshotHistory.vue")

// Newest first -- this is the actual sort order UserDetails.vue builds and
// passes in; the cascade-preview logic depends on it.
const entries: CombinedHistoryEntry[] = [
  { timestamp: 4000, isCheckpoint: false, followers: { addedCount: 1, removedCount: 0 }, following: { addedCount: 0, removedCount: 0 } },
  { timestamp: 3000, isCheckpoint: false, followers: { addedCount: 1, removedCount: 0 }, following: { addedCount: 0, removedCount: 0 } },
  { timestamp: 2000, isCheckpoint: true, followers: { addedCount: 5, removedCount: 0, totalCount: 5 }, following: { addedCount: 0, removedCount: 0, totalCount: 0 } },
  { timestamp: 1000, isCheckpoint: false, followers: { addedCount: 1, removedCount: 0 }, following: { addedCount: 0, removedCount: 0 } },
]

function renderHistory() {
  return render(SnapshotHistory, {
    props: { entries, userId: "u1", mode: "both" },
    global: { plugins: [createPinia(), i18n] },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe("SnapshotHistory — delete-cascade preview direction", () => {
  it("marks the checkpoint's forward-in-time dependents as affected, not the earlier delta", async () => {
    renderHistory()

    await userEvent.hover(screen.getByTestId("delete-btn-2000"))

    // Deltas at 3000/4000 come AFTER the checkpoint in time and depend on it
    // -> affected. The delta at 1000 is BEFORE the checkpoint -> not affected.
    expect(screen.getByTestId("snapshot-row-2000").dataset.affected).toBe("true")
    expect(screen.getByTestId("snapshot-row-3000").dataset.affected).toBe("true")
    expect(screen.getByTestId("snapshot-row-4000").dataset.affected).toBe("true")
    expect(screen.getByTestId("snapshot-row-1000").dataset.affected).toBe("false")
  })

  it("marks only the target itself when hovering a delta with no dependents after it", async () => {
    renderHistory()

    await userEvent.hover(screen.getByTestId("delete-btn-4000"))

    expect(screen.getByTestId("snapshot-row-4000").dataset.affected).toBe("true")
    expect(screen.getByTestId("snapshot-row-3000").dataset.affected).toBe("false")
    expect(screen.getByTestId("snapshot-row-2000").dataset.affected).toBe("false")
    expect(screen.getByTestId("snapshot-row-1000").dataset.affected).toBe("false")
  })

  it("clears the preview on unhover", async () => {
    renderHistory()

    const btn = screen.getByTestId("delete-btn-2000")
    await userEvent.hover(btn)
    expect(screen.getByTestId("snapshot-row-3000").dataset.affected).toBe("true")

    await userEvent.unhover(btn)
    expect(screen.getByTestId("snapshot-row-3000").dataset.affected).toBe("false")
  })
})

describe("SnapshotHistory — delete action", () => {
  it("calls database.deleteSnapshot with the target row's id after confirmation", async () => {
    mockDb.snapshots.where.mockReturnValue({
      equals: () => ({ first: async () => ({ id: 42, timestamp: 2000 }) }),
    })
    vi.stubGlobal("confirm", vi.fn(() => true))

    const { emitted } = renderHistory()
    await userEvent.click(screen.getByTestId("delete-btn-2000"))

    expect(mockDb.deleteSnapshot).toHaveBeenCalledWith(42)
    expect(emitted().snapshotDeleted).toBeTruthy()
    vi.unstubAllGlobals()
  })

  it("does not delete anything when the user cancels the confirmation", async () => {
    vi.stubGlobal("confirm", vi.fn(() => false))

    renderHistory()
    await userEvent.click(screen.getByTestId("delete-btn-2000"))

    expect(mockDb.deleteSnapshot).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})
