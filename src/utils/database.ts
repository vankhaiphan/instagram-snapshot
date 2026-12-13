import { Dexie, type Table } from "dexie"
import type { z } from "zod"
import { createLogger } from "./logger"
import { cronIntervalSchema, snapshotHeaderSchema, userIdSchema, userMetadataInputSchema } from "./schemas"
import type {
  HistoryEntry,
  PreviousList,
  ProfileCounts,
  SettingValue,
  SnapshotCron,
  SnapshotData,
  SnapshotDiff,
  TrackedUser,
  UserMetadata,
  UserMetadataInput,
} from "../types/database"

/**
 * Size of one chain: a checkpoint row plus the deltas stacked on it. Once a
 * chain holds this many rows, the next save opens a new chain with a fresh
 * checkpoint (so snapshots #1, #21, #41, ... are checkpoints).
 */
const CHECKPOINT_INTERVAL = 20

// Schema revisions, in the order they shipped. Never renumber these.
const SCHEMA_INITIAL = 1
const SCHEMA_CRON_RUN_STATE = 2
const SCHEMA_SETTINGS = 3

const log = createLogger("Database")

type ListSide = "followers" | "following"

interface SettingRow {
  key: string
  value: SettingValue
}

/**
 * The rows needed to rebuild a list at some moment: the newest checkpoint at
 * or before it, and every row of the same user from that checkpoint's
 * timestamp up to the moment (both ends included, checkpoint among them).
 */
interface Chain {
  base: SnapshotData
  rows: SnapshotData[]
}

/** Parses `value` or throws an error whose message starts with `label`. */
function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const outcome = schema.safeParse(value)
  if (outcome.success) return outcome.data
  throw new Error(`${label} (${JSON.stringify(outcome.error.issues)})`)
}

/** Returns the entries that pass the input schema; each one that doesn't is logged and dropped. */
function keepValidUsers(entries: UserMetadataInput[], where: string): UserMetadataInput[] {
  return entries.flatMap((entry) => {
    const check = userMetadataInputSchema.safeParse(entry)
    if (check.success) return [check.data]
    log.warn(`Rejected invalid user metadata entry in ${where}`, check.error.issues)
    return []
  })
}

function withTimestamp(users: UserMetadataInput[], at: number): UserMetadata[] {
  return users.map(user => ({ ...user, updatedAt: at }))
}

/** What changed between the set `before` and the list `after`, in `after`'s / `before`'s order. */
function diffAgainst(before: Set<string>, after: string[]): SnapshotDiff {
  const afterSet = new Set(after)
  return {
    add: after.filter(id => !before.has(id)),
    rem: [...before].filter(id => !afterSet.has(id)),
  }
}

/** Rebuilds one side of the list by starting from the chain's checkpoint and applying each later delta in order. */
function replay(chain: Chain, side: ListSide): Set<string> {
  const members = new Set(chain.base[side].add)
  for (const row of chain.rows) {
    // Rows sharing the checkpoint's timestamp (the checkpoint itself included) are not deltas on top of it.
    if (row.timestamp <= chain.base.timestamp) continue
    for (const id of row[side].add) members.add(id)
    for (const id of row[side].rem) members.delete(id)
  }
  return members
}

export class Database extends Dexie {
  userMetadata!: Table<UserMetadata, string>
  snapshots!: Table<SnapshotData, number>
  crons!: Table<SnapshotCron, string>
  /** App preferences (auto-backup switch and interval, ...). Nothing secret is ever written here. */
  settings!: Table<SettingRow, string>

  constructor(name = "InstagramSnapshotDB") {
    super(name)

    this.version(SCHEMA_INITIAL).stores({
      userMetadata: "id, username",
      snapshots: "++id, belongToId, [belongToId+timestamp], [belongToId+isCheckpoint+timestamp]",
      crons: "uid, lastRun",
    })

    // Revision 2 gave schedules their run state. The new fields are plain
    // (unindexed) properties, so the upgrade only backfills them on old rows.
    this.version(SCHEMA_CRON_RUN_STATE)
      .stores({
        crons: "uid, lastRun",
      })
      .upgrade(async (tx) => {
        await tx
          .table("crons")
          .toCollection()
          .modify((row) => {
            row.dueSince ??= null
            row.notified ??= false
            row.lastError ??= null
          })
      })

    // Revision 3 added the key/value table for preferences.
    this.version(SCHEMA_SETTINGS).stores({
      settings: "key",
    })
  }

