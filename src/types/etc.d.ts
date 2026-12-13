/** How one list (followers or following) changed in a single snapshot. */
export interface DiffCounts {
  /** People who appeared since the previous snapshot. */
  addedCount: number
  /** People who disappeared since the previous snapshot. */
  removedCount: number
  /** Size of the whole list; present on checkpoint snapshots only. */
  totalCount?: number
}

/**
 * A row of the dashboard history, where the follower and following changes
 * captured at the same moment are shown side by side.
 */
export interface CombinedHistoryEntry {
  /** When the snapshot was taken (epoch ms). */
  timestamp: number
  /** True when this snapshot stored the full lists rather than a delta. */
  isCheckpoint: boolean
  followers: DiffCounts
  following: DiffCounts
}
