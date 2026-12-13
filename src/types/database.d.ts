import type { CronErrorCategory } from "../constants/status"

// ----------------------------------------------------------------- people

/** Profile details a caller hands to the database; the write time is added by the database itself. */
export interface UserMetadataInput {
  id: string
  username: string
  fullName: string
  avatarURL: string
}

/** A row of the `userMetadata` table: the input fields plus when they were last written. */
export interface UserMetadata {
  id: string
  username: string
  fullName: string
  avatarURL: string
  updatedAt: number
}

/** A profile that has at least one snapshot, as listed in the dashboard. */
export interface TrackedUser extends UserMetadata {
  snapshotCount: number
  lastSnapshot: number | null
}

// -------------------------------------------------------------- snapshots

/** Ids that joined (`add`) and left (`rem`) a list. On a checkpoint, `add` is the whole list. */
export interface SnapshotDiff {
  add: string[]
  rem: string[]
}

/** The follower and following totals the profile displayed at snapshot time; null where it wasn't known. */
export interface ProfileCounts {
  followers: number | null
  following: number | null
}

/** A row of the `snapshots` table. */
export interface SnapshotData {
  id?: number
  belongToId: string
  timestamp: number
  /** 1 for a checkpoint holding full lists, 0 for a delta on the state before it. */
  isCheckpoint: 0 | 1
  followers: SnapshotDiff
  following: SnapshotDiff
  /** Missing on rows written before counts were kept. */
  profileCounts?: ProfileCounts
}

/** A list as the newest snapshot left it, together with the profile count recorded then. */
export interface PreviousList {
  members: UserMetadataInput[]
  profileCount: number | null
}

/** One line of a profile's snapshot history for a single side (followers or following). */
export interface HistoryEntry {
  timestamp: number
  isCheckpoint: boolean
  addedCount: number
  removedCount: number
  /** Size of the full list; present on checkpoints only. */
  totalCount?: number
}

// -------------------------------------------------------------- schedules

export interface CronError {
  category: CronErrorCategory
  message: string
}

/** A row of the `crons` table: one schedule per profile. */
export interface SnapshotCron {
  uid: string
  /** Interval between runs, in hours. */
  interval: number
  lastRun: number
  /** Since when the schedule has been waiting to run; null while it isn't due. */
  dueSince: number | null
  /** True once the current due period has produced its notification. */
  notified: boolean
  /** Why the latest attempt failed, or null if it succeeded. */
  lastError: CronError | null
}

// --------------------------------------------------------------- settings

/** Value type of the `settings` table. Preferences only: credentials never go here. */
export type SettingValue = string | number | boolean
