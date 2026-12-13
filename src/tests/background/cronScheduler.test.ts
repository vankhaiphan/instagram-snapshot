import { beforeEach, describe, expect, it, vi } from "vitest"
import { mockBrowser, resetMockBrowser } from "../mock-browser"

const mockDb = {
  getAllCrons: vi.fn(),
  updateCronRunState: vi.fn(),
  userMetadata: { get: vi.fn() },
}
vi.mock("../../utils/database", () => ({ database: mockDb }))

const { handleAlarmTick, initializeAlarm, isCronDue } = await import("../../background/cronScheduler")
const { ActionType } = await import("../../constants/actions")
const { Hour } = await import("../../constants/time")

beforeEach(() => {
  resetMockBrowser()
  vi.clearAllMocks()
  mockDb.getAllCrons.mockResolvedValue([])
  mockDb.updateCronRunState.mockResolvedValue(undefined)
  mockDb.userMetadata.get.mockResolvedValue(undefined)
})

describe("isCronDue", () => {
  it("is due once interval*Hour has fully elapsed since lastRun", () => {
    const now = 1_000_000
    expect(isCronDue({ interval: 1, lastRun: now - Hour }, now)).toBe(true)
    expect(isCronDue({ interval: 1, lastRun: now - Hour + 1 }, now)).toBe(false)
  })
})

describe("initializeAlarm", () => {
  it("creates the check-due-crons alarm on a 30-minute period", () => {
    initializeAlarm()
    expect(mockBrowser.alarms.create).toHaveBeenCalledWith(ActionType.CHECK_DUE_CRONS, { periodInMinutes: 30 })
  })
})

describe("handleAlarmTick", () => {
  it("ignores alarms that aren't the due-cron check", async () => {
    await handleAlarmTick("some-other-alarm")
    expect(mockDb.getAllCrons).not.toHaveBeenCalled()
  })

  it("marks a newly-due cron, sends one notification, and sets the badge", async () => {
    const now = Date.now()
    mockDb.getAllCrons.mockResolvedValue([
      { uid: "u1", interval: 1, lastRun: now - 2 * Hour, dueSince: null, notified: false, lastError: null },
    ])
    mockDb.userMetadata.get.mockResolvedValue({ username: "alice" })

    await handleAlarmTick(ActionType.CHECK_DUE_CRONS)

    expect(mockDb.updateCronRunState).toHaveBeenCalledWith("u1", { dueSince: expect.any(Number) })
    expect(mockDb.updateCronRunState).toHaveBeenCalledWith("u1", { notified: true })
    expect(mockBrowser.notifications.create).toHaveBeenCalledTimes(1)
    const [, options] = mockBrowser.notifications.create.mock.calls[0]
    expect(options.message).toContain("@alice")
    expect(mockBrowser.action.setBadgeText).toHaveBeenCalledWith({ text: "1" })
  })

  it("does not re-notify a cron that's already marked due from a previous tick", async () => {
    const now = Date.now()
    mockDb.getAllCrons.mockResolvedValue([
      { uid: "u1", interval: 1, lastRun: now - 2 * Hour, dueSince: now - Hour, notified: true, lastError: null },
    ])

    await handleAlarmTick(ActionType.CHECK_DUE_CRONS)

    expect(mockDb.updateCronRunState).not.toHaveBeenCalled()
    expect(mockBrowser.notifications.create).not.toHaveBeenCalled()
    expect(mockBrowser.action.setBadgeText).toHaveBeenCalledWith({ text: "1" })
  })

  it("batches multiple newly-due crons into a single notification", async () => {
    const now = Date.now()
    mockDb.getAllCrons.mockResolvedValue([
      { uid: "u1", interval: 1, lastRun: now - 2 * Hour, dueSince: null, notified: false, lastError: null },
      { uid: "u2", interval: 1, lastRun: now - 2 * Hour, dueSince: null, notified: false, lastError: null },
    ])

    await handleAlarmTick(ActionType.CHECK_DUE_CRONS)

    expect(mockBrowser.notifications.create).toHaveBeenCalledTimes(1)
    expect(mockBrowser.notifications.create.mock.calls[0][1].message).toContain("2 tracked profiles")
  })

  it("clears the badge when nothing is due", async () => {
    mockDb.getAllCrons.mockResolvedValue([])
    await handleAlarmTick(ActionType.CHECK_DUE_CRONS)
    expect(mockBrowser.action.setBadgeText).toHaveBeenCalledWith({ text: "" })
  })

  it("aborts a superseded in-flight tick so it cannot mark/notify after being superseded", async () => {
    let resolveStuckCall!: (crons: unknown[]) => void
    mockDb.getAllCrons.mockImplementationOnce(
      () => new Promise((resolve) => { resolveStuckCall = resolve }),
    )

    const firstTick = handleAlarmTick(ActionType.CHECK_DUE_CRONS)
    await Promise.resolve() // let the first tick actually start and hit the stuck await

    mockDb.getAllCrons.mockResolvedValueOnce([])
    const secondTick = handleAlarmTick(ActionType.CHECK_DUE_CRONS)

    resolveStuckCall([
      { uid: "u1", interval: 1, lastRun: 0, dueSince: null, notified: false, lastError: null },
    ])

    await Promise.all([firstTick, secondTick])

    expect(mockDb.updateCronRunState).not.toHaveBeenCalled()
  })
})
