import { beforeEach, describe, expect, it, vi } from "vitest"
import { Database } from "../../utils/database"
import { makeUser, makeUsers, resetFakeIndexedDb } from "./test-helpers"

let db: Database

beforeEach(() => {
  resetFakeIndexedDb()
  db = new Database(`test-db-${Math.random()}`)
})

describe("saveSnapshot — checkpoint/delta decision", () => {
  it("creates a checkpoint on the first snapshot for a user", async () => {
    await db.saveSnapshot("u1", 1000, makeUsers(["f1", "f2"]), makeUsers(["g1"]))

    const rows = await db.snapshots.where("belongToId").equals("u1").toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0].isCheckpoint).toBe(1)
    expect(rows[0].followers.add).toEqual(["f1", "f2"])
    expect(rows[0].following.add).toEqual(["g1"])
  })

  it("creates deltas for snapshots within the checkpoint interval", async () => {
    await db.saveSnapshot("u1", 1000, makeUsers(["f1", "f2"]), [])
    await db.saveSnapshot("u1", 2000, makeUsers(["f1", "f3"]), [])

    const rows = await db.snapshots.where("belongToId").equals("u1").sortBy("timestamp")
    expect(rows).toHaveLength(2)
    expect(rows[1].isCheckpoint).toBe(0)
    expect(rows[1].followers.add).toEqual(["f3"])
    expect(rows[1].followers.rem).toEqual(["f2"])
  })

  it("creates a new checkpoint exactly on the 21st snapshot, not the 20th or 22nd", async () => {
    // Snapshot #1 is always a checkpoint (no prior checkpoint exists), so a
    // 20-snapshot "group" is 1 checkpoint + 19 deltas; the 21st snapshot
    // overall is where snapshotsSinceCheckpoint first reaches 20 and a new
    // checkpoint is created.
    const CHECKPOINT_INTERVAL = 20
    let timestamp = 1000

    await db.saveSnapshot("u1", timestamp, makeUsers(["f0"]), [])
    for (let i = 1; i < CHECKPOINT_INTERVAL - 1; i++) {
      timestamp += 1000
      await db.saveSnapshot("u1", timestamp, makeUsers([`f${i}`]), [])
    }

    const beforeBoundary = await db.snapshots.where("belongToId").equals("u1").sortBy("timestamp")
    expect(beforeBoundary).toHaveLength(CHECKPOINT_INTERVAL - 1) // 1 checkpoint + 18 deltas
    expect(beforeBoundary.at(-1)!.isCheckpoint).toBe(0)

    // 20th snapshot overall: still a delta (count-since-checkpoint was 19).
    timestamp += 1000
    await db.saveSnapshot("u1", timestamp, makeUsers(["still-delta"]), [])
    const at20th = await db.snapshots.where("belongToId").equals("u1").sortBy("timestamp")
    expect(at20th).toHaveLength(CHECKPOINT_INTERVAL)
    expect(at20th.at(-1)!.isCheckpoint).toBe(0)

    // 21st snapshot overall: count-since-checkpoint reached 20 -> new checkpoint.
    timestamp += 1000
    await db.saveSnapshot("u1", timestamp, makeUsers(["new-checkpoint"]), [])
    const at21st = await db.snapshots.where("belongToId").equals("u1").sortBy("timestamp")
    expect(at21st).toHaveLength(CHECKPOINT_INTERVAL + 1)
    expect(at21st.at(-1)!.isCheckpoint).toBe(1)
  })
})

