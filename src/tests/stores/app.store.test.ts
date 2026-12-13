import { createPinia, setActivePinia } from "pinia"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { resetMockBrowser } from "../mock-browser"

const mockDb = {
  getAllTrackedUsersWithMetadata: vi.fn(),
  deleteUserData: vi.fn(),
  getAllCrons: vi.fn(),
  saveCron: vi.fn(),
  deleteCron: vi.fn(),
}
vi.mock("../../utils/database", () => ({ database: mockDb }))

const { useAppStore } = await import("../../stores/app.store")

beforeEach(() => {
  resetMockBrowser()
  setActivePinia(createPinia())
  mockDb.getAllTrackedUsersWithMetadata.mockResolvedValue([])
  mockDb.deleteUserData.mockResolvedValue(undefined)
  mockDb.getAllCrons.mockResolvedValue([])
  mockDb.saveCron.mockResolvedValue(undefined)
  mockDb.deleteCron.mockResolvedValue(undefined)
})

describe("useAppStore — locks", () => {
  it("loads an empty lock map when nothing is locked", async () => {
    const store = useAppStore()
    await store.loadLocks()
    expect(store.activeLocks).toEqual({})
    expect(store.locksLoaded).toBe(true)
  })

  it("tryLockUser acquires a lock and refreshes activeLocks", async () => {
    const store = useAppStore()
    const acquired = await store.tryLockUser("u1")

    expect(acquired).toBe(true)
    expect(store.activeLocks).toHaveProperty("u1")
  })

  it("tryLockUser refuses a re-acquisition and still reflects the current state", async () => {
    const store = useAppStore()
    await store.tryLockUser("u1")
    const second = await store.tryLockUser("u1")

    expect(second).toBe(false)
    expect(store.activeLocks).toHaveProperty("u1")
  })

  it("unlockUser releases the lock and refreshes activeLocks", async () => {
    const store = useAppStore()
    await store.tryLockUser("u1")
    await store.unlockUser("u1")

    expect(store.activeLocks).not.toHaveProperty("u1")
  })
})

describe("useAppStore — tracked users", () => {
  it("loads tracked users from the database", async () => {
    mockDb.getAllTrackedUsersWithMetadata.mockResolvedValue([
      { id: "u1", username: "alice", fullName: "", avatarURL: "", updatedAt: 0, snapshotCount: 2, lastSnapshot: 1000 },
    ])

    const store = useAppStore()
    await store.loadTrackedUsers()

    expect(store.trackedUsers).toHaveLength(1)
    expect(store.trackedUsersLoaded).toBe(true)
  })

  it("propagates and does not swallow a database error", async () => {
    mockDb.getAllTrackedUsersWithMetadata.mockRejectedValueOnce(new Error("db exploded"))
    const store = useAppStore()

    await expect(store.loadTrackedUsers()).rejects.toThrow("db exploded")
    expect(store.trackedUsersLoaded).toBe(false)
  })

  it("deleteTrackedUser removes the user and any of their crons from local state", async () => {
    mockDb.getAllTrackedUsersWithMetadata.mockResolvedValue([
      { id: "u1", username: "alice", fullName: "", avatarURL: "", updatedAt: 0, snapshotCount: 1, lastSnapshot: 1 },
      { id: "u2", username: "bob", fullName: "", avatarURL: "", updatedAt: 0, snapshotCount: 1, lastSnapshot: 1 },
    ])
    mockDb.getAllCrons.mockResolvedValue([
      { uid: "u1", interval: 24, lastRun: 0, dueSince: null, notified: false, lastError: null },
    ])

    const store = useAppStore()
    await store.loadTrackedUsers()
    await store.loadSnapshotCrons()

    await store.deleteTrackedUser("u1")

    expect(mockDb.deleteUserData).toHaveBeenCalledWith("u1")
    expect(store.trackedUsers.map(u => u.id)).toEqual(["u2"])
    expect(store.snapshotCrons).toEqual([])
  })
})

describe("useAppStore — cron schedules", () => {
  it("loads all crons", async () => {
    mockDb.getAllCrons.mockResolvedValue([
      { uid: "u1", interval: 24, lastRun: 0, dueSince: null, notified: false, lastError: null },
    ])
    const store = useAppStore()
    await store.loadSnapshotCrons()

    expect(store.snapshotCrons).toHaveLength(1)
    expect(store.cronsLoaded).toBe(true)
  })

  it("falls back to an empty list (not a throw) when loading crons fails", async () => {
    mockDb.getAllCrons.mockRejectedValueOnce(new Error("db exploded"))
    const store = useAppStore()

    await expect(store.loadSnapshotCrons()).resolves.toBeUndefined()
    expect(store.snapshotCrons).toEqual([])
    expect(store.cronsLoaded).toBe(true)
  })

  it("saveSnapshotCron persists then reloads the cron list", async () => {
    mockDb.getAllCrons.mockResolvedValue([
      { uid: "u1", interval: 12, lastRun: 0, dueSince: null, notified: false, lastError: null },
    ])
    const store = useAppStore()
    await store.saveSnapshotCron("u1", 12)

    expect(mockDb.saveCron).toHaveBeenCalledWith("u1", 12)
    expect(store.snapshotCrons).toHaveLength(1)
  })

  it("removeSnapshotCron deletes and updates local state without a full reload", async () => {
    mockDb.getAllCrons.mockResolvedValue([
      { uid: "u1", interval: 12, lastRun: 0, dueSince: null, notified: false, lastError: null },
      { uid: "u2", interval: 24, lastRun: 0, dueSince: null, notified: false, lastError: null },
    ])
    const store = useAppStore()
    await store.loadSnapshotCrons()

    await store.removeSnapshotCron("u1")

    expect(mockDb.deleteCron).toHaveBeenCalledWith("u1")
    expect(store.snapshotCrons.map(c => c.uid)).toEqual(["u2"])
  })
})

describe("useAppStore — storage metadata", () => {
  // happy-dom doesn't implement navigator.storage at all, so it's stubbed
  // per-test rather than spied-upon.
  it("loads usage/quota from navigator.storage.estimate", async () => {
    const estimate = vi.fn().mockResolvedValue({ usage: 1024, quota: 2048 })
    Object.defineProperty(navigator, "storage", { value: { estimate }, configurable: true })

    const store = useAppStore()
    await store.loadStorageMetadata()

    expect(store.storageMetadata).toEqual({ usage: 1024, quota: 2048 })
  })

  it("falls back to null (not a throw) when the estimate call fails", async () => {
    const estimate = vi.fn().mockRejectedValue(new Error("unsupported"))
    Object.defineProperty(navigator, "storage", { value: { estimate }, configurable: true })

    const store = useAppStore()
    await expect(store.loadStorageMetadata()).resolves.toBeUndefined()
    expect(store.storageMetadata).toBeNull()
  })
})
