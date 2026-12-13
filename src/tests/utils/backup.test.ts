import { beforeEach, describe, expect, it, vi } from "vitest"
import { Database } from "../../utils/database"
import { resetFakeIndexedDb } from "./test-helpers"
import {
  buildBackup,
  importBackupWithSafetyNet,
  parseBackupFile,
  restoreBackup,
  serializeBackup,
} from "../../utils/backup"
import { CURRENT_BACKUP_VERSION } from "../../utils/schemas"

let db: Database

// backup.ts operates on the singleton `database` export, so point that
// singleton at a fresh per-test instance rather than mocking the module.
vi.mock("../../utils/database", async () => {
  const actual = await vi.importActual<typeof import("../../utils/database")>("../../utils/database")
  return {
    ...actual,
    get database() {
      return db
    },
  }
})

beforeEach(() => {
  resetFakeIndexedDb()
  db = new Database(`test-backup-db-${Math.random()}`)
})

describe("buildBackup / serializeBackup", () => {
  it("builds a versioned backup with every table's rows", async () => {
    await db.saveSnapshot("u1", 1000, [{ id: "f1", username: "alice", fullName: "", avatarURL: "" }], [])
    await db.saveCron("u1", 24)

    const backup = await buildBackup()

    expect(backup.version).toBe(CURRENT_BACKUP_VERSION)
    expect(backup.exportedAt).toBeGreaterThan(0)
    expect(backup.userMetadata).toHaveLength(1)
    expect(backup.snapshots).toHaveLength(1)
    expect(backup.crons).toHaveLength(1)
  })

  it("serializes to valid, parseable JSON", async () => {
    const backup = await buildBackup()
    const json = serializeBackup(backup)
    expect(() => JSON.parse(json)).not.toThrow()
  })
})

describe("parseBackupFile", () => {
  it("round-trips a real backup through serialize -> parse", async () => {
    await db.saveSnapshot("u1", 1000, [{ id: "f1", username: "alice", fullName: "", avatarURL: "" }], [])
    const backup = await buildBackup()

    const parsed = parseBackupFile(serializeBackup(backup))
    expect(parsed).toEqual(backup)
  })

  it("keeps the profile counts saved with a snapshot through serialize -> parse", async () => {
    await db.saveSnapshot("u1", 1000, [{ id: "f1", username: "alice", fullName: "", avatarURL: "" }], [], {
      followers: 1,
      following: null,
    })

    const parsed = parseBackupFile(serializeBackup(await buildBackup()))

    expect(parsed.snapshots[0].profileCounts).toEqual({ followers: 1, following: null })
  })

  it("rejects invalid JSON", () => {
    expect(() => parseBackupFile("{not json")).toThrow(/valid JSON/)
  })

  it("rejects a missing/unknown version", () => {
    expect(() =>
      parseBackupFile(JSON.stringify({ version: 999, exportedAt: 1, userMetadata: [], snapshots: [], crons: [] })),
    ).toThrow(/valid InstagramSnapshot backup/)
  })

  it("rejects a malformed row inside an otherwise-plausible file", () => {
    const malformed = {
      version: 1,
      exportedAt: Date.now(),
      userMetadata: [],
      snapshots: [{ belongToId: "u1", timestamp: -5, isCheckpoint: 1, followers: { add: [], rem: [] }, following: { add: [], rem: [] } }],
      crons: [],
    }
    expect(() => parseBackupFile(JSON.stringify(malformed))).toThrow(/valid InstagramSnapshot backup/)
  })

  it("rejects a file missing required tables entirely", () => {
    expect(() => parseBackupFile(JSON.stringify({ version: 1, exportedAt: 1 }))).toThrow()
  })
})