describe("getFullList", () => {
  it("returns an empty set when the user has no snapshots", async () => {
    await expect(db.getFullList("nobody")).resolves.toEqual(new Set())
  })

  it("reconstructs from a checkpoint alone", async () => {
    await db.saveSnapshot("u1", 1000, makeUsers(["f1", "f2"]), makeUsers(["g1"]))

    await expect(db.getFullList("u1", undefined, true)).resolves.toEqual(new Set(["f1", "f2"]))
    await expect(db.getFullList("u1", undefined, false)).resolves.toEqual(new Set(["g1"]))
  })

  it("applies add/rem deltas chronologically on top of the checkpoint", async () => {
    await db.saveSnapshot("u1", 1000, makeUsers(["f1", "f2"]), [])
    await db.saveSnapshot("u1", 2000, makeUsers(["f1", "f3"]), []) // f2 removed, f3 added
    await db.saveSnapshot("u1", 3000, makeUsers(["f3", "f4"]), []) // f1 removed, f4 added

    await expect(db.getFullList("u1")).resolves.toEqual(new Set(["f3", "f4"]))
  })

  it("respects upToTimestamp and ignores later snapshots", async () => {
    await db.saveSnapshot("u1", 1000, makeUsers(["f1"]), [])
    await db.saveSnapshot("u1", 2000, makeUsers(["f1", "f2"]), [])

    await expect(db.getFullList("u1", 1500)).resolves.toEqual(new Set(["f1"]))
  })

  it("isolates state per user", async () => {
    await db.saveSnapshot("u1", 1000, makeUsers(["f1"]), [])
    await db.saveSnapshot("u2", 1000, makeUsers(["f2"]), [])

    await expect(db.getFullList("u1")).resolves.toEqual(new Set(["f1"]))
    await expect(db.getFullList("u2")).resolves.toEqual(new Set(["f2"]))
  })
})

describe("getPreviousList", () => {
  it("returns an empty list and no count when the user has no snapshots", async () => {
    await expect(db.getPreviousList("nobody", true)).resolves.toEqual({ members: [], profileCount: null })
  })

  it("returns the reconstructed latest list with each member's stored profile details", async () => {
    await db.saveSnapshot("u1", 1000, makeUsers(["f1", "f2"]), makeUsers(["g1"]))
    await db.saveSnapshot("u1", 2000, makeUsers(["f2", "f3"]), makeUsers(["g1"]))

    const followers = await db.getPreviousList("u1", true)
    expect(followers.members.sort((a, b) => a.id.localeCompare(b.id))).toEqual([makeUser("f2"), makeUser("f3")])
    await expect(db.getPreviousList("u1", false)).resolves.toMatchObject({ members: [makeUser("g1")] })
  })

  it("returns the profile counts recorded with the latest snapshot", async () => {
    await db.saveSnapshot("u1", 1000, makeUsers(["f1"]), [], { followers: 5, following: 7 })
    await db.saveSnapshot("u1", 2000, makeUsers(["f1"]), [], { followers: 6, following: 8 })

    await expect(db.getPreviousList("u1", true)).resolves.toMatchObject({ profileCount: 6 })
    await expect(db.getPreviousList("u1", false)).resolves.toMatchObject({ profileCount: 8 })
  })

  it("returns no count when the latest snapshot was saved without counts (before they were recorded)", async () => {
    await db.saveSnapshot("u1", 1000, makeUsers(["f1"]), [], { followers: 5, following: 7 })
    await db.saveSnapshot("u1", 2000, makeUsers(["f1"]), [])

    await expect(db.getPreviousList("u1", true)).resolves.toMatchObject({ profileCount: null })
  })

  it("returns empty details for a member with no stored metadata", async () => {
    await db.saveSnapshot("u1", 1000, makeUsers(["f1"]), [])
    await db.userMetadata.delete("f1")

    await expect(db.getPreviousList("u1", true)).resolves.toMatchObject({
      members: [{ id: "f1", username: "", fullName: "", avatarURL: "" }],
    })
  })
})

describe("saveSnapshot — profile counts", () => {
  it("stores the counts on both checkpoint and delta rows", async () => {
    await db.saveSnapshot("u1", 1000, makeUsers(["f1"]), [], { followers: 1, following: null })
    await db.saveSnapshot("u1", 2000, makeUsers(["f1", "f2"]), [], { followers: 2, following: 0 })

    const rows = await db.snapshots.orderBy("id").toArray()
    expect(rows.map(r => [r.isCheckpoint, r.profileCounts])).toEqual([
      [1, { followers: 1, following: null }],
      [0, { followers: 2, following: 0 }],
    ])
  })

  it("rejects invalid counts and writes nothing", async () => {
    await expect(
      db.saveSnapshot("u1", 1000, makeUsers(["f1"]), [], { followers: -1, following: 0 }),
    ).rejects.toThrow("invalid header")
    await expect(db.snapshots.count()).resolves.toBe(0)
  })
})