  // ---------------------------------------------------------------- snapshots

  /**
   * Writes one snapshot. The metadata of everyone on either list and the new
   * checkpoint or delta row are written inside a single transaction, so any
   * failure (invalid data, an exception, a full disk) leaves nothing behind.
   */
  async saveSnapshot(
    uid: string,
    timestamp: number,
    followers: UserMetadataInput[],
    following: UserMetadataInput[],
    profileCounts?: ProfileCounts,
  ): Promise<number> {
    const header = parseOrThrow(
      snapshotHeaderSchema,
      { uid, timestamp, profileCounts },
      "saveSnapshot: invalid header",
    )
    const acceptedFollowers = keepValidUsers(followers, "saveSnapshot:followers")
    const acceptedFollowing = keepValidUsers(following, "saveSnapshot:following")
    const nextFollowers = acceptedFollowers.map(user => user.id)
    const nextFollowing = acceptedFollowing.map(user => user.id)

    return this.transaction("rw", this.snapshots, this.userMetadata, async () => {
      const people = withTimestamp([...acceptedFollowers, ...acceptedFollowing], Date.now())
      if (people.length > 0) {
        await this.userMetadata.bulkPut(people)
      }

      const chain = await this.chainAt(uid, timestamp)
      const startsNewChain = chain === null || chain.rows.length >= CHECKPOINT_INTERVAL

      const row: SnapshotData = startsNewChain
        ? { belongToId: uid, timestamp, isCheckpoint: 1, followers: { add: nextFollowers, rem: [] }, following: { add: nextFollowing, rem: [] } }
        : {
          belongToId: uid, timestamp, isCheckpoint: 0,
          followers: diffAgainst(replay(chain, "followers"), nextFollowers),
          following: diffAgainst(replay(chain, "following"), nextFollowing),
        }

      // Kept so the following snapshot can tell real departures from accounts Instagram hides.
      if (header.profileCounts) {
        row.profileCounts = header.profileCounts
      }

      return this.snapshots.add(row)
    })
  }

  /** Newest checkpoint of `uid` whose timestamp is not after `at`. */
  private newestCheckpoint(uid: string, at: number): Promise<SnapshotData | undefined> {
    return this.snapshots
      .where("[belongToId+isCheckpoint+timestamp]")
      .between([uid, 1, Dexie.minKey], [uid, 1, at], true, true)
      .last()
  }

  /** The chain in effect at `at`, or null when `uid` has no checkpoint by then. */
  private async chainAt(uid: string, at: number): Promise<Chain | null> {
    const base = await this.newestCheckpoint(uid, at)
    if (!base) return null
    const rows = await this.snapshots
      .where("[belongToId+timestamp]")
      .between([uid, base.timestamp], [uid, at], true, true)
      .toArray()
    return { base, rows }
  }

  /** Most recent row of `uid`, whatever its kind. */
  private newestRow(uid: string): Promise<SnapshotData | undefined> {
    return this.snapshots
      .where("[belongToId+timestamp]")
      .between([uid, Dexie.minKey], [uid, Dexie.maxKey])
      .last()
  }

  private countRows(uid: string): Promise<number> {
    return this.snapshots.where("belongToId").equals(uid).count()
  }

  /** The follower (or following) ids of `uid` as of `upToTimestamp`, or as of now when omitted. */
  async getFullList(uid: string, upToTimestamp?: number, isFollowers = true): Promise<Set<string>> {
    const at = upToTimestamp ?? Date.now()
    return this.transaction("r", this.snapshots, async () => {
      const chain = await this.chainAt(uid, at)
      return chain ? replay(chain, isFollowers ? "followers" : "following") : new Set<string>()
    })
  }

