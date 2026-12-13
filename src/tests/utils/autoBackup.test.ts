import { beforeEach, describe, expect, it, vi } from "vitest"
import { mockBrowser, resetMockBrowser } from "../mock-browser"

const mockDb = {
  getSetting: vi.fn(),
  setSetting: vi.fn(),
  exportAllData: vi.fn(),
}
vi.mock("../../utils/database", () => ({ database: mockDb }))

const {
  DEFAULT_AUTO_BACKUP_INTERVAL_HOURS,
  getAutoBackupConfig,
  handleAutoBackupAlarm,
  runAutoBackupNow,
  setAutoBackupConfig,
  syncAutoBackupAlarm,
} = await import("../../utils/autoBackup")
const { ActionType } = await import("../../constants/actions")

beforeEach(() => {
  resetMockBrowser()
  vi.clearAllMocks()
  mockDb.setSetting.mockResolvedValue(undefined)
  mockDb.exportAllData.mockResolvedValue({ userMetadata: [], snapshots: [], crons: [], settings: [] })
})

describe("getAutoBackupConfig", () => {
  it("defaults to disabled with the default interval", async () => {
    mockDb.getSetting.mockImplementation(async (_key: string, fallback: unknown) => fallback)
    await expect(getAutoBackupConfig()).resolves.toEqual({
      enabled: false,
      intervalHours: DEFAULT_AUTO_BACKUP_INTERVAL_HOURS,
    })
  })

  it("reads whatever was persisted", async () => {
    mockDb.getSetting.mockImplementation(async (key: string) => {
      if (key === "autoBackup.enabled") return true
      if (key === "autoBackup.intervalHours") return 12
      return undefined
    })
    await expect(getAutoBackupConfig()).resolves.toEqual({ enabled: true, intervalHours: 12 })
  })
})

describe("setAutoBackupConfig", () => {
  it("persists both settings and syncs the alarm", async () => {
    mockDb.getSetting.mockImplementation(async (key: string) => (key === "autoBackup.enabled" ? true : 6))

    await setAutoBackupConfig({ enabled: true, intervalHours: 6 })

    expect(mockDb.setSetting).toHaveBeenCalledWith("autoBackup.enabled", true)
    expect(mockDb.setSetting).toHaveBeenCalledWith("autoBackup.intervalHours", 6)
    expect(mockBrowser.alarms.create).toHaveBeenCalledWith(ActionType.RUN_AUTO_BACKUP, { periodInMinutes: 6 * 60 })
  })
})

describe("syncAutoBackupAlarm", () => {
  it("creates the alarm using intervalHours*60 when enabled", async () => {
    mockDb.getSetting.mockImplementation(async (key: string) => (key === "autoBackup.enabled" ? true : 24))
    await syncAutoBackupAlarm()
    expect(mockBrowser.alarms.create).toHaveBeenCalledWith(ActionType.RUN_AUTO_BACKUP, { periodInMinutes: 1440 })
  })

  it("clears the alarm instead of creating it when disabled", async () => {
    mockDb.getSetting.mockImplementation(async (key: string) => (key === "autoBackup.enabled" ? false : 24))
    await syncAutoBackupAlarm()
    expect(mockBrowser.alarms.clear).toHaveBeenCalledWith(ActionType.RUN_AUTO_BACKUP)
    expect(mockBrowser.alarms.create).not.toHaveBeenCalled()
  })
})

describe("runAutoBackupNow", () => {
  it("builds a backup and downloads it via browser.downloads", async () => {
    await runAutoBackupNow()

    expect(mockBrowser.downloads.download).toHaveBeenCalledTimes(1)
    const [options] = mockBrowser.downloads.download.mock.calls[0]
    expect(options.url).toMatch(/^data:application\/json/)
    expect(options.filename).toMatch(/^instagram-snapshot-auto-backup-.*\.json$/)
    expect(options.saveAs).toBe(false)
  })
})

describe("handleAutoBackupAlarm", () => {
  it("ignores alarms that aren't the auto-backup alarm", async () => {
    await handleAutoBackupAlarm("some-other-alarm")
    expect(mockBrowser.downloads.download).not.toHaveBeenCalled()
  })

  it("does nothing when auto-backup is disabled", async () => {
    mockDb.getSetting.mockImplementation(async (key: string) => (key === "autoBackup.enabled" ? false : 24))
    await handleAutoBackupAlarm(ActionType.RUN_AUTO_BACKUP)
    expect(mockBrowser.downloads.download).not.toHaveBeenCalled()
  })

  it("runs the backup when enabled", async () => {
    mockDb.getSetting.mockImplementation(async (key: string) => (key === "autoBackup.enabled" ? true : 24))
    await handleAutoBackupAlarm(ActionType.RUN_AUTO_BACKUP)
    expect(mockBrowser.downloads.download).toHaveBeenCalledTimes(1)
  })

  it("does not throw if the download itself fails", async () => {
    mockDb.getSetting.mockImplementation(async (key: string) => (key === "autoBackup.enabled" ? true : 24))
    mockBrowser.downloads.download.mockRejectedValueOnce(new Error("disk full"))

    await expect(handleAutoBackupAlarm(ActionType.RUN_AUTO_BACKUP)).resolves.toBeUndefined()
  })
})