describe("saveSnapshot — atomicity", () => {
  it("upserts metadata for both followers and following in the same call", async () => {
    await db.saveSnapshot("u1", 1000, [makeUser("f1", { username: "follower_one" })], [
      makeUser("g1", { username: "followed_one" }),
    ])

    const f1 = await db.userMetadata.get("f1")
    const g1 = await db.userMetadata.get("g1")
    expect(f1?.username).toBe("follower_one")
    expect(g1?.username).toBe("followed_one")
  })

  it("leaves zero partial rows when the snapshot write fails mid-transaction", async () => {
    vi.spyOn(db.snapshots, "add").mockRejectedValueOnce(new Error("simulated failure"))

    await expect(
      db.saveSnapshot("u1", 1000, makeUsers(["f1", "f2"]), makeUsers(["g1"])),
    ).rejects.toThrow("simulated failure")

    // The metadata upsert happened earlier in the SAME transaction — it must
    // have been rolled back too, not left behind as an orphaned partial write.
    await expect(db.userMetadata.count()).resolves.toBe(0)
    await expect(db.snapshots.count()).resolves.toBe(0)
  })

  it("rejects a snapshot with an invalid header instead of silently storing garbage", async () => {
    await expect(db.saveSnapshot("", 1000, [], [])).rejects.toThrow(/invalid header/)
    await expect(db.saveSnapshot("u1", -5, [], [])).rejects.toThrow(/invalid header/)
    await expect(db.snapshots.count()).resolves.toBe(0)
  })

  it("drops individually invalid user entries but keeps the rest", async () => {
    const users = [
      makeUser("f1"),
      { id: "", username: "no-id", fullName: "", avatarURL: "" },
      makeUser("f2"),
    ]

    await db.saveSnapshot("u1", 1000, users, [])

    const stored = await db.userMetadata.toArray()
    expect(stored.map(u => u.id).sort()).toEqual(["f1", "f2"])
  })
})

describe("saveSnapshot — concurrency", () => {
  it("stays coherent when two snapshots for the same user are saved concurrently", async () => {
    const [earlier, later] = await Promise.all([
      db.saveSnapshot("u1", 1000, makeUsers(["f1", "f2", "f3"]), []),
      db.saveSnapshot("u1", 2000, makeUsers(["f2", "f3", "f4"]), []),
    ])
    expect(earlier).not.toBe(later)

    const rows = await db.snapshots.where("belongToId").equals("u1").toArray()
    expect(rows).toHaveLength(2)

    // Whichever call physically became the checkpoint vs. delta (IndexedDB
    // serializes the two "rw" transactions, but not necessarily in timestamp
    // order), the reconstructed state must reflect the chronologically last
    // write — that's the invariant that actually matters.
    await expect(db.getFullList("u1")).resolves.toEqual(new Set(["f2", "f3", "f4"]))
  })
})

