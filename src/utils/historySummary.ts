import type { HistoryEntry } from "../types/database"

export interface SideSummary {
  /** List size after the newest snapshot, or null with no snapshots. */
  total: number | null
  /**
   * Who came and went in the newest snapshot. Null when the newest snapshot
   * is a full checkpoint (the first one, or a periodic re-checkpoint): those
   * store the whole list, not a change against the previous snapshot.
   */
  latest: { added: number, removed: number } | null
}

/** Current total and newest change for one side (followers or following) of a profile's history. */
export function summarizeSide(history: HistoryEntry[]): SideSummary {
  const chronological = [...history].sort((a, b) => a.timestamp - b.timestamp)
  let total: number | null = null
  for (const entry of chronological) {
    total = entry.totalCount ?? (total ?? 0) + entry.addedCount - entry.removedCount
  }

  const newest = chronological.at(-1)
  const latest = newest && !newest.isCheckpoint ? { added: newest.addedCount, removed: newest.removedCount } : null
  return { total, latest }
}
