import { beforeEach, describe, expect, it, vi } from "vitest"

const mockDb = {
  getFullList: vi.fn(),
  userMetadata: { where: vi.fn() },
}
vi.mock("../../utils/database", () => ({ database: mockDb }))

const { useAnalysis } = await import("../../composables/useAnalysis")

function mockWhereAnyOf(users: Array<{ id: string, username: string, fullName: string, avatarURL: string, updatedAt: number }>) {
  mockDb.userMetadata.where.mockReturnValue({
    anyOf: () => ({ toArray: async () => users }),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mockWhereAnyOf([])
})

describe("useAnalysis", () => {
  it("computes followers-not-followed-back and following-not-following-back", async () => {
    mockDb.getFullList.mockImplementation(async (_uid: string, _ts: number, isFollowers: boolean) =>
      isFollowers ? new Set(["a", "b", "c"]) : new Set(["b", "c", "d"]),
    )
    mockWhereAnyOf([
      { id: "a", username: "alice", fullName: "Alice", avatarURL: "", updatedAt: 0 },
      { id: "d", username: "dave", fullName: "Dave", avatarURL: "", updatedAt: 0 },
    ])

    const { result, loading, error, analyze } = useAnalysis()
    await analyze("u1", 1000)

    expect(loading.value).toBe(false)
    expect(error.value).toBeNull()
    expect(result.value?.followersNotFollowedBack).toEqual(["a"])
    expect(result.value?.followingNotFollowingBack).toEqual(["d"])
    expect(result.value?.userMap.a.username).toBe("alice")
    expect(result.value?.userMap.d.username).toBe("dave")
  })

  it("produces empty results when every follower is followed back and vice versa", async () => {
    mockDb.getFullList.mockResolvedValue(new Set(["a", "b"]))

    const { result, analyze } = useAnalysis()
    await analyze("u1", 1000)

    expect(result.value?.followersNotFollowedBack).toEqual([])
    expect(result.value?.followingNotFollowingBack).toEqual([])
  })

  it("sets loading true during the analysis and resets it after", async () => {
    let resolveFollowers!: (v: Set<string>) => void
    mockDb.getFullList.mockImplementationOnce(() => new Promise(resolve => { resolveFollowers = resolve }))
    mockDb.getFullList.mockResolvedValueOnce(new Set())

    const { loading, analyze } = useAnalysis()
    const promise = analyze("u1", 1000)

    expect(loading.value).toBe(true)
    resolveFollowers(new Set())
    await promise

    expect(loading.value).toBe(false)
  })

  it("captures a database error without throwing", async () => {
    mockDb.getFullList.mockRejectedValue(new Error("db exploded"))

    const { result, error, analyze } = useAnalysis()
    await analyze("u1", 1000)

    expect(error.value).toBe("db exploded")
    expect(result.value).toBeNull()
  })

  it("resets result/error at the start of a new call", async () => {
    mockDb.getFullList.mockRejectedValueOnce(new Error("first call fails"))
    const { result, error, analyze } = useAnalysis()

    await analyze("u1", 1000)
    expect(error.value).toBe("first call fails")

    mockDb.getFullList.mockResolvedValue(new Set())
    await analyze("u1", 2000)

    expect(error.value).toBeNull()
    expect(result.value).toEqual({ followersNotFollowedBack: [], followingNotFollowingBack: [], userMap: {} })
  })
})