describe("deleteSnapshot", () => {
  it("deletes a lone checkpoint with no dependents", async () => {
    const id = await db.saveSnapshot("u1", 1000, makeUsers(["f1"]), [])
    await db.deleteSnapshot(id)
    await expect(db.snapshots.count()).resolves.toBe(0)
  })

  it("cascades from a checkpoint to every delta up to (not including) the next checkpoint", async () => {
    const checkpointId = await db.saveSnapshot("u1", 1000, makeUsers(["f1"]), [])
    await db.saveSnapshot("u1", 2000, makeUsers(["f1", "f2"]), [])
    await db.saveSnapshot("u1", 3000, makeUsers(["f1", "f2", "f3"]), [])

    await db.deleteSnapshot(checkpointId)

    await expect(db.snapshots.where("belongToId").equals("u1").count()).resolves.toBe(0)
  })

  it("stops the cascade at the next checkpoint", async () => {
    const checkpointId = await db.saveSnapshot("u1", 1000, makeUsers(["f1"]), [])
    await db.saveSnapshot("u1", 2000, makeUsers(["f1", "f2"]), [])

    // Add enough deltas to force a second checkpoint (interval = 20: this is
    // the 1st checkpoint + 19 deltas so far, so the 21st save becomes a checkpoint).
    let timestamp = 3000
    for (let i = 0; i < 18; i++) {
      await db.saveSnapshot("u1", timestamp, makeUsers(["f1"]), [])
      timestamp += 1000
    }
    const nextCheckpointTimestamp = timestamp
    await db.saveSnapshot("u1", nextCheckpointTimestamp, makeUsers(["f1"]), [])

    const beforeDelete = await db.snapshots.where("belongToId").equals("u1").sortBy("timestamp")
    expect(beforeDelete).toHaveLength(21)
    expect(beforeDelete.at(-1)!.isCheckpoint).toBe(1)

    await db.deleteSnapshot(checkpointId)

    const remaining = await db.snapshots.where("belongToId").equals("u1").sortBy("timestamp")
    expect(remaining).toEqual([expect.objectContaining({ timestamp: nextCheckpointTimestamp, isCheckpoint: 1 })])
  })

  it("deleting a middle delta cascades forward to dependent deltas but leaves the checkpoint before it", async () => {
    // Each delta's add/rem is computed relative to the state built by every
    // prior delta since the last checkpoint — deleting one delta invalidates
    // every later one until the chain re-anchors at the next checkpoint.
    const checkpointId = await db.saveSnapshot("u1", 1000, makeUsers(["f1"]), [])
    const deltaId = await db.saveSnapshot("u1", 2000, makeUsers(["f1", "f2"]), [])
    await db.saveSnapshot("u1", 3000, makeUsers(["f1", "f2", "f3"]), [])

    await db.deleteSnapshot(deltaId)

    const remaining = await db.snapshots.where("belongToId").equals("u1").toArray()
    expect(remaining).toHaveLength(1)
    expect(remaining[0].id).toBe(checkpointId)
  })

  it("is a no-op for a non-existent id", async () => {
    await expect(db.deleteSnapshot(999_999)).resolves.toBeUndefined()
  })

  it("is isolated across users", async () => {
    const idU1 = await db.saveSnapshot("u1", 1000, makeUsers(["f1"]), [])
    await db.saveSnapshot("u2", 1000, makeUsers(["f2"]), [])

    await db.deleteSnapshot(idU1)

    await expect(db.snapshots.where("belongToId").equals("u1").count()).resolves.toBe(0)
    await expect(db.snapshots.where("belongToId").equals("u2").count()).resolves.toBe(1)
  })
})

describe("bulkUpsertUserMetadata", () => {
  it("stores valid entries and returns the accepted count", async () => {
    const count = await db.bulkUpsertUserMetadata(makeUsers(["a", "b"]))
    expect(count).toBe(2)
    await expect(db.userMetadata.count()).resolves.toBe(2)
  })

  it("rejects invalid entries without throwing", async () => {
    const count = await db.bulkUpsertUserMetadata([
      makeUser("a"),
      { id: "", username: "bad", fullName: "", avatarURL: "" },
      { id: "b", username: "", fullName: "", avatarURL: "" },
    ])
    expect(count).toBe(1)
    await expect(db.userMetadata.count()).resolves.toBe(1)
  })

  it("updates an existing entry and bumps updatedAt", async () => {
    await db.bulkUpsertUserMetadata([makeUser("a", { username: "old_name" })])
    const first = await db.userMetadata.get("a")

    await new Promise(resolve => setTimeout(resolve, 5))
    await db.bulkUpsertUserMetadata([makeUser("a", { username: "new_name" })])
    const second = await db.userMetadata.get("a")

    expect(second?.username).toBe("new_name")
    expect(second!.updatedAt).toBeGreaterThanOrEqual(first!.updatedAt)
  })

  it("is a no-op (no throw) for an empty array", async () => {
    await expect(db.bulkUpsertUserMetadata([])).resolves.toBe(0)
  })
})