  /**
   * The current list of `uid` with whatever profile details are stored for
   * each member, plus the count the profile showed at the newest snapshot.
   * Members without stored details get empty strings. The count is null when
   * there is no snapshot, or when the newest one predates recorded counts.
   */
  async getPreviousList(uid: string, isFollowers: boolean): Promise<PreviousList> {
    const side: ListSide = isFollowers ? "followers" : "following"
    const ids = Array.from(await this.getFullList(uid, undefined, isFollowers))
    const stored = await this.userMetadata.bulkGet(ids)
    const newest = await this.newestRow(uid)

    const members: UserMetadataInput[] = ids.map((id, index) => {
      const known = stored[index]
      return {
        id,
        username: known?.username ?? "",
        fullName: known?.fullName ?? "",
        avatarURL: known?.avatarURL ?? "",
      }
    })
    return { members, profileCount: newest?.profileCounts?.[side] ?? null }
  }

  /**
   * Removes a snapshot together with the rows that can't be rebuilt without
   * it: every following delta of the same user, stopping before the next
   * checkpoint.
   */
  async deleteSnapshot(id: number): Promise<void> {
    await this.transaction("rw", this.snapshots, async () => {
      const victim = await this.snapshots.get(id)
      if (victim === undefined) return

      const owner = victim.belongToId
      const fromTarget = await this.snapshots
        .where("[belongToId+timestamp]")
        .between([owner, victim.timestamp], [owner, Dexie.maxKey])
        .toArray()

      const doomed: number[] = []
      for (const row of fromTarget) {
        if (row.id !== id && row.isCheckpoint) break
        doomed.push(row.id!)
      }
      if (doomed.length === 0) return

      await this.snapshots.bulkDelete(doomed)
      log.info(`Removed ${doomed.length} snapshot row(s) belonging to ${owner}`)
    })
  }

  async getSnapshotHistory(uid: string, isFollowers = true): Promise<HistoryEntry[]> {
    const side: ListSide = isFollowers ? "followers" : "following"
    const rows = await this.snapshots.where("belongToId").equals(uid).sortBy("timestamp")

    const history: HistoryEntry[] = []
    for (const row of rows) {
      const change = row[side]
      const full = row.isCheckpoint === 1
      history.push({
        timestamp: row.timestamp,
        isCheckpoint: full,
        addedCount: change.add.length,
        removedCount: change.rem.length,
        totalCount: full ? change.add.length : undefined,
      })
    }
    return history
  }

  // ------------------------------------------------------- people & tracking

  /** Upserts profile details on their own, outside any snapshot (e.g. after visiting a profile page). */
  async bulkUpsertUserMetadata(users: UserMetadataInput[]): Promise<number> {
    const accepted = keepValidUsers(users, "bulkUpsertUserMetadata")
    if (accepted.length === 0) return 0

    const rows = withTimestamp(accepted, Date.now())
    await this.transaction("rw", this.userMetadata, async () => {
      await this.userMetadata.bulkPut(rows)
    })
    return accepted.length
  }

  async getAllTrackedUsers(): Promise<string[]> {
    const owners = await this.snapshots.orderBy("belongToId").uniqueKeys()
    return owners as string[]
  }

  private async describeTracked(uid: string, knownCount?: number): Promise<TrackedUser> {
    const [profile, snapshotCount, newest] = await Promise.all([
      this.userMetadata.get(uid),
      knownCount ?? this.countRows(uid),
      this.newestRow(uid),
    ])
    return {
      id: uid,
      username: profile?.username ?? "Unknown",
      fullName: profile?.fullName ?? "",
      avatarURL: profile?.avatarURL ?? "",
      updatedAt: profile?.updatedAt ?? 0,
      snapshotCount,
      lastSnapshot: newest?.timestamp ?? null,
    }
  }

  async getAllTrackedUsersWithMetadata(): Promise<TrackedUser[]> {
    const uids = await this.getAllTrackedUsers()
    return Promise.all(uids.map(uid => this.describeTracked(uid)))
  }

  /** One tracked user, or `null` when `uid` has no snapshot yet. */
  async getTrackedUser(uid: string): Promise<TrackedUser | null> {
    const total = await this.countRows(uid)
    return total === 0 ? null : this.describeTracked(uid, total)
  }

