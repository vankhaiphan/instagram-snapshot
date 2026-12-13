import { Minute } from "../constants/time"
import { browser } from "./polyfill"

/*
 * Per-profile "a snapshot is running" markers, shared by the popup, the
 * content script and the cron runner. Every caller keys them by the numeric
 * Instagram user id, never by username.
 *
 * They live in `browser.storage.session`, which the browser empties on exit,
 * so a crash can't leave a profile locked across restarts. A marker older
 * than the expiry below is treated as abandoned.
 */

type LockMap = Record<string, number>

const STORAGE_KEY = "locks"
const EXPIRY_MINUTES = 10
const EXPIRY_MS = EXPIRY_MINUTES * Minute

async function loadAll(): Promise<LockMap> {
  const stored = await browser.storage.session.get(STORAGE_KEY)
  const map = stored[STORAGE_KEY] as LockMap | undefined
  return map ?? {}
}

async function storeAll(map: LockMap): Promise<void> {
  await browser.storage.session.set({ [STORAGE_KEY]: map })
}

function stillHeld(takenAt: number, now: number): boolean {
  return now - takenAt < EXPIRY_MS
}

/** Takes the lock of `uid`. Resolves false when someone else holds it and it hasn't expired. */
export async function tryLockUser(uid: string): Promise<boolean> {
  const map = await loadAll()
  const now = Date.now()
  const takenAt = map[uid]

  if (typeof takenAt === "number" && stillHeld(takenAt, now)) return false

  await storeAll({ ...map, [uid]: now })
  return true
}

/** Releases the lock of `uid`; storage is left alone if there was none. */
export async function unlockUser(uid: string): Promise<void> {
  const map = await loadAll()
  if (!(uid in map)) return

  const remaining = Object.fromEntries(Object.entries(map).filter(([key]) => key !== uid))
  await storeAll(remaining)
}

/** Locks that are still held, with expired markers left out. */
export async function getActiveLocks(): Promise<LockMap> {
  const now = Date.now()
  const held = Object.entries(await loadAll()).filter(([, takenAt]) => stillHeld(takenAt, now))
  return Object.fromEntries(held)
}

export async function isUserLocked(uid: string): Promise<boolean> {
  const held = await getActiveLocks()
  return uid in held
}
