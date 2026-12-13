import { createPinia, setActivePinia } from "pinia"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { resetMockBrowser, mockBrowser } from "../mock-browser"

const mockCollectCredentials = vi.fn()
const mockFetchUserCounts = vi.fn()
const mockFetchUsers = vi.fn()
const mockFindUserId = vi.fn()

vi.mock("../../utils/instagram", async () => ({
  InstagramFetchError: (await vi.importActual<typeof import("../../utils/instagram")>("../../utils/instagram")).InstagramFetchError,
  collectCredentials: mockCollectCredentials,
  fetchUserCounts: mockFetchUserCounts,
  fetchUsers: mockFetchUsers,
  findUserId: mockFindUserId,
}))

const { createRouteContentMessage, resetUserIdCache, resolveUserId, takeSnapshot } = await import(
  "../../content/contentMessageRouter"
)
const { useUIStore } = await import("../../stores/ui.store")
const { ActionType } = await import("../../constants/actions")
const { InstagramFetchError } = await import("../../utils/instagram")

const credentials = { appId: "app-1", csrfToken: "csrf-1", wwwClaim: "" }

beforeEach(() => {
  resetMockBrowser()
  setActivePinia(createPinia())
  resetUserIdCache()
  mockCollectCredentials.mockReturnValue(credentials)
  mockFetchUserCounts.mockResolvedValue({ followers: 2, following: 1 })
  mockFetchUsers.mockResolvedValue([])
  mockFindUserId.mockResolvedValue("42")
  mockBrowser.runtime.sendMessage.mockResolvedValue({ success: true })
})

describe("resolveUserId", () => {
  it("resolves and caches per username", async () => {
    await expect(resolveUserId("alice")).resolves.toBe("42")
    await expect(resolveUserId("alice")).resolves.toBe("42")
    expect(mockFindUserId).toHaveBeenCalledTimes(1)
  })

  it("re-resolves for a different username", async () => {
    mockFindUserId.mockResolvedValueOnce("42").mockResolvedValueOnce("99")

    await expect(resolveUserId("alice")).resolves.toBe("42")
    await expect(resolveUserId("bob")).resolves.toBe("99")
    expect(mockFindUserId).toHaveBeenCalledTimes(2)
  })

  it("returns null without caching when it can't be resolved", async () => {
    mockFindUserId.mockResolvedValue(null)
    await expect(resolveUserId("ghost")).resolves.toBeNull()
    await resolveUserId("ghost")
    expect(mockFindUserId).toHaveBeenCalledTimes(2) // no cache hit on a null result
  })
})

