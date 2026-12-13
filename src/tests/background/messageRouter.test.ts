import { beforeEach, describe, expect, it, vi } from "vitest"

const mockDb = {
  saveSnapshot: vi.fn(),
  bulkUpsertUserMetadata: vi.fn(),
  getPreviousList: vi.fn(),
}
vi.mock("../../utils/database", () => ({ database: mockDb }))

const mockUnlockUser = vi.fn()
vi.mock("../../utils/locks", () => ({ unlockUser: mockUnlockUser }))

const mockRunDueCrons = vi.fn()
vi.mock("../../background/cronRunner", () => ({ runDueCrons: mockRunDueCrons }))

const { routeMessage } = await import("../../background/messageRouter")
const { ActionType } = await import("../../constants/actions")

// The router never reads `sender` — a bare object stands in for it in tests.
const fakeSender = {} as Parameters<typeof routeMessage>[1]

beforeEach(() => {
  vi.clearAllMocks()
  mockDb.saveSnapshot.mockResolvedValue(1)
  mockDb.bulkUpsertUserMetadata.mockResolvedValue(0)
  mockUnlockUser.mockResolvedValue(undefined)
  mockRunDueCrons.mockResolvedValue({ processed: 0, succeeded: 0, failed: 0 })
})

describe("routeMessage", () => {
  it("routes SAVE_SNAPSHOT to database.saveSnapshot, with the profile counts", async () => {
    const profileCounts = { followers: 3, following: 4 }
    const payload = { uid: "u1", timestamp: 1000, followers: [], following: [], profileCounts }
    const response = await routeMessage({ type: ActionType.SAVE_SNAPSHOT, payload }, fakeSender)

    expect(mockDb.saveSnapshot).toHaveBeenCalledWith("u1", 1000, [], [], profileCounts)
    expect(response).toEqual({ success: true })
  })

  it("returns a failure response when saveSnapshot rejects", async () => {
    mockDb.saveSnapshot.mockRejectedValueOnce(new Error("boom"))
    const response = await routeMessage(
      { type: ActionType.SAVE_SNAPSHOT, payload: { uid: "u1", timestamp: 1, followers: [], following: [] } },
      fakeSender,
    )
    expect(response).toEqual({ success: false, error: "boom" })
  })

  it("answers GET_PREVIOUS_LISTS with the latest follower and following lists", async () => {
    mockDb.getPreviousList.mockImplementation(async (_uid: string, isFollowers: boolean) =>
      isFollowers ? { members: [{ id: "f1", username: "fan" }], profileCount: 1 } : { members: [], profileCount: 0 })

    const response = await routeMessage({ type: ActionType.GET_PREVIOUS_LISTS, payload: "u1" }, fakeSender)

    expect(mockDb.getPreviousList).toHaveBeenCalledWith("u1", true)
    expect(mockDb.getPreviousList).toHaveBeenCalledWith("u1", false)
    expect(response).toEqual({
      success: true,
      payload: {
        followers: { members: [{ id: "f1", username: "fan" }], profileCount: 1 },
        following: { members: [], profileCount: 0 },
      },
    })
  })

  it("routes BULK_UPSERT_USER_METADATA to database.bulkUpsertUserMetadata", async () => {
    const users = [{ id: "1", username: "a", fullName: "", avatarURL: "" }]
    const response = await routeMessage({ type: ActionType.BULK_UPSERT_USER_METADATA, payload: users }, fakeSender)

    expect(mockDb.bulkUpsertUserMetadata).toHaveBeenCalledWith(users)
    expect(response).toEqual({ success: true })
  })

  it("routes SAVE_USER_METADATA as a single-item bulk upsert", async () => {
    const user = { id: "1", username: "a", fullName: "", avatarURL: "" }
    await routeMessage({ type: ActionType.SAVE_USER_METADATA, payload: user }, fakeSender)
    expect(mockDb.bulkUpsertUserMetadata).toHaveBeenCalledWith([user])
  })

  it("routes SNAPSHOT_COMPLETE to unlockUser", async () => {
    const response = await routeMessage({ type: ActionType.SNAPSHOT_COMPLETE, payload: "u1" }, fakeSender)
    expect(mockUnlockUser).toHaveBeenCalledWith("u1")
    expect(response).toEqual({ success: true })
  })

  it("returns a failure response when unlockUser rejects", async () => {
    mockUnlockUser.mockRejectedValueOnce(new Error("storage unavailable"))
    const response = await routeMessage({ type: ActionType.SNAPSHOT_COMPLETE, payload: "u1" }, fakeSender)
    expect(response).toEqual({ success: false, error: "storage unavailable" })
  })

  it("routes CONTENT_READY to a fire-and-forget runDueCrons call and responds immediately", async () => {
    const credentials = { appId: "a", csrfToken: "c", wwwClaim: "" }
    const response = await routeMessage({ type: ActionType.CONTENT_READY, payload: credentials }, fakeSender)

    expect(response).toEqual({ success: true })
    expect(mockRunDueCrons).toHaveBeenCalledWith(credentials)
  })

  it("does not let a failed background cron run affect the CONTENT_READY response", async () => {
    mockRunDueCrons.mockRejectedValueOnce(new Error("cron run exploded"))
    const response = await routeMessage(
      { type: ActionType.CONTENT_READY, payload: { appId: "a", csrfToken: "c", wwwClaim: "" } },
      fakeSender,
    )
    expect(response).toEqual({ success: true })
    await Promise.resolve() // let the rejected promise's .catch() run before the test exits
  })

  it("responds with a failure for an unknown action type", async () => {
    const response = await routeMessage({ type: "not-a-real-action" }, fakeSender)
    expect(response).toEqual({ success: false, error: "Unknown action type" })
  })
})
