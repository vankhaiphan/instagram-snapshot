import { beforeEach, describe, expect, it, vi } from "vitest"

const mockDb = {
  getAllCrons: vi.fn(),
  updateCronRunState: vi.fn(),
  userMetadata: { get: vi.fn() },
  saveSnapshot: vi.fn(),
  getPreviousList: vi.fn(),
}
vi.mock("../../utils/database", () => ({ database: mockDb }))

const mockFetchUserCounts = vi.fn()
const mockFetchUsers = vi.fn()

class MockInstagramFetchError extends Error {
  reason: { kind: string, status?: number, message?: string }
  constructor(reason: { kind: string, status?: number, message?: string }) {
    super(`mock fetch error: ${JSON.stringify(reason)}`)
    this.reason = reason
  }
}

vi.mock("../../utils/instagram", () => ({
  fetchUserCounts: mockFetchUserCounts,
  fetchUsers: mockFetchUsers,
  InstagramFetchError: MockInstagramFetchError,
}))

const { runDueCrons, classifyCronError } = await import("../../background/cronRunner")
const { InstagramFetchError } = await import("../../utils/instagram")

const credentials = { appId: "app-1", csrfToken: "csrf-1", wwwClaim: "" }

beforeEach(() => {
  vi.clearAllMocks()
  vi.useRealTimers()
  mockDb.updateCronRunState.mockResolvedValue(undefined)
  mockDb.saveSnapshot.mockResolvedValue(1)
  mockDb.userMetadata.get.mockResolvedValue({ username: "alice" })
  mockFetchUserCounts.mockResolvedValue({ followers: 10, following: 5 })
  mockFetchUsers.mockResolvedValue([])
  mockDb.getPreviousList.mockImplementation(async (_uid: string, isFollowers: boolean) =>
    isFollowers
      ? { members: [{ id: "f1", username: "fan" }], profileCount: 9 }
      : { members: [{ id: "g1", username: "idol" }], profileCount: 5 })
})