describe("settings in backups", () => {
  const emptyTables = { exportedAt: 1, userMetadata: [], snapshots: [], crons: [] }

  it("buildBackup includes the settings table", async () => {
    await db.setSetting("autoBackup.enabled", true)
    await db.setSetting("autoBackup.intervalHours", 12)

    const backup = await buildBackup()

    expect(backup.version).toBe(2)
    expect(backup.version === 2 && backup.settings).toEqual(
      expect.arrayContaining([
        { key: "autoBackup.enabled", value: true },
        { key: "autoBackup.intervalHours", value: 12 },
      ]),
    )
  })

  it("buildBackup drops (rather than fails on) a stored setting that isn't valid", async () => {
    await db.setSetting("autoBackup.enabled", true)
    await db.setSetting("someday.unknownKey", "x")

    const backup = await buildBackup()

    expect(backup.version === 2 && backup.settings).toEqual([{ key: "autoBackup.enabled", value: true }])
  })

  it("still accepts a legacy v1 file (no settings)", () => {
    expect(parseBackupFile(JSON.stringify({ version: 1, ...emptyTables })).version).toBe(1)
  })

  it("rejects a v2 file without a settings array", () => {
    expect(() => parseBackupFile(JSON.stringify({ version: 2, ...emptyTables }))).toThrow(/valid InstagramSnapshot backup/)
  })

  it("rejects an unknown setting key", () => {
    const file = { version: 2, ...emptyTables, settings: [{ key: "evil.key", value: "x" }] }
    expect(() => parseBackupFile(JSON.stringify(file))).toThrow(/valid InstagramSnapshot backup/)
  })

  it("rejects an out-of-range auto-backup interval", () => {
    const file = { version: 2, ...emptyTables, settings: [{ key: "autoBackup.intervalHours", value: 0 }] }
    expect(() => parseBackupFile(JSON.stringify(file))).toThrow(/valid InstagramSnapshot backup/)
  })

  it("rejects a setting value of the wrong type", () => {
    const file = { version: 2, ...emptyTables, settings: [{ key: "autoBackup.enabled", value: "yes" }] }
    expect(() => parseBackupFile(JSON.stringify(file))).toThrow(/valid InstagramSnapshot backup/)
  })

  it("restoring a v2 file replaces settings", async () => {
    await db.setSetting("autoBackup.enabled", false)
    await db.setSetting("autoBackup.intervalHours", 48)

    await restoreBackup({ version: 2, ...emptyTables, settings: [{ key: "autoBackup.enabled", value: true }] })

    await expect(db.getSetting("autoBackup.enabled", false)).resolves.toBe(true)
    // Not in the file -> wiped, so it falls back to the default.
    await expect(db.getSetting("autoBackup.intervalHours", 24)).resolves.toBe(24)
  })

  it("restoring a legacy v1 file leaves current settings untouched", async () => {
    await db.setSetting("autoBackup.enabled", true)

    await restoreBackup({ version: 1, ...emptyTables })

    await expect(db.getSetting("autoBackup.enabled", false)).resolves.toBe(true)
  })

  it("round-trips settings through export -> import", async () => {
    await db.setSetting("autoBackup.enabled", true)
    await db.setSetting("autoBackup.intervalHours", 6)
    const json = serializeBackup(await buildBackup())

    resetFakeIndexedDb()
    db = new Database(`test-backup-db-reinstalled-${Math.random()}`)
    await importBackupWithSafetyNet(json, () => {})

    await expect(db.getSetting("autoBackup.enabled", false)).resolves.toBe(true)
    await expect(db.getSetting("autoBackup.intervalHours", 24)).resolves.toBe(6)
  })
})

describe("restoreBackup", () => {
  it("fully replaces existing data", async () => {
    await db.saveSnapshot("stale-user", 1000, [{ id: "stale-f", username: "x", fullName: "", avatarURL: "" }], [])

    await restoreBackup({
      version: 1,
      exportedAt: Date.now(),
      userMetadata: [{ id: "f1", username: "alice", fullName: "", avatarURL: "", updatedAt: 0 }],
      snapshots: [
        { belongToId: "u1", timestamp: 1000, isCheckpoint: 1, followers: { add: ["f1"], rem: [] }, following: { add: [], rem: [] } },
      ],
      crons: [],
    })

    await expect(db.snapshots.where("belongToId").equals("stale-user").count()).resolves.toBe(0)
    await expect(db.snapshots.where("belongToId").equals("u1").count()).resolves.toBe(1)
  })
})

describe("importBackupWithSafetyNet", () => {
  it("builds the safety net from CURRENT data before restoring, in that order", async () => {
    await db.saveSnapshot("current-user", 1000, [{ id: "current-f", username: "x", fullName: "", avatarURL: "" }], [])

    const incoming = {
      version: 1 as const,
      exportedAt: Date.now(),
      userMetadata: [],
      snapshots: [
        { belongToId: "incoming-user", timestamp: 2000, isCheckpoint: 1 as const, followers: { add: [], rem: [] }, following: { add: [], rem: [] } },
      ],
      crons: [],
    }

    const safetyNetCallback = vi.fn(async (safetyNet) => {
      // At the moment the safety net is handed over, the CURRENT data must
      // still be intact (restore hasn't happened yet).
      expect(safetyNet.snapshots.some((s: { belongToId: string }) => s.belongToId === "current-user")).toBe(true)
      await expect(db.snapshots.where("belongToId").equals("current-user").count()).resolves.toBe(1)
    })

    await importBackupWithSafetyNet(JSON.stringify(incoming), safetyNetCallback)

    expect(safetyNetCallback).toHaveBeenCalledTimes(1)
    // After the whole flow, the incoming data has replaced the current data.
    await expect(db.snapshots.where("belongToId").equals("current-user").count()).resolves.toBe(0)
    await expect(db.snapshots.where("belongToId").equals("incoming-user").count()).resolves.toBe(1)
  })

  it("does not build a safety net or touch anything when the incoming file is invalid", async () => {
    await db.saveSnapshot("current-user", 1000, [{ id: "current-f", username: "x", fullName: "", avatarURL: "" }], [])
    const safetyNetCallback = vi.fn()

    await expect(importBackupWithSafetyNet("{not json", safetyNetCallback)).rejects.toThrow(/valid JSON/)

    expect(safetyNetCallback).not.toHaveBeenCalled()
    await expect(db.snapshots.where("belongToId").equals("current-user").count()).resolves.toBe(1)
  })
})
