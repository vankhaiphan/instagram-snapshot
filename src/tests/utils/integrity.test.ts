import { beforeEach, describe, expect, it, vi } from "vitest"
import type { SnapshotData } from "../../types/database"

const mockDb = {
  getAllTrackedUsers: vi.fn(),
  snapshots: { where: vi.fn() },
}
vi.mock("../../utils/database", () => ({ database: mockDb }))

const { analyzeUserIntegrity, isReportClean, runIntegrityCheck } = await import("../../utils/integrity")

function snapshot(overrides: Partial<SnapshotData>): SnapshotData {
  return {
    belongToId: "u1",
    timestamp: 1000,
    isCheckpoint: 0,
    followers: { add: [], rem: [] },
    following: { add: [], rem: [] },
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe("analyzeUserIntegrity", () => {
  it("reports clean for a checkpoint followed by well-formed deltas", () => {
    const report = analyzeUserIntegrity("u1", [
      snapshot({ timestamp: 1000, isCheckpoint: 1 }),
      snapshot({ timestamp: 2000, isCheckpoint: 0 }),
      snapshot({ timestamp: 3000, isCheckpoint: 0 }),
    ])

    expect(report).toMatchObject({
      uid: "u1",
      snapshotCount: 3,
      checkpointCount: 1,
      hasCheckpoint: true,
      brokenChain: false,
      duplicateTimestamps: [],
    })
    expect(isReportClean(report)).toBe(true)
  })

  it("flags no checkpoint at all (only deltas) as unclean", () => {
    const report = analyzeUserIntegrity("u1", [snapshot({ timestamp: 1000, isCheckpoint: 0 })])
    expect(report.hasCheckpoint).toBe(false)
    expect(report.brokenChain).toBe(true)
    expect(isReportClean(report)).toBe(false)
  })

  it("flags a broken chain when the earliest snapshot isn't a checkpoint, even if a later one is", () => {
    const report = analyzeUserIntegrity("u1", [
      snapshot({ timestamp: 1000, isCheckpoint: 0 }), // orphaned delta before any checkpoint
      snapshot({ timestamp: 2000, isCheckpoint: 1 }),
    ])

    expect(report.hasCheckpoint).toBe(true)
    expect(report.brokenChain).toBe(true)
    expect(isReportClean(report)).toBe(false)
  })

  it("does not flag a broken chain merely because a middle checkpoint is missing", () => {
    // checkpoint@1000, deltas after it, no second checkpoint -- a gap in
    // checkpoint CADENCE doesn't break reconstruction (getFullList always
    // finds the latest checkpoint <= target and replays every delta since).
    const report = analyzeUserIntegrity("u1", [
      snapshot({ timestamp: 1000, isCheckpoint: 1 }),
      snapshot({ timestamp: 2000, isCheckpoint: 0 }),
      snapshot({ timestamp: 3000, isCheckpoint: 0 }),
    ])

    expect(report.brokenChain).toBe(false)
    expect(isReportClean(report)).toBe(true)
  })

  it("is order-independent (sorts input by timestamp itself)", () => {
    const report = analyzeUserIntegrity("u1", [
      snapshot({ timestamp: 3000, isCheckpoint: 0 }),
      snapshot({ timestamp: 1000, isCheckpoint: 1 }),
      snapshot({ timestamp: 2000, isCheckpoint: 0 }),
    ])
    expect(report.brokenChain).toBe(false)
  })

  it("flags duplicate timestamps", () => {
    const report = analyzeUserIntegrity("u1", [
      snapshot({ timestamp: 1000, isCheckpoint: 1 }),
      snapshot({ timestamp: 2000, isCheckpoint: 0 }),
      snapshot({ timestamp: 2000, isCheckpoint: 0 }),
    ])

    expect(report.duplicateTimestamps).toEqual([2000])
    expect(isReportClean(report)).toBe(false)
  })

  it("treats zero snapshots as unclean (no checkpoint) but not broken", () => {
    const report = analyzeUserIntegrity("u1", [])
    expect(report.hasCheckpoint).toBe(false)
    expect(report.brokenChain).toBe(false)
    expect(isReportClean(report)).toBe(false)
  })
})

describe("runIntegrityCheck", () => {
  it("analyzes every tracked user's own snapshots", async () => {
    mockDb.getAllTrackedUsers.mockResolvedValue(["u1", "u2"])
    mockDb.snapshots.where.mockImplementation(() => ({
      equals: (uid: string) => ({
        toArray: async () =>
          uid === "u1"
            ? [snapshot({ belongToId: "u1", timestamp: 1000, isCheckpoint: 1 })]
            : [snapshot({ belongToId: "u2", timestamp: 1000, isCheckpoint: 0 })],
      }),
    }))

    const reports = await runIntegrityCheck()

    expect(reports).toHaveLength(2)
    expect(reports.find(r => r.uid === "u1")?.hasCheckpoint).toBe(true)
    expect(reports.find(r => r.uid === "u2")?.hasCheckpoint).toBe(false)
  })
})
