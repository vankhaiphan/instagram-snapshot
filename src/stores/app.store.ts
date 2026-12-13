import { defineStore } from "pinia"
import { database } from "../utils/database"
import { getActiveLocks, tryLockUser as acquireLock, unlockUser as releaseLock } from "../utils/locks"
import { createLogger } from "../utils/logger"
import type { SnapshotCron, TrackedUser } from "../types/database"

const logger = createLogger("AppStore")

interface StorageMetadata {
  usage: number
  quota: number
}

interface AppState {
  activeLocks: Record<string, number>
  locksLoaded: boolean
  trackedUsers: TrackedUser[]
  trackedUsersLoaded: boolean
  snapshotCrons: SnapshotCron[]
  cronsLoaded: boolean
  storageMetadata: StorageMetadata | null
}

function initialState(): AppState {
  return {
    activeLocks: {},
    locksLoaded: false,
    trackedUsers: [],
    trackedUsersLoaded: false,
    snapshotCrons: [],
    cronsLoaded: false,
    storageMetadata: null,
  }
}

/**
 * Shared app state: which profiles are locked (read through `utils/locks.ts`,
 * keyed by user id like everywhere else), the tracked profiles, and their
 * schedules.
 */
export const useAppStore = defineStore("app", {
  state: initialState,
  actions: {
    // ------------------------------------------------------------ locks

    async loadLocks(): Promise<void> {
      const locks = await getActiveLocks()
      this.$patch((state) => {
        state.activeLocks = locks
        state.locksLoaded = true
      })
    },

    async tryLockUser(uid: string): Promise<boolean> {
      const gotIt = await acquireLock(uid)
      await this.loadLocks()
      return gotIt
    },

    async unlockUser(uid: string): Promise<void> {
      await releaseLock(uid)
      await this.loadLocks()
    },

    // -------------------------------------------------- tracked profiles

    async loadTrackedUsers(): Promise<void> {
      let users: TrackedUser[]
      try {
        users = await database.getAllTrackedUsersWithMetadata()
      } catch (failure) {
        logger.error("Failed to load tracked users", failure)
        throw failure
      }
      this.$patch((state) => {
        state.trackedUsers = users
        state.trackedUsersLoaded = true
      })
    },

    async deleteTrackedUser(uid: string): Promise<void> {
      await database.deleteUserData(uid)
      this.trackedUsers = this.trackedUsers.filter(({ id }) => id !== uid)
      this.snapshotCrons = this.snapshotCrons.filter(schedule => schedule.uid !== uid)
    },

    // -------------------------------------------------------- schedules

    async loadSnapshotCrons(): Promise<void> {
      let schedules: SnapshotCron[] = []
      try {
        schedules = await database.getAllCrons()
      } catch (failure) {
        logger.error("Failed to load crons", failure)
      }
      this.snapshotCrons = schedules
      this.cronsLoaded = true
    },

    async saveSnapshotCron(uid: string, interval: number): Promise<void> {
      await database.saveCron(uid, interval)
      await this.loadSnapshotCrons()
    },

    async removeSnapshotCron(uid: string): Promise<void> {
      await database.deleteCron(uid)
      this.snapshotCrons = this.snapshotCrons.filter(schedule => schedule.uid !== uid)
    },

    // ---------------------------------------------------------- storage

    async loadStorageMetadata(): Promise<void> {
      let next: StorageMetadata | null = null
      try {
        const { usage, quota } = await navigator.storage.estimate()
        next = { usage: usage ?? 0, quota: quota ?? 0 }
      } catch (failure) {
        logger.error("Failed to load storage metadata", failure)
      }
      this.storageMetadata = next
    },
  },
})
