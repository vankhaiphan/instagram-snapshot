import { readFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  checkProfileExists,
  collectCredentials,
  findAppId,
  findCsrfToken,
  findUserId,
  findWwwClaim,
  fetchUserCounts,
  fetchUsers,
  fetchWithRetry,
  InstagramFetchError,
  allowedShortfall,
  parseProfileCounts,
  parseProfileName,
  pickProfileFullName,
} from "../../utils/instagram"
import type { InstagramCredentials } from "../../types/instapi"

const credentials: InstagramCredentials = { appId: "app-1", csrfToken: "csrf-1", wwwClaim: "" }

function clearCookies(): void {
  document.cookie.split(";").forEach((entry) => {
    const name = entry.split("=")[0]?.trim()
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT`
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
  document.body.innerHTML = ""
  clearCookies()
  sessionStorage.clear()
})

describe("credential scraping", () => {
  it("extracts appId from page HTML", () => {
    document.body.innerHTML = 'window.__initial={"APP_ID":"123456789","other":1}'
    expect(findAppId()).toBe("123456789")
  })

  it("returns null when appId is absent", () => {
    document.body.innerHTML = "<div>nothing here</div>"
    expect(findAppId()).toBeNull()
  })

  it("extracts csrfToken from cookies", () => {
    document.cookie = "csrftoken=abc123xyz"
    expect(findCsrfToken()).toBe("abc123xyz")
  })

  it("returns null when csrfToken cookie is absent", () => {
    expect(findCsrfToken()).toBeNull()
  })

  it("extracts wwwClaim from sessionStorage", () => {
    sessionStorage.setItem("www-claim-v2", "claim-value")
    expect(findWwwClaim()).toBe("claim-value")
  })

  it("collectCredentials requires appId and csrfToken but tolerates a missing wwwClaim", () => {
    document.body.innerHTML = '{"APP_ID":"111"}'
    document.cookie = "csrftoken=tok"
    expect(collectCredentials()).toEqual({ appId: "111", csrfToken: "tok", wwwClaim: "" })
  })

  it("collectCredentials returns null when csrfToken is missing", () => {
    document.body.innerHTML = '{"APP_ID":"111"}'
    expect(collectCredentials()).toBeNull()
  })

  it("collectCredentials returns null when appId is missing", () => {
    document.cookie = "csrftoken=tok"
    expect(collectCredentials()).toBeNull()
  })
})

describe("findUserId", () => {
  it("extracts the numeric profile id from the profile page HTML", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response('{"profile_id":"987654321"}', { status: 200 })),
    )
    await expect(findUserId("someuser")).resolves.toBe("987654321")
  })

  it("returns null when the page doesn't contain a profile id", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html></html>", { status: 200 })))
    await expect(findUserId("someuser")).resolves.toBeNull()
  })

  it("returns null (never throws) when every fetch attempt fails", async () => {
    vi.useFakeTimers()
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")))

    const promise = findUserId("someuser")
    await vi.advanceTimersByTimeAsync(5000)
    await expect(promise).resolves.toBeNull()
  })
})

describe("fetchWithRetry", () => {
  it("returns the response on the first successful attempt without retrying", async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response("ok", { status: 200 }))
    vi.stubGlobal("fetch", mockFetch)

    const response = await fetchWithRetry("https://example.com", {}, { maxRetries: 3 })

    expect(response.ok).toBe(true)
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it("respects the Retry-After header on a 429, then succeeds", async () => {
    vi.useFakeTimers()
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "1" } }))
      .mockResolvedValueOnce(new Response("ok", { status: 200 }))
    vi.stubGlobal("fetch", mockFetch)

    const promise = fetchWithRetry("https://example.com", {}, { maxRetries: 3, retryDelayMs: 200, timeoutMs: 5000 })
    await vi.advanceTimersByTimeAsync(3000)
    const response = await promise

    expect(response.ok).toBe(true)
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it("throws after exhausting retries on repeated server errors", async () => {
    vi.useFakeTimers()
    const mockFetch = vi.fn().mockResolvedValue(new Response(null, { status: 503, statusText: "Down" }))
    vi.stubGlobal("fetch", mockFetch)

    const promise = fetchWithRetry("https://example.com", {}, { maxRetries: 2, retryDelayMs: 100, timeoutMs: 1000 })
    const assertion = expect(promise).rejects.toThrow(/HTTP 503/)
    await vi.advanceTimersByTimeAsync(5000)
    await assertion

    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it("aborts and reports a clear timeout error", async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const error = new Error("The operation was aborted")
            error.name = "AbortError"
            reject(error)
          })
        }),
      ),
    )

    const promise = fetchWithRetry("https://example.com", {}, { maxRetries: 1, timeoutMs: 1000 })
    const assertion = expect(promise).rejects.toThrow("Request timed out")
    await vi.advanceTimersByTimeAsync(1500)
    await assertion
  })
})

describe("fetchUsers", () => {
  it("paginates until next_max_id is null, dedupes by id, and skips invalid entries", async () => {
    const page1 = {
      users: [
        { pk: "1", username: "a", full_name: "A", profile_pic_url: "url1", is_private: false, is_verified: false },
        { username: "no-id-entry" }, // invalid: no pk/pk_id at all
        { pk: "2", username: "b" },
      ],
      next_max_id: "cursor2",
    }
    const page2 = {
      users: [
        { pk: "2", username: "b-duplicate-should-not-overwrite" },
        { pk: "3", username: "c" },
      ],
      next_max_id: null,
    }
    const mockFetch = vi.fn((url: string) =>
      Promise.resolve(new Response(JSON.stringify(url.includes("max_id=") ? page2 : page1), { status: 200 })),
    )
    vi.stubGlobal("fetch", mockFetch)

    const users = await fetchUsers("target-uid", "followers", credentials)

    expect(users.map(u => u.id).sort()).toEqual(["1", "2", "3"])
    expect(users.find(u => u.id === "2")?.username).toBe("b")
    // 1 pass that finds everything + 2 passes that add nothing new -> stop.
    expect(mockFetch).toHaveBeenCalledTimes(6)
  })

  it("stops early once targetCount is reached, even across parallel streams", async () => {
    const page = {
      users: [
        { pk: "1", username: "a" },
        { pk: "2", username: "b" },
      ],
      next_max_id: "cursor2",
    }
    // A fresh Response per call — Response bodies can only be read once, and
    // parallel streams may each read a call's response independently.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify(page), { status: 200 }))),
    )

    const users = await fetchUsers("target-uid", "followers", credentials, { targetCount: 2 })

    expect(users).toHaveLength(2)
  })

  it("throws InstagramFetchError when a page fails validation and nothing else was fetched", async () => {
    // `users` must be an array per the schema — a string violates it outright.
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response('{"users":"not-an-array"}', { status: 200 })))

    const error = await fetchUsers("target-uid", "following", credentials).catch(e => e)
    expect(error).toBeInstanceOf(InstagramFetchError)
    expect(error.reason).toEqual({ kind: "invalid_response", message: expect.any(String) })
  })

  it("classifies a 200 response with a non-JSON (e.g. HTML checkpoint page) body as invalid_response, not an uncaught throw, after retrying", async () => {
    vi.useFakeTimers()
    const mockFetch = vi
      .fn()
      .mockResolvedValue(new Response("<!DOCTYPE html><html>Please wait a few minutes…</html>", { status: 200 }))
    vi.stubGlobal("fetch", mockFetch)

    const promise = fetchUsers("target-uid", "followers", credentials).catch(e => e)
    await vi.advanceTimersByTimeAsync(30_000)
    const error = await promise

    expect(error).toBeInstanceOf(InstagramFetchError)
    expect(error.reason).toEqual({ kind: "invalid_response", message: expect.any(String) })
    // Retries the same throttled page a few times before giving up, since
    // Instagram's soft anti-scraping block looks exactly like this.
    expect(mockFetch).toHaveBeenCalledTimes(3)
  })

  it("classifies a non-ok HTTP response with nothing fetched as an http_error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 403 })))

    const error = await fetchUsers("target-uid", "followers", credentials).catch(e => e)
    expect(error).toBeInstanceOf(InstagramFetchError)
    expect(error.reason).toEqual({ kind: "http_error", status: 403 })
  })

  it("classifies a thrown fetch failure with nothing fetched as a network_error", async () => {
    vi.useFakeTimers()
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("getaddrinfo ENOTFOUND")))

    const promise = fetchUsers("target-uid", "followers", credentials).catch(e => e)
    await vi.advanceTimersByTimeAsync(30_000)
    const error = await promise

    expect(error).toBeInstanceOf(InstagramFetchError)
    expect(error.reason).toEqual({ kind: "network_error", message: "getaddrinfo ENOTFOUND" })
  })

  it("does NOT throw when zero results is legitimate (no failure occurred)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response(JSON.stringify({ users: [], next_max_id: null }), { status: 200 }))),
    )

    await expect(fetchUsers("target-uid", "followers", credentials)).resolves.toEqual([])
  })

  it("without a target count, returns partial results when a later page fails (nothing to check against)", async () => {
    const page1 = { users: [{ pk: "1", username: "a" }], next_max_id: "cursor2" }
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(page1), { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
    vi.stubGlobal("fetch", mockFetch)

    const users = await fetchUsers("target-uid", "followers", credentials)

    expect(users.map(u => u.id)).toEqual(["1"])
  })
})

/** Builds a followers page holding the given ids. */
function pageOf(ids: number[], nextMaxId: string | null = null): string {
  return JSON.stringify({ users: ids.map(id => ({ pk: String(id), username: `u${id}` })), next_max_id: nextMaxId })
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i)
}

/**
 * Simulates Instagram's real behavior (observed 2026-12-12 on a 176-follower
 * account): every pass — one rank_token — ends "normally" (no next_max_id)
 * after returning only a subset, a different subset per pass.
 */
function stubPassesReturning(subsets: number[][]) {
  const passByRankToken = new Map<string, number>()
  const mockFetch = vi.fn((url: string) => {
    const rankToken = new URL(url).searchParams.get("rank_token") ?? ""
    if (!passByRankToken.has(rankToken)) passByRankToken.set(rankToken, passByRankToken.size)
    const pass = passByRankToken.get(rankToken)!
    const ids = subsets[Math.min(pass, subsets.length - 1)]
    return Promise.resolve(new Response(pageOf(ids), { status: 200 }))
  })
  vi.stubGlobal("fetch", mockFetch)
  return { mockFetch, passCount: () => passByRankToken.size }
}

describe("fetchUsers: multi-pass union and completeness", () => {
  it("without a target, keeps running passes and unions them until two passes in a row add nothing", async () => {
    const { passCount } = stubPassesReturning([range(1, 3), range(2, 5), range(1, 5)])

    const users = await fetchUsers("target-uid", "followers", credentials)

    expect(users.map(u => Number(u.id)).sort((a, b) => a - b)).toEqual(range(1, 5))
    // pass 1: +3, pass 2: +2, pass 3: +0, pass 4: +0 -> stop
    expect(passCount()).toBe(4)
  })

  it("with a target, throws an 'incomplete' error when even a converged union is short by more than 10%", async () => {
    stubPassesReturning([range(1, 85)])

    const error = await fetchUsers("target-uid", "followers", credentials, { targetCount: 100 }).catch(e => e)

    expect(error).toBeInstanceOf(InstagramFetchError)
    expect(error.reason).toEqual({ kind: "incomplete", list: "followers", fetched: 85, expected: 100, cause: null })
    expect(error.message).toMatch(/85.*100/)
  })

  it("accepts a union short by more than 2% (up to 10%) once it has converged — passes keep adding nobody, no page failed", async () => {
    // Real case 2026-12-12: profile count 114 following, Instagram's own UI
    // and every API pass list 109 (likely deactivated/hidden accounts).
    stubPassesReturning([range(1, 104), range(6, 109)])

    const users = await fetchUsers("target-uid", "following", credentials, { targetCount: 114 })

    expect(users).toHaveLength(109)
  })

  it("refuses a short union that had NOT converged — still growing when the pass limit was hit", async () => {
    // Each pass adds exactly one new person, so it never converges.
    stubPassesReturning(range(1, 20).map(k => range(1, 85 + k)))

    const error = await fetchUsers("target-uid", "followers", credentials, { targetCount: 100 }).catch(e => e)

    expect(error.reason).toMatchObject({ kind: "incomplete", expected: 100, cause: null })
    expect(error.reason.fetched).toBeLessThan(100 - allowedShortfall(100))
  })

  it("with a target, accepts a union within the allowed shortfall (2%)", async () => {
    stubPassesReturning([range(1, 98)])

    const users = await fetchUsers("target-uid", "followers", credentials, { targetCount: 100 })

    expect(users).toHaveLength(98)
  })

  it("reaches the target by unioning passes that are each incomplete", async () => {
    stubPassesReturning([range(1, 70), range(31, 100)])

    const users = await fetchUsers("target-uid", "followers", credentials, { targetCount: 100 })

    expect(users).toHaveLength(100)
  })

  it("stops launching new passes after a page failure, and reports it as the cause of an incomplete result", async () => {
    const mockFetch = vi.fn((url: string) =>
      Promise.resolve(
        url.includes("max_id=")
          ? new Response(null, { status: 429 })
          : new Response(pageOf([1, 2], "cursor2"), { status: 200 }),
      ),
    )
    vi.stubGlobal("fetch", mockFetch)
    vi.useFakeTimers()

    const promise = fetchUsers("target-uid", "followers", credentials, { targetCount: 50 }).catch(e => e)
    await vi.advanceTimersByTimeAsync(120_000)
    const error = await promise

    expect(error.reason).toEqual({
      kind: "incomplete",
      list: "followers",
      fetched: 2,
      expected: 50,
      cause: { kind: "http_error", status: 429 },
    })
    // Only the passes already running when the failure happened — no new ones.
    const passes = new Set(mockFetch.mock.calls.map(([url]) => new URL(url).searchParams.get("rank_token")))
    expect(passes.size).toBeLessThanOrEqual(2)
  })
})

const membersOf = (ids: number[]) =>
  ids.map(id => ({ id: String(id), username: `u${id}`, fullName: `User ${id}`, avatarURL: `https://example.com/${id}.jpg` }))
/** The previous snapshot: these people listed, `profileCount` on the profile at the time (null = not recorded). */
const previousOf = (ids: number[], profileCount: number | null) => ({ members: membersOf(ids), profileCount })
const sortedIds = (users: { id: string }[]) => users.map(u => Number(u.id)).sort((a, b) => a - b)

/** A profile page as Instagram serves it: an og:description naming the profile, or none when it doesn't exist. */
function profilePage(username: string | null): string {
  const meta = username
    ? `<meta property="og:description" content="1 Followers, 1 Following, 1 Posts - See Instagram photos and videos from X (&#064;${username})" />`
    : ""
  return `<html><head>${meta}</head><body></body></html>`
}

/**
 * Passes like `stubPassesReturning`; a profile page `/u<id>/` exists unless its
 * id is in `gone`. With `throttled`, every profile page comes back without an
 * og:description, as Instagram's soft throttle does.
 */
function stubPassesAndProfiles(
  subsets: number[][],
  {
    gone = [] as number[],
    throttled = false,
    unfollowed = [] as number[],
    searchBroken = false,
    foundByName = [] as number[],
  } = {},
) {
  const passes = stubPassesReturning(subsets)
  const passFetch = passes.mockFetch.getMockImplementation()!
  const checked: string[] = []
  const searched: string[] = []
  const searchedByName: string[] = []
  const listed = new Set(subsets.flat())
  passes.mockFetch.mockImplementation((url: string) => {
    const parsedUrl = new URL(url)
    const nameQuery = parsedUrl.pathname.includes("/target-uid/") ? parsedUrl.searchParams.get("query") : null
    if (nameQuery) {
      // The tracked profile's own list, searched by name: finds the listed ones plus `foundByName`.
      searchedByName.push(nameQuery)
      const id = Number(nameQuery.slice(1))
      const found = !searchBroken && (listed.has(id) || foundByName.includes(id))
      const body = JSON.stringify({ users: found ? [{ pk: String(id), username: nameQuery }] : [], next_max_id: null })
      return Promise.resolve(new Response(body, { status: 200 }))
    }
    const searchedId = parsedUrl.searchParams.has("query") ? parsedUrl.pathname.match(/friendships\/(\d+)\//)?.[1] : undefined
    if (searchedId) {
      // Their own list, searched for the tracked profile: found unless they unfollowed (or the search is broken).
      searched.push(searchedId)
      const found = !searchBroken && !unfollowed.includes(Number(searchedId))
      const body = JSON.stringify({ users: found ? [{ pk: "target-uid", username: "tracked" }] : [], next_max_id: null })
      return Promise.resolve(new Response(body, { status: 200 }))
    }
    const profile = parsedUrl.pathname.match(/^\/u(\d+)\/$/)
    if (!profile) return passFetch(url)
    checked.push(profile[1])
    const exists = !throttled && !gone.includes(Number(profile[1]))
    return Promise.resolve(new Response(profilePage(exists ? `u${profile[1]}` : null), { status: 200 }))
  })
  return { ...passes, profileChecks: () => checked, searches: () => searched, nameSearches: () => searchedByName }
}

describe("checkProfileExists", () => {
  it("tells an existing profile, a missing one and an answer for another profile apart", async () => {
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      const name = new URL(url).pathname.replaceAll("/", "")
      if (name === "other") return Promise.resolve(new Response(profilePage("someone_else"), { status: 200 }))
      if (name === "notfound") return Promise.resolve(new Response("", { status: 404 }))
      return Promise.resolve(new Response(profilePage(name === "alive" ? "alive" : null), { status: 200 }))
    }))

    await expect(checkProfileExists("alive")).resolves.toBe("exists")
    await expect(checkProfileExists("deactivated")).resolves.toBe("gone")
    await expect(checkProfileExists("notfound")).resolves.toBe("gone")
    await expect(checkProfileExists("other")).resolves.toBe("unknown")
  })
})

describe("fetchUsers: reconciling against the previous snapshot and the count", () => {
  it("keeps previously-seen people Instagram hid today when the count hasn't changed", async () => {
    // Real case 2026-12-13: count unchanged at 564, previous list 563, passes
    // plateaued at 513 — the 50 missing were hidden that day, not gone.
    stubPassesReturning([range(1, 80)])

    const users = await fetchUsers("target-uid", "followers", credentials, {
      targetCount: 100,
      previous: previousOf(range(1, 100), 100),
    })

    expect(sortedIds(users)).toEqual(range(1, 100))
  })

  it("keeps hidden people even when the list is short by less than 2% (no fake unfollows within tolerance)", async () => {
    stubPassesReturning([range(1, 99)])

    const users = await fetchUsers("target-uid", "followers", credentials, {
      targetCount: 100,
      previous: previousOf(range(1, 100), 100),
    })

    expect(sortedIds(users)).toEqual(range(1, 100))
  })

  it("keeps each hidden person's stored profile details, so saving them again keeps their name and avatar", async () => {
    stubPassesReturning([range(1, 90)])

    const users = await fetchUsers("target-uid", "followers", credentials, {
      targetCount: 100,
      previous: previousOf(range(1, 100), 100),
    })

    expect(users.find(u => u.id === "100")).toMatchObject({
      username: "u100",
      fullName: "User 100",
      avatarURL: "https://example.com/100.jpg",
    })
  })

  it("records someone as gone when the count dropped by exactly the people missing", async () => {
    stubPassesReturning([range(1, 99)])

    const users = await fetchUsers("target-uid", "followers", credentials, {
      targetCount: 99,
      previous: previousOf(range(1, 100), 100),
    })

    expect(sortedIds(users)).toEqual(range(1, 99))
  })

  it("records an unfollow on a profile whose count always includes accounts Instagram never lists", async () => {
    // A following list of 109 listed at a count of 114, every time. One unfollow: 113 counted, 108 listed.
    const { passCount, nameSearches } = stubPassesAndProfiles([range(1, 108)])
    vi.useFakeTimers()

    const promise = fetchUsers("target-uid", "following", credentials, {
      targetCount: 113,
      previous: previousOf(range(1, 109), 114),
    })
    await vi.advanceTimersByTimeAsync(60_000)

    expect(sortedIds(await promise)).toEqual(range(1, 108))
    // 108 is everyone listable: no passes beyond the two started in parallel.
    expect(passCount()).toBeLessThanOrEqual(2)
    // The one missing was looked up (with a control before and after), and not found.
    expect(nameSearches()).toEqual(["u1", "u109", "u1"])
  })

  it("keeps someone the count calls gone when a search finds them still there (the unlisted gap shifted)", async () => {
    // Real case 2026-12-20: 109 listed at 114 counted. Today one of the 5 unlisted
    // dropped out of the count, 109 is hidden, and 110 is newly followed:
    // 109 listed at 114 again, so the count says nobody is hidden and 109 left.
    stubPassesAndProfiles([[...range(1, 108), 110]], { foundByName: [109] })
    vi.useFakeTimers()

    const promise = fetchUsers("target-uid", "following", credentials, {
      targetCount: 114,
      previous: previousOf(range(1, 109), 114),
      username: "tracked",
    })
    await vi.advanceTimersByTimeAsync(60_000)

    expect(sortedIds(await promise)).toEqual(range(1, 110))
  })

  it("accepts the same listable people as last time on a profile with a stable unlisted gap", async () => {
    stubPassesReturning([range(1, 109)])

    const users = await fetchUsers("target-uid", "following", credentials, {
      targetCount: 114,
      previous: previousOf(range(1, 109), 114),
    })

    expect(users).toHaveLength(109)
  })

  it("refuses when the count says some of the missing left but not which ones", async () => {
    // Count 100 -> 99 (one left), 20 missing: 19 hidden + 1 gone, and no check confirms anyone.
    stubPassesAndProfiles([range(1, 80)])
    vi.useFakeTimers()

    const promise = fetchUsers("target-uid", "followers", credentials, {
      targetCount: 99,
      previous: previousOf(range(1, 100), 100),
    }).catch(e => e)
    await vi.advanceTimersByTimeAsync(120_000)
    const error = await promise

    expect(error.reason).toMatchObject({ kind: "incomplete", fetched: 80, expected: 99 })
  })

  it("resolves it when exactly the hidden number of missing people no longer have a profile (deactivated)", async () => {
    // Real case 2026-12-18: count 179 -> 169, 168 listed after 10 passes, 12 missing, room for 1.
    const { profileChecks } = stubPassesAndProfiles([range(1, 89)], { gone: [95] })
    vi.useFakeTimers()

    const promise = fetchUsers("target-uid", "followers", credentials, {
      targetCount: 90,
      previous: previousOf(range(1, 100), 100),
    })
    await vi.advanceTimersByTimeAsync(60_000)
    const users = await promise

    expect(sortedIds(users)).toEqual([...range(1, 89), 95])
    expect(users.find(u => u.id === "95")).toMatchObject({ fullName: "User 95" })
    // A control profile before and after, plus the 11 missing.
    expect(profileChecks()).toHaveLength(13)
  })

  it("resolves it when searching the list by name finds exactly the hidden number (private accounts too)", async () => {
    // Real case 2026-12-18: the search box finds followers the plain list hides.
    const { nameSearches, searches, profileChecks } = stubPassesAndProfiles([range(1, 89)], { foundByName: [97] })
    vi.useFakeTimers()

    const promise = fetchUsers("target-uid", "followers", credentials, {
      targetCount: 90,
      previous: previousOf(range(1, 100), 100),
      username: "tracked",
    })
    await vi.advanceTimersByTimeAsync(60_000)

    expect(sortedIds(await promise)).toEqual([...range(1, 89), 97])
    // A control before and after, plus the 11 missing; nothing else needed.
    expect(nameSearches()).toHaveLength(13)
    expect(searches()).toHaveLength(0)
    expect(profileChecks()).toHaveLength(0)
  })

  it("refuses when searching by name finds more than the count leaves room for", async () => {
    stubPassesAndProfiles([range(1, 89)], { foundByName: [97, 98] })
    vi.useFakeTimers()

    const promise = fetchUsers("target-uid", "followers", credentials, {
      targetCount: 90,
      previous: previousOf(range(1, 100), 100),
      username: "tracked",
    }).catch(e => e)
    await vi.advanceTimersByTimeAsync(60_000)

    expect((await promise).reason).toMatchObject({ kind: "incomplete", fetched: 89 })
  })

  it("resolves it when searching their own lists finds exactly the hidden number still following", async () => {
    // 11 of the 12 missing unfollowed; 100 still follows but wasn't listed today.
    const { searches, profileChecks } = stubPassesAndProfiles([range(1, 89)], { unfollowed: range(90, 99) })
    vi.useFakeTimers()

    const promise = fetchUsers("target-uid", "followers", credentials, {
      targetCount: 90,
      previous: previousOf(range(1, 100), 100),
      username: "tracked",
    })
    await vi.advanceTimersByTimeAsync(60_000)
    const users = await promise

    expect(sortedIds(users)).toEqual([...range(1, 89), 100])
    // A control before and after, plus the 11 missing; no profile pages needed.
    expect(searches()).toHaveLength(13)
    expect(profileChecks()).toHaveLength(0)
  })

  it("falls back to profile pages for those the search didn't find (private or deactivated)", async () => {
    // Nobody found by searching (all private, say); 95 is deactivated.
    stubPassesAndProfiles([range(1, 89)], { unfollowed: range(90, 100), gone: [95] })
    vi.useFakeTimers()

    const promise = fetchUsers("target-uid", "followers", credentials, {
      targetCount: 90,
      previous: previousOf(range(1, 100), 100),
      username: "tracked",
    })
    await vi.advanceTimersByTimeAsync(60_000)

    expect(sortedIds(await promise)).toEqual([...range(1, 89), 95])
  })

  it("refuses when searching finds more still following than the count leaves room for", async () => {
    stubPassesAndProfiles([range(1, 89)], { unfollowed: range(92, 99) })
    vi.useFakeTimers()

    const promise = fetchUsers("target-uid", "followers", credentials, {
      targetCount: 90,
      previous: previousOf(range(1, 100), 100),
      username: "tracked",
    }).catch(e => e)
    await vi.advanceTimersByTimeAsync(60_000)

    expect((await promise).reason).toMatchObject({ kind: "incomplete", fetched: 89 })
  })

  it("doesn't trust searching when the control isn't found, and falls back to profile pages", async () => {
    const { searches } = stubPassesAndProfiles([range(1, 89)], { searchBroken: true, gone: [95] })
    vi.useFakeTimers()

    const promise = fetchUsers("target-uid", "followers", credentials, {
      targetCount: 90,
      previous: previousOf(range(1, 100), 100),
      username: "tracked",
    })
    await vi.advanceTimersByTimeAsync(60_000)

    expect(sortedIds(await promise)).toEqual([...range(1, 89), 95])
    expect(searches()).toHaveLength(1)
  })

  it("asks the person when the checks can't settle it, and keeps whoever they say is still there", async () => {
    stubPassesAndProfiles([range(1, 89)])
    const askWhoStayed = vi.fn().mockResolvedValue(["97"])
    vi.useFakeTimers()

    const promise = fetchUsers("target-uid", "followers", credentials, {
      targetCount: 90,
      previous: previousOf(range(1, 100), 100),
      askWhoStayed,
    })
    await vi.advanceTimersByTimeAsync(120_000)

    expect(sortedIds(await promise)).toEqual([...range(1, 89), 97])
    expect(askWhoStayed).toHaveBeenCalledWith(expect.objectContaining({
      list: "followers",
      maxStillThere: 1,
      minStillThere: 0,
      confirmed: [],
    }))
    expect(askWhoStayed.mock.calls[0][0].candidates.map((p: { id: string }) => p.id)).toEqual(range(90, 100).map(String))
  })

  it("asks about the rest with whoever the checks already found ticked, when they found too few", async () => {
    // Real case 2026-12-23: 2 hidden, 11 missing; searching their lists finds 1
    // still following, the name search is broken. The find must reach the question.
    stubPassesAndProfiles([range(1, 89)], { unfollowed: range(90, 99) })
    const askWhoStayed = vi.fn().mockResolvedValue(["100", "97"])
    vi.useFakeTimers()

    const promise = fetchUsers("target-uid", "followers", credentials, {
      targetCount: 91,
      previous: previousOf(range(1, 100), 100),
      username: "tracked",
      askWhoStayed,
    })
    await vi.advanceTimersByTimeAsync(120_000)

    expect(sortedIds(await promise)).toEqual([...range(1, 89), 97, 100])
    expect(askWhoStayed).toHaveBeenCalledWith(expect.objectContaining({ maxStillThere: 2, minStillThere: 1, confirmed: ["100"] }))
  })

  it("refuses an answer that drops someone the checks found still there", async () => {
    stubPassesAndProfiles([range(1, 89)], { unfollowed: range(90, 99) })
    vi.useFakeTimers()

    const promise = fetchUsers("target-uid", "followers", credentials, {
      targetCount: 91,
      previous: previousOf(range(1, 100), 100),
      username: "tracked",
      askWhoStayed: () => Promise.resolve(["97"]),
    }).catch(e => e)
    await vi.advanceTimersByTimeAsync(120_000)

    expect((await promise).reason).toMatchObject({ kind: "incomplete", fetched: 89 })
  })

  it("accepts an answer that nobody missing is still there (the hidden one is new)", async () => {
    stubPassesAndProfiles([range(1, 89)])
    vi.useFakeTimers()

    const promise = fetchUsers("target-uid", "followers", credentials, {
      targetCount: 90,
      previous: previousOf(range(1, 100), 100),
      askWhoStayed: () => Promise.resolve([]),
    })
    await vi.advanceTimersByTimeAsync(120_000)

    expect(sortedIds(await promise)).toEqual(range(1, 89))
  })

  it.each([
    ["more than the count leaves room for", ["97", "98"]],
    ["someone who isn't missing", ["5"]],
    ["nothing (cancelled)", null],
  ])("refuses when the person's answer is %s", async (_label, answer) => {
    stubPassesAndProfiles([range(1, 89)])
    vi.useFakeTimers()

    const promise = fetchUsers("target-uid", "followers", credentials, {
      targetCount: 90,
      previous: previousOf(range(1, 100), 100),
      askWhoStayed: () => Promise.resolve(answer),
    }).catch(e => e)
    await vi.advanceTimersByTimeAsync(120_000)

    expect((await promise).reason).toMatchObject({ kind: "incomplete", fetched: 89 })
  })

  it("refuses when the number of gone profiles doesn't match the hidden number", async () => {
    stubPassesAndProfiles([range(1, 89)], { gone: [95, 96] })
    vi.useFakeTimers()

    const promise = fetchUsers("target-uid", "followers", credentials, {
      targetCount: 90,
      previous: previousOf(range(1, 100), 100),
    }).catch(e => e)
    await vi.advanceTimersByTimeAsync(60_000)

    expect((await promise).reason).toMatchObject({ kind: "incomplete", fetched: 89, expected: 90 })
  })

  it("refuses without checking anyone when a profile known to exist doesn't load (throttled)", async () => {
    const { profileChecks } = stubPassesAndProfiles([range(1, 89)], { gone: [95], throttled: true })
    vi.useFakeTimers()

    const promise = fetchUsers("target-uid", "followers", credentials, {
      targetCount: 90,
      previous: previousOf(range(1, 100), 100),
    }).catch(e => e)
    await vi.advanceTimersByTimeAsync(60_000)

    expect((await promise).reason).toMatchObject({ kind: "incomplete", fetched: 89 })
    expect(profileChecks()).toHaveLength(1)
  })

  it("keeps reading past 4 passes when the count says someone left, until it can tell who", async () => {
    const { passCount } = stubPassesReturning(range(1, 20).map(k => range(1, Math.min(99, 90 + k))))

    const users = await fetchUsers("target-uid", "followers", credentials, {
      targetCount: 99,
      previous: previousOf(range(1, 100), 100),
    })

    expect(sortedIds(users)).toEqual(range(1, 99))
    expect(passCount()).toBeGreaterThan(4)
  })

  it("keeps new people the passes return alongside the hidden ones", async () => {
    stubPassesReturning([[...range(1, 80), 101, 102]])

    const users = await fetchUsers("target-uid", "followers", credentials, {
      targetCount: 100,
      previous: previousOf(range(1, 98), 98),
    })

    expect(sortedIds(users)).toEqual([...range(1, 98), 101, 102])
  })

  it("refuses when more than 10% of the count are new people no pass has listed yet", async () => {
    stubPassesReturning([range(1, 50)])

    const error = await fetchUsers("target-uid", "followers", credentials, {
      targetCount: 100,
      previous: previousOf(range(1, 50), 50),
    }).catch(e => e)

    expect(error.reason).toMatchObject({ kind: "incomplete", fetched: 50, expected: 100 })
  })

  it("refuses rather than keep more than 20% of the count as hidden", async () => {
    stubPassesReturning([range(1, 70)])

    const error = await fetchUsers("target-uid", "followers", credentials, {
      targetCount: 100,
      previous: previousOf(range(1, 100), 100),
    }).catch(e => e)

    expect(error.reason).toMatchObject({ kind: "incomplete", fetched: 70, expected: 100 })
  })

  it("doesn't keep anyone when a page failed: the list is refused with that failure as the cause", async () => {
    vi.stubGlobal("fetch", vi.fn((url: string) =>
      Promise.resolve(
        url.includes("max_id=")
          ? new Response(null, { status: 403 })
          : new Response(pageOf(range(1, 80), "cursor2"), { status: 200 }),
      )))
    vi.useFakeTimers()

    const promise = fetchUsers("target-uid", "followers", credentials, {
      targetCount: 100,
      previous: previousOf(range(1, 100), 100),
    }).catch(e => e)
    await vi.advanceTimersByTimeAsync(120_000)
    const error = await promise

    expect(error.reason).toMatchObject({ kind: "incomplete", expected: 100, cause: { kind: "http_error", status: 403 } })
  })

  it("runs at most 4 passes once keeping the missing would settle the list", async () => {
    // Each pass adds one more person: without a previous list this runs to the 10-pass cap.
    const { passCount } = stubPassesReturning(range(1, 20).map(k => range(1, 80 + k)))

    const users = await fetchUsers("target-uid", "followers", credentials, {
      targetCount: 100,
      previous: previousOf(range(1, 100), 100),
    })

    expect(passCount()).toBe(4)
    expect(users).toHaveLength(100)
  })

  it("refuses when people are missing and the previous snapshot didn't record the count", async () => {
    // Real case 2026-12-13, a following list: 287 listed at a count of 289
    // (not recorded), now 284. Assuming "unchanged" kept 5 real unfollows.
    stubPassesReturning([range(1, 282)])

    const error = await fetchUsers("target-uid", "following", credentials, {
      targetCount: 284,
      previous: previousOf(range(1, 287), null),
    }).catch(e => e)

    expect(error.reason).toMatchObject({ kind: "incomplete", fetched: 282, expected: 284 })
  })

  it("without a recorded previous count, records the missing as gone when the whole count is listed", async () => {
    stubPassesReturning([range(1, 95)])

    const users = await fetchUsers("target-uid", "followers", credentials, {
      targetCount: 95,
      previous: previousOf(range(1, 100), null),
    })

    expect(sortedIds(users)).toEqual(range(1, 95))
  })

  it("without a recorded previous count, accepts a converged list when nobody seen before is missing", async () => {
    stubPassesReturning([range(1, 109)])

    const users = await fetchUsers("target-uid", "following", credentials, {
      targetCount: 114,
      previous: previousOf(range(1, 109), null),
    })

    expect(users).toHaveLength(109)
  })

  it("refuses when someone who'd have to be kept has no stored username (they can't be saved again)", async () => {
    stubPassesReturning([range(1, 80)])
    const previous = previousOf(range(1, 100), 100)
    previous.members[99] = { ...previous.members[99], username: "" }

    const error = await fetchUsers("target-uid", "followers", credentials, { targetCount: 100, previous })
      .catch(e => e)

    expect(error.reason).toMatchObject({ kind: "incomplete", fetched: 80, expected: 100 })
  })
})

describe("allowedShortfall", () => {
  it("allows 2% missing, rounded down, but at least 1", () => {
    expect(allowedShortfall(26)).toBe(1)
    expect(allowedShortfall(100)).toBe(2)
    expect(allowedShortfall(176)).toBe(3)
    expect(allowedShortfall(1000)).toBe(20)
  })
})

function profileHtml(description: string | null): string {
  const meta = description === null ? "" : `<meta property="og:description" content="${description}" />`
  return `<!DOCTYPE html><html><head>${meta}</head><body></body></html>`
}

describe("parseProfileCounts", () => {
  it("reads exact counts from the profile page's og:description (real 2026-12 format)", () => {
    const html = profileHtml(
      "176 Followers, 114 Following, 6 Posts - See Instagram photos and videos from Jane Doe (@some.profile)",
    )
    expect(parseProfileCounts(html, "some.profile")).toEqual({ followers: 176, following: 114 })
  })

  it("handles thousands separators", () => {
    const html = profileHtml("1,234 Followers, 5.678 Following, 6 Posts - See Instagram photos and videos from X (@someone)")
    expect(parseProfileCounts(html, "someone")).toEqual({ followers: 1234, following: 5678 })
  })

  it("handles localized wording (Vietnamese)", () => {
    const html = profileHtml("176 người theo dõi, 114 đang theo dõi, 6 bài viết - Xem ảnh và video Instagram của X (@someone)")
    expect(parseProfileCounts(html, "someone")).toEqual({ followers: 176, following: 114 })
  })

  it("treats abbreviated counts (12.5K, 3M, 1,2 N) as unknown rather than guessing", () => {
    expect(parseProfileCounts(profileHtml("12.5K Followers, 300 Following, 6 Posts - from X (@a)"), "a"))
      .toEqual({ followers: null, following: 300 })
    expect(parseProfileCounts(profileHtml("3M Followers, 12K Following, 6 Posts - from X (@a)"), "a"))
      .toEqual({ followers: null, following: null })
    expect(parseProfileCounts(profileHtml("1,2 N người theo dõi, 114 đang theo dõi - của X (@a)"), "a"))
      .toEqual({ followers: null, following: 114 })
  })

  it("rejects a description that belongs to a different profile", () => {
    const html = profileHtml("176 Followers, 114 Following, 6 Posts - See Instagram photos and videos from X (@someone_else)")
    expect(parseProfileCounts(html, "someone")).toEqual({ followers: null, following: null })
  })

  it("returns nulls when there is no og:description", () => {
    expect(parseProfileCounts(profileHtml(null), "someone")).toEqual({ followers: null, following: null })
  })
})

function headWith(tags: string): string {
  return `<!DOCTYPE html><html><head>${tags}</head><body></body></html>`
}

describe("parseProfileName", () => {
  it("reads the display name from og:title (entity-encoded, as Instagram serves it)", () => {
    const html = headWith('<meta property="og:title" content="Jane Doe (&#064;some.profile) &#x2022; Instagram photos and videos" />')
    expect(parseProfileName(html, "some.profile")).toBe("Jane Doe")
  })

  it("keeps parentheses and emoji that are part of the name", () => {
    const html = headWith('<meta property="og:title" content="Khải 🌿 (Kai) (@khai.phan.1314) • Instagram photos and videos" />')
    expect(parseProfileName(html, "khai.phan.1314")).toBe("Khải 🌿 (Kai)")
  })

  it("falls back to the <title> tag", () => {
    const html = headWith("<title>Jane Doe (&#064;some.profile) &#x2022; Instagram photos and videos</title>")
    expect(parseProfileName(html, "some.profile")).toBe("Jane Doe")
  })

  it("returns null for a profile with no display name", () => {
    const html = headWith('<meta property="og:title" content="&#064;some.profile &#x2022; Instagram photos and videos" />')
    expect(parseProfileName(html, "some.profile")).toBeNull()
  })

  it("returns null when the title belongs to another profile (stale head after SPA navigation)", () => {
    const html = headWith('<meta property="og:title" content="someone (@someone_else) • Instagram photos and videos" />')
    expect(parseProfileName(html, "some.profile")).toBeNull()
  })
})

describe("pickProfileFullName", () => {
  const titled = headWith('<meta property="og:title" content="Jane Doe (&#064;some.profile) &#x2022; Instagram photos and videos" />')

  it("prefers the page title over the DOM-scraped text", () => {
    expect(pickProfileFullName(titled, "some.profile", "6 posts")).toBe("Jane Doe")
  })

  it("falls back to the scraped text when the title has no name", () => {
    expect(pickProfileFullName(headWith(""), "some.profile", "Jane Doe")).toBe("Jane Doe")
  })

  it("rejects scraped text that is a profile counter, not a name (the real 2026-12-12 bug)", () => {
    for (const counter of ["6 posts", "176 followers", "114 following", "1.2K followers", "6 bài viết", "176 người theo dõi"]) {
      expect(pickProfileFullName(headWith(""), "some.profile", counter)).toBe("")
    }
  })
})

describe("fetchUserCounts", () => {
  it("uses the profile page's og:description first, without calling the older count endpoints", async () => {
    const mockFetch = vi.fn((_url: string) =>
      Promise.resolve(new Response(
        profileHtml("176 Followers, 114 Following, 6 Posts - See Instagram photos and videos from X (@some.profile)"),
        { status: 200 },
      )),
    )
    vi.stubGlobal("fetch", mockFetch)

    await expect(fetchUserCounts("some.profile", "1234567890", credentials)).resolves.toEqual({ followers: 176, following: 114 })
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(String(mockFetch.mock.calls[0][0])).toBe("https://www.instagram.com/some.profile/")
  })
})

describe("architectural boundary: no persistence", () => {
  it("does not import the database or browser storage layers", async () => {
    const source = await readFile(path.resolve(process.cwd(), "src/utils/instagram.ts"), "utf8")
    expect(source).not.toMatch(/from ["']\.\/database["']/)
    expect(source).not.toMatch(/from ["']\.\/polyfill["']/)
    expect(source).not.toMatch(/browser\.storage/)
    expect(source).not.toMatch(/browser\.runtime/)
  })

  it("never touches indexedDB while fetching", async () => {
    const openSpy = vi.spyOn(globalThis.indexedDB, "open")
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response(JSON.stringify({ users: [], next_max_id: null }), { status: 200 }))),
    )

    await fetchUsers("u1", "followers", credentials)

    expect(openSpy).not.toHaveBeenCalled()
  })
})