describe("runDueCrons", () => {
  it("does nothing and fetches nothing when no cron is due", async () => {
    mockDb.getAllCrons.mockResolvedValue([
      { uid: "u1", interval: 24, lastRun: Date.now(), dueSince: null, notified: false, lastError: null },
    ])

    const summary = await runDueCrons(credentials)

    expect(summary).toEqual({ processed: 0, succeeded: 0, failed: 0 })
    expect(mockFetchUsers).not.toHaveBeenCalled()
  })

  it("processes a due cron: fetches both sides, saves the snapshot, and clears run-state", async () => {
    mockDb.getAllCrons.mockResolvedValue([
      { uid: "u1", interval: 24, lastRun: 0, dueSince: 1000, notified: true, lastError: null },
    ])

    const summary = await runDueCrons(credentials)

    expect(summary).toEqual({ processed: 1, succeeded: 1, failed: 0 })
    expect(mockFetchUsers).toHaveBeenCalledWith("u1", "followers", credentials, {
      targetCount: 10,
      previous: { members: [{ id: "f1", username: "fan" }], profileCount: 9 },
      username: "alice",
    })
    expect(mockFetchUsers).toHaveBeenCalledWith("u1", "following", credentials, {
      targetCount: 5,
      previous: { members: [{ id: "g1", username: "idol" }], profileCount: 5 },
      username: "alice",
    })
    expect(mockDb.saveSnapshot).toHaveBeenCalledWith("u1", expect.any(Number), [], [], { followers: 10, following: 5 })
    expect(mockDb.updateCronRunState).toHaveBeenCalledWith("u1", {
      lastRun: expect.any(Number),
      dueSince: null,
      notified: false,
      lastError: null,
    })
  })

  it("doesn't start a second catch-up while one is running (two Instagram tabs announcing themselves)", async () => {
    mockDb.getAllCrons.mockResolvedValue([
      { uid: "u1", interval: 24, lastRun: 0, dueSince: 1000, notified: true, lastError: null },
    ])

    const [first, second] = await Promise.all([runDueCrons(credentials), runDueCrons(credentials)])

    expect(second).toBe(first)
    expect(mockDb.saveSnapshot).toHaveBeenCalledTimes(1)
    // Both lists, once each.
    expect(mockFetchUsers).toHaveBeenCalledTimes(2)

    // Once it's over, the next announcement starts a fresh catch-up.
    await runDueCrons(credentials)
    expect(mockDb.saveSnapshot).toHaveBeenCalledTimes(2)
  })

  it("classifies missing credentials as not_logged_in for every due cron, without fetching anything", async () => {
    mockDb.getAllCrons.mockResolvedValue([
      { uid: "u1", interval: 24, lastRun: 0, dueSince: 1000, notified: true, lastError: null },
      { uid: "u2", interval: 24, lastRun: 0, dueSince: 1000, notified: true, lastError: null },
    ])

    const summary = await runDueCrons({ appId: "", csrfToken: "", wwwClaim: "" })

    expect(summary).toEqual({ processed: 2, succeeded: 0, failed: 2 })
    expect(mockFetchUsers).not.toHaveBeenCalled()
    expect(mockDb.updateCronRunState).toHaveBeenCalledWith("u1", {
      lastError: { category: "not_logged_in", message: expect.any(String) },
    })
    expect(mockDb.updateCronRunState).toHaveBeenCalledWith("u2", {
      lastError: { category: "not_logged_in", message: expect.any(String) },
    })
  })

  it("classifies a fetch failure and leaves the cron still due (does not clear dueSince/notified)", async () => {
    mockDb.getAllCrons.mockResolvedValue([
      { uid: "u1", interval: 24, lastRun: 0, dueSince: 1000, notified: true, lastError: null },
    ])
    mockFetchUsers.mockRejectedValue(new InstagramFetchError({ kind: "http_error", status: 429 }))

    const summary = await runDueCrons(credentials)

    expect(summary).toEqual({ processed: 1, succeeded: 0, failed: 1 })
    expect(mockDb.updateCronRunState).toHaveBeenCalledTimes(1)
    expect(mockDb.updateCronRunState).toHaveBeenCalledWith("u1", {
      lastError: { category: "rate_limited", message: expect.any(String) },
    })
  })

  it("waits a jitter delay between sequential cron runs instead of bursting", async () => {
    vi.useFakeTimers()
    mockDb.getAllCrons.mockResolvedValue([
      { uid: "u1", interval: 24, lastRun: 0, dueSince: 1000, notified: true, lastError: null },
      { uid: "u2", interval: 24, lastRun: 0, dueSince: 1000, notified: true, lastError: null },
    ])

    let settled = false
    const promise = runDueCrons(credentials).then((result) => {
      settled = true
      return result
    })

    await vi.advanceTimersByTimeAsync(100)
    expect(settled).toBe(false)
    expect(mockFetchUsers).toHaveBeenCalledTimes(2) // only the first cron's followers+following so far

    await vi.advanceTimersByTimeAsync(20_000)
    const summary = await promise

    expect(settled).toBe(true)
    expect(summary).toEqual({ processed: 2, succeeded: 2, failed: 0 })
    expect(mockFetchUsers).toHaveBeenCalledTimes(4)
  })

  it("stops processing further crons once aborted", async () => {
    mockDb.getAllCrons.mockResolvedValue([
      { uid: "u1", interval: 24, lastRun: 0, dueSince: 1000, notified: true, lastError: null },
      { uid: "u2", interval: 24, lastRun: 0, dueSince: 1000, notified: true, lastError: null },
    ])
    const controller = new AbortController()
    controller.abort()

    const summary = await runDueCrons(credentials, { signal: controller.signal })

    expect(summary).toEqual({ processed: 2, succeeded: 0, failed: 0 })
    expect(mockFetchUsers).not.toHaveBeenCalled()
  })
})

describe("classifyCronError", () => {
  it("maps network_error -> network", () => {
    const category = classifyCronError(new InstagramFetchError({ kind: "network_error", message: "boom" })).category
    expect(category).toBe("network")
  })

  it("maps invalid_response -> invalid_response", () => {
    const category = classifyCronError(new InstagramFetchError({ kind: "invalid_response", message: "x" })).category
    expect(category).toBe("invalid_response")
  })

  it("maps http_error 429 -> rate_limited", () => {
    const category = classifyCronError(new InstagramFetchError({ kind: "http_error", status: 429 })).category
    expect(category).toBe("rate_limited")
  })

  it("maps a non-429 http_error -> unknown", () => {
    const category = classifyCronError(new InstagramFetchError({ kind: "http_error", status: 500 })).category
    expect(category).toBe("unknown")
  })

  it("maps a plain Error -> unknown", () => {
    expect(classifyCronError(new Error("weird")).category).toBe("unknown")
  })

  it("maps an incomplete list caused by a 429 -> rate_limited", () => {
    const error = new InstagramFetchError({
      kind: "incomplete", list: "followers", fetched: 2, expected: 50, cause: { kind: "http_error", status: 429 },
    })
    expect(classifyCronError(error).category).toBe("rate_limited")
  })

  it("maps an incomplete list with no failing page -> invalid_response, keeping the numbers in the message", () => {
    const error = new InstagramFetchError({ kind: "incomplete", list: "followers", fetched: 150, expected: 176, cause: null })
    const classified = classifyCronError(error)
    expect(classified.category).toBe("invalid_response")
    expect(classified.message).toMatch(/150.*176/)
  })
})
