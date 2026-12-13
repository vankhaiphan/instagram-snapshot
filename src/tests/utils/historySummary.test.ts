import { describe, expect, it } from "vitest"
import { summarizeSide } from "../../utils/historySummary"
import type { HistoryEntry } from "../../types/database"

function checkpoint(timestamp: number, total: number): HistoryEntry {
  return { timestamp, isCheckpoint: true, addedCount: total, removedCount: 0, totalCount: total }
}

function delta(timestamp: number, added: number, removed: number): HistoryEntry {
  return { timestamp, isCheckpoint: false, addedCount: added, removedCount: removed }
}

describe("summarizeSide", () => {
  it("returns nothing for a profile with no snapshots", () => {
    expect(summarizeSide([])).toEqual({ total: null, latest: null })
  })

  it("has a total but no latest change after only the first snapshot", () => {
    expect(summarizeSide([checkpoint(1, 120)])).toEqual({ total: 120, latest: null })
  })

  it("runs the total forward through deltas and reports the newest delta", () => {
    const history = [checkpoint(1, 120), delta(2, 4, 1), delta(3, 3, 1)]
    expect(summarizeSide(history)).toEqual({ total: 125, latest: { added: 3, removed: 1 } })
  })

  it("is order-independent (sorts by timestamp)", () => {
    const history = [delta(3, 3, 1), checkpoint(1, 120), delta(2, 4, 1)]
    expect(summarizeSide(history)).toEqual({ total: 125, latest: { added: 3, removed: 1 } })
  })

  it("resets to a later checkpoint's total, with no per-person change for it", () => {
    const history = [checkpoint(1, 120), delta(2, 4, 1), checkpoint(3, 130)]
    expect(summarizeSide(history)).toEqual({ total: 130, latest: null })
  })
})