describe("cron management", () => {
  it("round-trips save/get/delete", async () => {
    await db.saveCron("u1", 24)
    await expect(db.getCron("u1")).resolves.toEqual({
      uid: "u1",
      interval: 24,
      lastRun: 0,
      dueSince: null,
      notified: false,
      lastError: null,
    })

    await db.deleteCron("u1")
    await expect(db.getCron("u1")).resolves.toBeUndefined()
  })

  it("preserves run-state (dueSince/notified/lastError) when re-saving the interval", async () => {
    await db.saveCron("u1", 24)
    await db.updateCronRunState("u1", {
      dueSince: 1000,
      notified: true,
      lastError: { category: "network", message: "boom" },
    })

    await db.saveCron("u1", 48) // user changes the interval, e.g. from the popup

    await expect(db.getCron("u1")).resolves.toEqual({
      uid: "u1",
      interval: 48,
      lastRun: 0,
      dueSince: 1000,
      notified: true,
      lastError: { category: "network", message: "boom" },
    })
  })

  it("lists all crons", async () => {
    await db.saveCron("u1", 24)
    await db.saveCron("u2", 12)
    await expect(db.getAllCrons()).resolves.toHaveLength(2)
  })

  it("rejects an out-of-range interval", async () => {
    await expect(db.saveCron("u1", 0)).rejects.toThrow(/invalid interval/)
    await expect(db.saveCron("u1", 169)).rejects.toThrow(/invalid interval/)
  })

  it("rejects an empty uid", async () => {
    await expect(db.saveCron("", 24)).rejects.toThrow(/invalid uid/)
  })

  describe("updateCronRunState", () => {
    it("merges a partial patch into the existing cron", async () => {
      await db.saveCron("u1", 24)
      await db.updateCronRunState("u1", { dueSince: 5000 })
      await db.updateCronRunState("u1", { notified: true })

      await expect(db.getCron("u1")).resolves.toMatchObject({ dueSince: 5000, notified: true })
    })

    it("is a no-op for a cron that no longer exists", async () => {
      await expect(db.updateCronRunState("ghost", { notified: true })).resolves.toBeUndefined()
    })
  })
})

describe("getSnapshotHistory", () => {
  it("marks checkpoint entries with totalCount and deltas without it", async () => {
    await db.saveSnapshot("u1", 1000, makeUsers(["f1", "f2"]), [])
    await db.saveSnapshot("u1", 2000, makeUsers(["f1", "f2", "f3"]), [])

    const history = await db.getSnapshotHistory("u1", true)
    expect(history).toHaveLength(2)
    expect(history[0]).toMatchObject({ isCheckpoint: true, addedCount: 2, totalCount: 2 })
    expect(history[1]).toMatchObject({ isCheckpoint: false, addedCount: 1, removedCount: 0 })
    expect(history[1].totalCount).toBeUndefined()
  })
})

describe("getAllTrackedUsersWithMetadata / deleteUserData", () => {
  it("lists tracked users with snapshot counts and last-snapshot time", async () => {
    await db.saveSnapshot("u1", 1000, [makeUser("f1")], [])
    await db.saveSnapshot("u1", 2000, [makeUser("f1")], [])

    const tracked = await db.getAllTrackedUsersWithMetadata()
    expect(tracked).toHaveLength(1)
    expect(tracked[0]).toMatchObject({ id: "u1", snapshotCount: 2, lastSnapshot: 2000 })
  })

  it("removes snapshots and cron on deleteUserData, but keeps user metadata", async () => {
    await db.saveSnapshot("u1", 1000, [makeUser("f1")], [])
    await db.saveCron("u1", 24)

    await db.deleteUserData("u1")

    await expect(db.snapshots.where("belongToId").equals("u1").count()).resolves.toBe(0)
    await expect(db.getCron("u1")).resolves.toBeUndefined()
    await expect(db.userMetadata.get("f1")).resolves.toBeDefined()
  })

  describe("getTrackedUser", () => {
    it("returns a single tracked user", async () => {
      await db.saveSnapshot("u1", 1000, [makeUser("f1")], [])

      await expect(db.getTrackedUser("u1")).resolves.toMatchObject({
        id: "u1",
        snapshotCount: 1,
        lastSnapshot: 1000,
      })
    })

    it("returns null for a uid with no snapshots", async () => {
      await expect(db.getTrackedUser("never-tracked")).resolves.toBeNull()
    })
  })
})

