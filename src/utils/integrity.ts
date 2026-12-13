import { database } from "./database"
import type { SnapshotData } from "../types/database"

export interface UserIntegrityReport {
  uid: string
  snapshotCount: number
  checkpointCount: number
  /** True when the user has one or more checkpoint rows. */
  hasCheckpoint: boolean
  /**
   * True when the user's oldest row is a delta. Such deltas have no
   * checkpoint underneath them, so `getFullList` can't rebuild those points
   * in time.
   */
  brokenChain: boolean
  /** Timestamps (ascending) that more than one of the user's rows share, which makes replay order ambiguous. */
  duplicateTimestamps: number[]
}

/**
 * Inspects the rows of a single user and describes what is wrong with them.
 * Read-only: nothing is fixed here, the dashboard's IntegrityPanel only shows
 * the result.
 */
export function analyzeUserIntegrity(uid: string, snapshotsForUser: SnapshotData[]): UserIntegrityReport {
  const chronological = snapshotsForUser.slice().sort((left, right) => left.timestamp - right.timestamp)

  let checkpointCount = 0
  const rowsPerTimestamp = new Map<number, number>()
  for (const row of chronological) {
    if (row.isCheckpoint === 1) checkpointCount += 1
    rowsPerTimestamp.set(row.timestamp, (rowsPerTimestamp.get(row.timestamp) ?? 0) + 1)
  }

  const duplicateTimestamps: number[] = []
  rowsPerTimestamp.forEach((rows, timestamp) => {
    if (rows > 1) duplicateTimestamps.push(timestamp)
  })

  const oldest = chronological.at(0)
  return {
    uid,
    snapshotCount: chronological.length,
    checkpointCount,
    hasCheckpoint: checkpointCount > 0,
    brokenChain: oldest !== undefined && oldest.isCheckpoint !== 1,
    duplicateTimestamps,
  }
}

/** A report with nothing to flag. */
export function isReportClean(report: UserIntegrityReport): boolean {
  if (!report.hasCheckpoint || report.brokenChain) return false
  return report.duplicateTimestamps.length === 0
}

/** Builds a report for each tracked user. */
export async function runIntegrityCheck(): Promise<UserIntegrityReport[]> {
  const uids = await database.getAllTrackedUsers()
  const checkOne = async (uid: string): Promise<UserIntegrityReport> => {
    const rows = await database.snapshots.where("belongToId").equals(uid).toArray()
    return analyzeUserIntegrity(uid, rows)
  }
  return Promise.all(uids.map(checkOne))
}
