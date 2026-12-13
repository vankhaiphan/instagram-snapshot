import { beforeEach, describe, expect, it, vi } from "vitest"
import { getActiveLocks, isUserLocked, tryLockUser, unlockUser } from "../../utils/locks"
import { resetMockBrowser } from "../mock-browser"
import { Minute } from "../../constants/time"

beforeEach(() => {
  resetMockBrowser()
})

describe("locks — one key space (numeric user id) everywhere", () => {
  it("acquires a lock for a uid that isn't locked yet", async () => {
    await expect(tryLockUser("123456")).resolves.toBe(true)
    await expect(isUserLocked("123456")).resolves.toBe(true)
  })

  it("refuses to re-acquire an active lock", async () => {
    await tryLockUser("123456")
    await expect(tryLockUser("123456")).resolves.toBe(false)
  })

  it("does not let one uid's lock affect another", async () => {
    await tryLockUser("123456")
    await expect(tryLockUser("999999")).resolves.toBe(true)
  })

  it("releases a lock, allowing immediate re-acquisition", async () => {
    await tryLockUser("123456")
    await unlockUser("123456")

    await expect(isUserLocked("123456")).resolves.toBe(false)
    await expect(tryLockUser("123456")).resolves.toBe(true)
  })

  it("unlocking a uid that was never locked is a no-op, not an error", async () => {
    await expect(unlockUser("never-locked")).resolves.toBeUndefined()
  })

  it("treats a stale (timed-out) lock as releasable", async () => {
    vi.useFakeTimers()
    const now = Date.now()
    vi.setSystemTime(now)

    await tryLockUser("123456")
    vi.setSystemTime(now + 10 * Minute + 1)

    await expect(tryLockUser("123456")).resolves.toBe(true)
    vi.useRealTimers()
  })

  it("getActiveLocks omits stale entries", async () => {
    vi.useFakeTimers()
    const now = Date.now()
    vi.setSystemTime(now)

    await tryLockUser("stale-uid")
    vi.setSystemTime(now + 10 * Minute + 1)
    await tryLockUser("fresh-uid")

    const active = await getActiveLocks()
    expect(Object.keys(active)).toEqual(["fresh-uid"])
    vi.useRealTimers()
  })
})