describe("settings", () => {
  it("returns the default when a setting was never set", async () => {
    await expect(db.getSetting("autoBackup.enabled", false)).resolves.toBe(false)
  })

  it("round-trips a stored setting", async () => {
    await db.setSetting("autoBackup.enabled", true)
    await expect(db.getSetting("autoBackup.enabled", false)).resolves.toBe(true)
  })

  it("overwrites a previously stored value", async () => {
    await db.setSetting("autoBackup.intervalHours", 12)
    await db.setSetting("autoBackup.intervalHours", 48)
    await expect(db.getSetting("autoBackup.intervalHours", 0)).resolves.toBe(48)
  })
})

describe("exportAllData / replaceAllData", () => {
  it("exports every row of every backup-relevant table", async () => {
    await db.saveSnapshot("u1", 1000, [makeUser("f1")], [])
    await db.saveCron("u1", 24)

    const data = await db.exportAllData()

    expect(data.userMetadata).toHaveLength(1)
    expect(data.snapshots).toHaveLength(1)
    expect(data.crons).toHaveLength(1)
  })

  it("replaceAllData wipes existing data and inserts the new set", async () => {
    await db.saveSnapshot("stale-user", 1000, [makeUser("stale-follower")], [])

    await db.replaceAllData({
      userMetadata: [{ id: "f1", username: "alice", fullName: "", avatarURL: "", updatedAt: 0 }],
      snapshots: [
        { belongToId: "u1", timestamp: 1000, isCheckpoint: 1, followers: { add: ["f1"], rem: [] }, following: { add: [], rem: [] } },
      ],
      crons: [{ uid: "u1", interval: 24, lastRun: 0, dueSince: null, notified: false, lastError: null }],
    })

    await expect(db.snapshots.where("belongToId").equals("stale-user").count()).resolves.toBe(0)
    await expect(db.snapshots.where("belongToId").equals("u1").count()).resolves.toBe(1)
    await expect(db.userMetadata.get("stale-follower")).resolves.toBeUndefined()
    await expect(db.userMetadata.get("f1")).resolves.toBeDefined()
    await expect(db.getCron("u1")).resolves.toMatchObject({ interval: 24 })
  })

  it("replaceAllData replaces settings when given", async () => {
    await db.setSetting("autoBackup.enabled", false)
    await db.setSetting("autoBackup.intervalHours", 48)

    await db.replaceAllData({ userMetadata: [], snapshots: [], crons: [], settings: [{ key: "autoBackup.enabled", value: true }] })

    await expect(db.getSetting("autoBackup.enabled", false)).resolves.toBe(true)
    await expect(db.settings.get("autoBackup.intervalHours")).resolves.toBeUndefined()
  })

  it("replaceAllData leaves settings untouched when not given", async () => {
    await db.setSetting("autoBackup.enabled", true)

    await db.replaceAllData({ userMetadata: [], snapshots: [], crons: [] })

    await expect(db.getSetting("autoBackup.enabled", false)).resolves.toBe(true)
  })

  it("replaceAllData is atomic: a failing settings write leaves every table as it was", async () => {
    await db.saveSnapshot("u1", 1000, [makeUser("f1")], [])
    await db.setSetting("autoBackup.enabled", true)
    vi.spyOn(db.settings, "bulkPut").mockRejectedValueOnce(new Error("disk full"))

    await expect(
      db.replaceAllData({
        userMetadata: [{ id: "f9", username: "z", fullName: "", avatarURL: "", updatedAt: 0 }],
        snapshots: [],
        crons: [],
        settings: [{ key: "autoBackup.enabled", value: false }],
      }),
    ).rejects.toThrow("disk full")

    await expect(db.snapshots.where("belongToId").equals("u1").count()).resolves.toBe(1)
    await expect(db.userMetadata.get("f1")).resolves.toBeDefined()
    await expect(db.userMetadata.get("f9")).resolves.toBeUndefined()
    await expect(db.getSetting("autoBackup.enabled", false)).resolves.toBe(true)
  })

  it("replaceAllData tolerates empty tables", async () => {
    await db.saveSnapshot("u1", 1000, [makeUser("f1")], [])

    await db.replaceAllData({ userMetadata: [], snapshots: [], crons: [] })

    await expect(db.snapshots.count()).resolves.toBe(0)
    await expect(db.userMetadata.count()).resolves.toBe(0)
    await expect(db.crons.count()).resolves.toBe(0)
  })
})