  /** Drops every snapshot and the schedule of `uid`. Stored profile details stay. */
  async deleteUserData(uid: string): Promise<void> {
    return this.transaction("rw", this.snapshots, this.crons, async () => {
      await this.snapshots.where({ belongToId: uid }).delete()
      await this.crons.delete(uid)
    })
  }

  // ---------------------------------------------------------------- schedules

  async getCron(uid: string): Promise<SnapshotCron | undefined> {
    return this.crons.get(uid)
  }

  async getAllCrons(): Promise<SnapshotCron[]> {
    return this.crons.toArray()
  }

  /**
   * Creates or reconfigures the schedule of `uid`. Only the configuration is
   * set here; any run state already recorded for it is carried over.
   */
  async saveCron(uid: string, interval: number, lastRun = 0): Promise<void> {
    const key = parseOrThrow(userIdSchema, uid, "saveCron: invalid uid")
    const hours = parseOrThrow(cronIntervalSchema, interval, "saveCron: invalid interval")

    const current = await this.crons.get(key)
    const next: SnapshotCron = {
      uid: key,
      interval: hours,
      lastRun,
      dueSince: current?.dueSince ?? null,
      notified: current?.notified ?? false,
      lastError: current?.lastError ?? null,
    }
    await this.crons.put(next)
  }

  async deleteCron(uid: string): Promise<void> {
    await this.crons.delete(uid)
  }

  /**
   * Run-state bookkeeping for the scheduler and runner; user-facing edits go
   * through `saveCron`. Does nothing if the schedule has been removed.
   */
  async updateCronRunState(
    uid: string,
    patch: Partial<Pick<SnapshotCron, "lastRun" | "dueSince" | "notified" | "lastError">>,
  ): Promise<void> {
    const current = await this.crons.get(uid)
    if (current === undefined) return
    await this.crons.put(Object.assign({}, current, patch))
  }

  // ----------------------------------------------------------------- settings

  async getSetting<T extends SettingValue>(key: string, defaultValue: T): Promise<T> {
    const stored = await this.settings.get(key)
    if (stored === undefined) return defaultValue
    return stored.value as T
  }

  async setSetting(key: string, value: SettingValue): Promise<void> {
    await this.settings.put({ key, value })
  }

  // ------------------------------------------------------------------ backup

  /** All rows of the tables a backup carries (read by `utils/backup.ts`). */
  async exportAllData(): Promise<{
    userMetadata: UserMetadata[]
    snapshots: SnapshotData[]
    crons: SnapshotCron[]
    settings: { key: string, value: SettingValue }[]
  }> {
    const tables = await Promise.all([
      this.userMetadata.toArray(),
      this.snapshots.toArray(),
      this.crons.toArray(),
      this.settings.toArray(),
    ])
    return {
      userMetadata: tables[0],
      snapshots: tables[1],
      crons: tables[2],
      settings: tables[3],
    }
  }

  /**
   * Restore path of `utils/backup.ts`: empties and refills `userMetadata`,
   * `snapshots` and `crons` in one transaction. `settings` joins that same
   * transaction only when the backup has it (format v2 and later); a v1
   * backup carries no settings, so the current ones survive.
   */
  async replaceAllData(data: {
    userMetadata: UserMetadata[]
    snapshots: SnapshotData[]
    crons: SnapshotCron[]
    settings?: { key: string, value: SettingValue }[]
  }): Promise<void> {
    const incomingSettings = data.settings
    const tables = [this.userMetadata, this.snapshots, this.crons, this.settings]

    return this.transaction("rw", tables, async () => {
      const wipes: Promise<void>[] = [this.userMetadata.clear(), this.snapshots.clear(), this.crons.clear()]
      if (incomingSettings) wipes.push(this.settings.clear())
      await Promise.all(wipes)

      const fills: Promise<unknown>[] = []
      if (data.userMetadata.length > 0) fills.push(this.userMetadata.bulkPut(data.userMetadata))
      if (data.snapshots.length > 0) fills.push(this.snapshots.bulkPut(data.snapshots))
      if (data.crons.length > 0) fills.push(this.crons.bulkPut(data.crons))
      if (incomingSettings && incomingSettings.length > 0) fills.push(this.settings.bulkPut(incomingSettings))
      await Promise.all(fills)
    })
  }
}

export const database = new Database()