describe("takeSnapshot", () => {
  it("passes the previous lists from the background to fetchUsers, to tell who left from who was hidden", async () => {
    const previous = {
      followers: { members: [{ id: "f1", username: "fan" }], profileCount: 1 },
      following: { members: [{ id: "g1", username: "idol" }], profileCount: 1 },
    }
    mockBrowser.runtime.sendMessage.mockImplementation(async (message: { type: string }) =>
      message.type === ActionType.GET_PREVIOUS_LISTS ? { success: true, payload: previous } : { success: true })

    await takeSnapshot({ uid: "42", username: "alice" }, useUIStore())

    expect(mockBrowser.runtime.sendMessage).toHaveBeenCalledWith({ type: ActionType.GET_PREVIOUS_LISTS, payload: "42" })
    expect(mockFetchUsers).toHaveBeenCalledWith("42", "followers", credentials, expect.objectContaining({ previous: previous.followers }))
    expect(mockFetchUsers).toHaveBeenCalledWith("42", "following", credentials, expect.objectContaining({ previous: previous.following }))
  })

  it("still takes the snapshot, without a previous list, when the previous lists can't be loaded", async () => {
    mockBrowser.runtime.sendMessage.mockImplementation(async (message: { type: string }) => {
      if (message.type === ActionType.GET_PREVIOUS_LISTS) throw new Error("service worker asleep")
      return { success: true }
    })

    await takeSnapshot({ uid: "42", username: "alice" }, useUIStore())

    expect(mockFetchUsers).toHaveBeenCalledWith("42", "followers", credentials, expect.objectContaining({ previous: null }))
    expect(mockBrowser.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: ActionType.SAVE_SNAPSHOT }))
  })

  it("fetches both sides, saves the snapshot, and releases the lock on success", async () => {
    mockFetchUsers.mockResolvedValueOnce([{ id: "f1" }]).mockResolvedValueOnce([{ id: "g1" }])
    const uiStore = useUIStore()

    await takeSnapshot({ uid: "42", username: "alice" }, uiStore)

    expect(mockFetchUserCounts).toHaveBeenCalledWith("alice", "42", credentials)
    expect(mockBrowser.runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: ActionType.SAVE_SNAPSHOT,
        payload: expect.objectContaining({
          uid: "42",
          followers: [{ id: "f1" }],
          following: [{ id: "g1" }],
          profileCounts: { followers: 2, following: 1 },
        }),
      }),
    )
    expect(mockBrowser.runtime.sendMessage).toHaveBeenCalledWith({
      type: ActionType.SNAPSHOT_COMPLETE,
      payload: "42",
    })
    expect(uiStore.notifyType).toBe("success")
    expect(uiStore.loading).toBe(false)
  })

  it("shows an error and still releases the lock when there's no valid session", async () => {
    mockCollectCredentials.mockReturnValue(null)
    const uiStore = useUIStore()

    await takeSnapshot({ uid: "42", username: "alice" }, uiStore)

    expect(mockFetchUsers).not.toHaveBeenCalled()
    expect(uiStore.notifyType).toBe("error")
    expect(mockBrowser.runtime.sendMessage).toHaveBeenCalledWith({
      type: ActionType.SNAPSHOT_COMPLETE,
      payload: "42",
    })
  })

  it("shows an error and still releases the lock when fetching throws", async () => {
    mockFetchUsers.mockRejectedValue(new Error("network down"))
    const uiStore = useUIStore()

    await takeSnapshot({ uid: "42", username: "alice" }, uiStore)

    expect(uiStore.notifyType).toBe("error")
    expect(uiStore.loading).toBe(false)
    expect(mockBrowser.runtime.sendMessage).toHaveBeenCalledWith({
      type: ActionType.SNAPSHOT_COMPLETE,
      payload: "42",
    })
  })

  it("says how incomplete the list was, and saves nothing, when Instagram returns too few people", async () => {
    mockFetchUsers.mockRejectedValue(
      new InstagramFetchError({ kind: "incomplete", list: "followers", fetched: 150, expected: 176, cause: null }),
    )
    const uiStore = useUIStore()

    await takeSnapshot({ uid: "42", username: "alice" }, uiStore)

    expect(uiStore.notifyType).toBe("error")
    expect(uiStore.notifyMessage).toMatch(/150\/176/)
    expect(mockBrowser.runtime.sendMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: ActionType.SAVE_SNAPSHOT }),
    )
  })

  it("saves, and says how many people Instagram doesn't list, when a list is short of the profile count", async () => {
    mockFetchUserCounts.mockResolvedValue({ followers: 2, following: 114 })
    mockFetchUsers.mockImplementation((_uid: string, kind: string) =>
      Promise.resolve(
        Array.from({ length: kind === "followers" ? 2 : 109 }, (_, i) => ({ id: `${kind}-${i}`, username: "x", fullName: "", avatarURL: "" })),
      ),
    )
    const uiStore = useUIStore()

    await takeSnapshot({ uid: "42", username: "alice" }, uiStore)

    expect(mockBrowser.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: ActionType.SAVE_SNAPSHOT }))
    expect(uiStore.notifyType).toBe("success")
    expect(uiStore.notifyMessage).toMatch(/doesn't list 5 of the following/)
    expect(uiStore.notifyMessage).not.toMatch(/of the followers/)
  })

  it("works without a uiStore (no overlay mounted) without throwing", async () => {
    await expect(takeSnapshot({ uid: "42", username: "alice" }, undefined)).resolves.toBeUndefined()
  })
})

describe("createRouteContentMessage", () => {
  it("routes GET_USER_INFO to resolveUserId", async () => {
    const route = createRouteContentMessage(useUIStore())
    const response = await route({ type: ActionType.GET_USER_INFO, payload: "alice" })
    expect(response).toEqual({ success: true, payload: "42" })
  })

  it("responds with a failure when the user id can't be resolved", async () => {
    mockFindUserId.mockResolvedValue(null)
    const route = createRouteContentMessage(useUIStore())
    const response = await route({ type: ActionType.GET_USER_INFO, payload: "ghost" })
    expect(response).toEqual({ success: false, error: "Could not resolve user id" })
  })

  it("routes TAKE_SNAPSHOT as fire-and-forget and responds immediately", async () => {
    const route = createRouteContentMessage(useUIStore())
    const response = await route({ type: ActionType.TAKE_SNAPSHOT, payload: { uid: "42", username: "alice" } })
    expect(response).toEqual({ success: true })
  })

  it("responds with a failure for an unknown action type", async () => {
    const route = createRouteContentMessage(useUIStore())
    const response = await route({ type: "not-a-real-action" })
    expect(response).toEqual({ success: false, error: "Unknown action type" })
  })
})
