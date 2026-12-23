import type { z } from "zod"
import { HTTP_SERVER_ERROR_THRESHOLD, HTTP_TOO_MANY_REQUESTS } from "../constants/http"
import { Second } from "../constants/time"
import type { InstagramCredentials, UserCounts, UserNode } from "../types/instapi"
import { createLogger } from "./logger"
import {
  followListResponseSchema,
  graphqlCountResponseSchema,
  rawFollowUserSchema,
  webProfileInfoResponseSchema,
} from "./schemas"

/*
 * Talks to Instagram and nothing else: requests, parsing, validation. It has
 * no access to the database or to extension storage and sends no extension
 * messages. Credentials come in as an argument, live for one call and are
 * never written anywhere (instagram.test.ts checks the imports to keep it so).
 */

const logger = createLogger("Instagram")

type ListKind = "followers" | "following"

// --- Tuning ---------------------------------------------------------------

/** Users requested per follow-list page. */
const PAGE_SIZE = 100
/** Passes run side by side when the count is known. */
const PARALLEL_PASSES = 2
/** Hard ceiling on passes for one list. */
const PASS_LIMIT = 10
/** Passes in a row that add nobody before the list is taken as converged. */
const IDLE_PASS_LIMIT = 2
/**
 * When a previous list exists, give up re-reading after this many passes if
 * carrying the still-missing people forward already settles the list. Extra
 * passes each cost a whole list and hardly add anyone (measured 2026-12-12/13:
 * passes 5 to 10 on a 564-follower list took 138 requests and found 10).
 */
const PASSES_BEFORE_CARRYING = 4
/** Carrying more than this share of the count forward means the fetch broke, not that today was a low-coverage day. */
const CARRY_LIMIT_RATIO = 0.2
/** Share of the count that may be absent from a list that is still saved. */
const ALLOWED_SHORTFALL_RATIO = 0.02
/** An ambiguous run checks at most this many missing people's profile pages before giving up. */
const MAX_PROFILE_CHECKS = 30
/** More missing people than this is a broken fetch, not something to ask about one by one. */
const MAX_ASKED = 50
/** Page size the web app's follow-list search box uses. */
const SEARCH_PAGE_SIZE = 12
/** Pause between profile-page checks, to stay at a human pace. */
const PROFILE_CHECK_PAUSE_MS = 1000
const HTTP_NOT_FOUND = 404
/**
 * A bigger gap is still accepted once the union has converged (passes stopped
 * adding anyone and no page failed): some counted accounts never show up in
 * any listing (seen: 114 counted, 109 listed in Instagram's own UI). Past this
 * ratio a converged list looks capped or blocked rather than complete.
 */
const CONVERGED_SHORTFALL_RATIO = 0.1

/** `first` sent with the GraphQL count queries; only the count is read. */
const GRAPHQL_SAMPLE = 10

/** Upper bound for a single 429 wait. */
const RATE_LIMIT_WAIT_CAP_MS = 60_000
/** Random spread added to each 429 wait so parallel passes don't retry in lockstep. */
const RATE_LIMIT_SPREAD_MS = 1000
const BACKOFF_FACTOR = 2

/** Tries for a 200 whose body isn't JSON (the soft-throttle interstitial). */
const NON_JSON_TRIES = 3
const NON_JSON_BASE_WAIT_MS = 8000

const GRAPHQL_HASHES: Record<ListKind, readonly string[]> = {
  followers: [
    "c76146de41bb0209fe918a345a767d99",
    "c76146de99bb02f6415203be841dd25a",
    "5882385336d63f0f93829557a0927f3d",
  ],
  following: [
    "5882385336d63f0f93829557a0927f3d",
    "d04b0a864b4b54837c0d870b0e77e076",
    "c76146de41bb0209fe918a345a767d99",
  ],
}

// --- Credentials from the live page ----------------------------------------
// Each reader returns null when its value isn't there (never a stand-in), so
// a caller without a session finds out at once.

const APP_ID_IN_HTML = /"APP_ID":"(\d+)"/
const CSRF_IN_COOKIE = /csrftoken=([^;]+)/
const PROFILE_ID_IN_HTML = /"profile_id":"(\d+)"/
const WWW_CLAIM_KEY = "www-claim-v2"

/** First capture group of `pattern` in `text`, or null when either is absent. */
function captureFrom(text: string | null | undefined, pattern: RegExp): string | null {
  if (!text) return null
  return pattern.exec(text)?.[1] ?? null
}

export function findAppId(): string | null {
  return captureFrom(document.body?.innerHTML, APP_ID_IN_HTML)
}

export function findCsrfToken(): string | null {
  return captureFrom(document.cookie, CSRF_IN_COOKIE)
}

export function findWwwClaim(): string | null {
  let claim: string | null = null
  try {
    claim = sessionStorage.getItem(WWW_CLAIM_KEY)
  } catch {
    // Storage can be off-limits (privacy settings); treat that as "no claim".
  }
  return claim
}

/** What the page offers right now. `appId` and `csrfToken` are mandatory, `wwwClaim` optional. */
export function collectCredentials(): InstagramCredentials | null {
  const session = { appId: findAppId(), csrfToken: findCsrfToken() }
  if (!session.appId || !session.csrfToken) return null
  return { appId: session.appId, csrfToken: session.csrfToken, wwwClaim: findWwwClaim() ?? "" }
}

// --- HTTP ------------------------------------------------------------------

interface FetchRetryOptions {
  maxRetries?: number
  retryDelayMs?: number
  timeoutMs?: number
}

/** What `fetchWithRetry` uses for any option the caller leaves out. */
const RETRY_DEFAULTS = { maxRetries: 3, retryDelayMs: 1000, timeoutMs: 10_000 } as const
const PROFILE_PAGE_RETRY: FetchRetryOptions = { maxRetries: 2, retryDelayMs: 1000, timeoutMs: 10_000 }
const API_RETRY: FetchRetryOptions = { maxRetries: 3, retryDelayMs: 2000, timeoutMs: 15_000 }

function wait(ms: number): Promise<void> {
  return new Promise(done => setTimeout(done, ms))
}

/** `base`, doubled once per earlier attempt. */
function exponential(base: number, attempt: number): number {
  return base * BACKOFF_FACTOR ** attempt
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError"
}

/** A single request that is aborted once `timeoutMs` passes. */
async function requestWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const aborter = new AbortController()
  const timer = setTimeout(() => aborter.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: aborter.signal })
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Wait before retrying a 429: the server's `Retry-After` (seconds) when it
 * sent one, else `fallbackMs`; doubled per attempt, spread by up to
 * RATE_LIMIT_SPREAD_MS, capped at RATE_LIMIT_WAIT_CAP_MS.
 */
function rateLimitWait(response: Response, fallbackMs: number, attempt: number): number {
  const retryAfter = response.headers.get("Retry-After")
  const base = retryAfter ? Number(retryAfter) * Second : fallbackMs
  const spread = Math.random() * RATE_LIMIT_SPREAD_MS
  return Math.min(exponential(base, attempt) + spread, RATE_LIMIT_WAIT_CAP_MS)
}

/**
 * `fetch` with a per-attempt timeout and up to `maxRetries` attempts.
 * Retried: network errors and timeouts, 5xx answers, and 429 answers (with
 * the rate-limit wait above). Any other status, including a 429 on the final
 * attempt, is handed back to the caller as is. When attempts run out the last
 * error is thrown; a timeout surfaces as "Request timed out" and a 5xx as
 * "HTTP <status>: <statusText>".
 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  options: FetchRetryOptions = {},
): Promise<Response> {
  const attempts = options.maxRetries ?? RETRY_DEFAULTS.maxRetries
  const retryBaseMs = options.retryDelayMs ?? RETRY_DEFAULTS.retryDelayMs
  const timeoutMs = options.timeoutMs ?? RETRY_DEFAULTS.timeoutMs

  let attempt = 0
  while (attempt < attempts) {
    const finalAttempt = attempt + 1 === attempts
    let pauseMs: number
    try {
      const response = await requestWithTimeout(url, init, timeoutMs)
      if (response.status === HTTP_TOO_MANY_REQUESTS && !finalAttempt) {
        pauseMs = rateLimitWait(response, retryBaseMs, attempt)
        logger.warn(`Rate limited on attempt ${attempt + 1}/${attempts}; trying again in ${Math.round(pauseMs)}ms`)
      } else if (response.status >= HTTP_SERVER_ERROR_THRESHOLD) {
        const { status, statusText } = response
        throw new Error(`HTTP ${status}: ${statusText}`)
      } else {
        return response
      }
    } catch (failure) {
      if (finalAttempt) throw isAbort(failure) ? new Error("Request timed out") : failure
      pauseMs = exponential(retryBaseMs, attempt)
    }
    await wait(pauseMs)
    attempt += 1
  }

  throw new Error("Max retries exceeded")
}

function profilePageUrl(username: string): string {
  return `https://www.instagram.com/${encodeURIComponent(username)}/`
}

function buildHeaders(credentials: InstagramCredentials): Record<string, string> {
  const language = typeof navigator === "undefined" ? "en-US" : navigator.language
  return {
    "accept": "*/*",
    "accept-language": `${language};q=0.9`,
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-origin",
    "x-ig-www-claim": credentials.wwwClaim,
    "x-ig-app-id": credentials.appId,
    "x-csrftoken": credentials.csrfToken,
  }
}

/** An authenticated call to Instagram's web API, with the session's headers plus any `extraHeaders`. */
function apiRequest(
  url: string,
  credentials: InstagramCredentials,
  extraHeaders: Record<string, string> = {},
): Promise<Response> {
  const headers = Object.assign(buildHeaders(credentials), extraHeaders)
  return fetchWithRetry(url, { headers, credentials: "include", mode: "cors" }, API_RETRY)
}

function buildFollowEndpoint(
  kind: ListKind,
  profileId: string,
  params: { maxId?: string | null, rankToken?: string } = {},
): string {
  const query = new URLSearchParams({
    count: String(PAGE_SIZE),
    search_surface: "follow_list_page",
  })
  if (params.rankToken) query.set("rank_token", params.rankToken)
  if (params.maxId) query.set("max_id", params.maxId)
  return `https://www.instagram.com/api/v1/friendships/${profileId}/${kind}/?${query.toString()}`
}

// --- User id -----------------------------------------------------------------

export async function findUserId(username: string): Promise<string | null> {
  let html: string
  try {
    const page = await fetchWithRetry(profilePageUrl(username), {}, PROFILE_PAGE_RETRY)
    if (!page.ok) return null
    html = await page.text()
  } catch (problem) {
    logger.error("Could not read the profile page to resolve the user id", problem)
    return null
  }
  return captureFrom(html, PROFILE_ID_IN_HTML)
}

// --- Follower/following counts (size the fetch, drive the progress bar) -----

type CountResponse = z.infer<typeof graphqlCountResponseSchema>
type CountUser = NonNullable<CountResponse["data"]>["user"]

function noCounts(): UserCounts {
  return { followers: null, following: null }
}

function edgeCount(user: CountUser, kind: ListKind): number | null {
  const edge = kind === "followers" ? user?.edge_followed_by : user?.edge_follow
  return edge?.count ?? null
}

/** Asks one GraphQL query hash for a count; null when that hash gives nothing usable. */
async function countFromQueryHash(
  hash: string,
  encodedVariables: string,
  kind: ListKind,
  credentials: InstagramCredentials,
): Promise<number | null> {
  const url = `https://www.instagram.com/graphql/query/?query_hash=${hash}&variables=${encodedVariables}`
  try {
    const reply = await apiRequest(url, credentials)
    if (!reply.ok) {
      logger.warn(`GraphQL ${kind} count (hash ${hash}): HTTP ${reply.status}`)
      return null
    }
    const result = graphqlCountResponseSchema.safeParse(await reply.json())
    if (!result.success) {
      logger.warn(`GraphQL ${kind} count (hash ${hash}): malformed response rejected`, result.error.issues)
      return null
    }
    const count = edgeCount(result.data.data?.user, kind)
    if (count === null) logger.warn(`GraphQL ${kind} count (hash ${hash}): no count in the response`, result.data)
    return count
  } catch (problem) {
    logger.warn(`GraphQL ${kind} count (hash ${hash}): request failed`, problem)
    return null
  }
}

/** Older source: tries each known query hash in turn until one yields a count. */
async function countViaGraphQL(
  profileId: string,
  kind: ListKind,
  credentials: InstagramCredentials,
): Promise<number | null> {
  const encodedVariables = encodeURIComponent(JSON.stringify({
    id: profileId,
    include_reel: true,
    fetch_mutual: true,
    first: GRAPHQL_SAMPLE,
  }))
  for (const hash of GRAPHQL_HASHES[kind]) {
    const count = await countFromQueryHash(hash, encodedVariables, kind, credentials)
    if (count !== null) return count
  }
  return null
}

/** Oldest source: the `web_profile_info` endpoint, which carries both counts. */
async function fetchCountsFallback(
  username: string,
  credentials: InstagramCredentials,
): Promise<UserCounts> {
  const endpoint = "https://www.instagram.com/api/v1/users/web_profile_info/"
  const url = `${endpoint}?username=${encodeURIComponent(username)}`
  let body: unknown
  try {
    const reply = await apiRequest(url, credentials, { referer: `https://www.instagram.com/${username}/` })
    if (!reply.ok) {
      logger.warn(`web_profile_info: HTTP ${reply.status}`)
      return noCounts()
    }
    body = await reply.json()
  } catch (problem) {
    logger.warn("web_profile_info request failed", problem)
    return noCounts()
  }

  const result = webProfileInfoResponseSchema.safeParse(body)
  if (!result.success) {
    logger.warn("web_profile_info: malformed response rejected", result.error.issues)
    return noCounts()
  }
  const user = result.data.data?.user
  if (!user) logger.warn("web_profile_info: no user in the response", result.data)
  return { followers: edgeCount(user, "followers"), following: edgeCount(user, "following") }
}

const HEX_RADIX = 16
const DECIMAL_RADIX = 10
const HTML_ENTITIES: Record<string, string> = { amp: "&", quot: "\"", apos: "'", lt: "<", gt: ">", nbsp: "\u00a0" }

function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, code: string) => {
    if (code[0] === "#") {
      const isHex = /^#x/i.test(code)
      const n = parseInt(code.replace(/^#x?/i, ""), isHex ? HEX_RADIX : DECIMAL_RADIX)
      return Number.isFinite(n) ? String.fromCodePoint(n) : entity
    }
    return HTML_ENTITIES[code.toLowerCase()] ?? entity
  })
}

function findMetaContent(html: string, property: "og:description" | "og:title"): string | null {
  const propertyPattern = new RegExp(`\\bproperty\\s*=\\s*["']${property}["']`, "i")
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (!propertyPattern.test(tag)) continue
    const content = tag.match(/\bcontent\s*=\s*"([^"]*)"/i) ?? tag.match(/\bcontent\s*=\s*'([^']*)'/i)
    if (content) return decodeHtmlEntities(content[1])
  }
  return null
}

function findTitleTag(html: string): string | null {
  const match = html.match(/<title\b[^>]*>([^<]*)<\/title>/i)
  return match ? decodeHtmlEntities(match[1]) : null
}

/**
 * The display name from a profile page's og:title (or <title>), whose format
 * is "Name (@username) • Instagram photos and videos" — the name is whatever
 * precedes "(@username)". Null when there's no name (title starts with
 * "@username") or the title is for a different profile (a stale <head> after
 * SPA navigation).
 */
export function parseProfileName(html: string, username: string): string | null {
  const marker = `(@${username.toLowerCase()})`
  for (const title of [findMetaContent(html, "og:title"), findTitleTag(html)]) {
    if (!title) continue
    const at = title.toLowerCase().lastIndexOf(marker)
    if (at === -1) continue
    const name = title.slice(0, at).trim()
    return name || null
  }
  return null
}

/** "6 posts", "176 followers", "1.2K followers", "6 bài viết" — a header counter, not a name. */
const PROFILE_COUNTER_TEXT = /^[\d.,\s]+[KkMmN]?\s+(posts?|followers?|following|bài viết|người theo dõi|đang theo dõi)$/i

/**
 * Best display name for a profile: its page title first, then the text
 * scraped from the header DOM — unless that text is one of the header's own
 * counters (DOM-position scraping lands on "6 posts" in some layouts).
 */
export function pickProfileFullName(headHtml: string, username: string, scrapedText: string): string {
  const fromTitle = parseProfileName(headHtml, username)
  if (fromTitle) return fromTitle
  const scraped = scrapedText.trim()
  return PROFILE_COUNTER_TEXT.test(scraped) ? "" : scraped
}

/**
 * An exact count, or null. "176" and "1,234" / "5.678" (thousands groups of
 * exactly 3 digits) are exact; abbreviations like "12.5K", "3M" or "1,2 N"
 * are not — guessing would make the completeness check meaningless.
 */
function parseExactCount(token: string): number | null {
  if (!/^(?:\d{1,3}(?:[.,\u00a0\u202f]\d{3})+|\d+)$/.test(token)) return null
  return Number(token.replace(/\D/g, ""))
}

/**
 * Reads follower/following counts from a profile page's
 * `<meta property="og:description">` — e.g. "176 Followers, 114 Following,
 * 6 Posts - See Instagram photos and videos from X (@user)". The wording is
 * localized, but the order (followers, then following) is not. The
 * description must name `(@username)`, so a page for another profile is
 * never misread. Pure string parsing — no DOMParser, so it also runs in the
 * background service worker.
 */
export function parseProfileCounts(html: string, username: string): UserCounts {
  const unknown = { followers: null, following: null }
  const description = findMetaContent(html, "og:description")
  if (!description) return unknown
  if (!description.toLowerCase().includes(`(@${username.toLowerCase()})`)) return unknown

  const match = description.match(/^\s*(\S+)\s[^,]*,\s*(\S+)\s/)
  if (!match) return unknown
  return { followers: parseExactCount(match[1]), following: parseExactCount(match[2]) }
}

export type ProfileState = "exists" | "gone" | "unknown"

/**
 * Whether a profile still exists. Instagram answers HTTP 200 either way
 * (verified 2026-12-18): an existing profile's page carries an og:description
 * naming it, a missing one (deactivated, deleted or renamed) carries none.
 * A throttled answer carries none either, so a "gone" only means something
 * next to a control profile known to exist that came back "exists".
 */
export async function checkProfileExists(username: string): Promise<ProfileState> {
  try {
    const page = await fetchWithRetry(profilePageUrl(username), { credentials: "include" }, PROFILE_PAGE_RETRY)
    if (page.status === HTTP_NOT_FOUND) return "gone"
    if (!page.ok) return "unknown"
    const description = findMetaContent(await page.text(), "og:description")
    if (description === null) return "gone"
    return description.toLowerCase().includes(`(@${username.toLowerCase()})`) ? "exists" : "unknown"
  } catch {
    return "unknown"
  }
}

/** Newest source: the counts in the public profile page's og:description. */
async function fetchCountsFromProfilePage(username: string): Promise<UserCounts> {
  let html: string
  try {
    const page = await fetchWithRetry(profilePageUrl(username), { credentials: "include" }, PROFILE_PAGE_RETRY)
    if (!page.ok) {
      logger.warn(`Profile page for @${username}: HTTP ${page.status}`)
      return noCounts()
    }
    html = await page.text()
  } catch (problem) {
    logger.warn(`Profile page for @${username} could not be fetched`, problem)
    return noCounts()
  }

  const counts = parseProfileCounts(html, username)
  if (counts.followers === null || counts.following === null) {
    logger.warn(`Profile page for @${username}: og:description lacks an exact count`, counts)
  }
  return counts
}

/**
 * The profile page goes first: as of 2026-12 nothing else answers
 * (web_profile_info gives 404, the GraphQL hashes give HTML). The two older
 * sources are only asked for whichever count is still unknown.
 */
export async function fetchUserCounts(
  username: string,
  userId: string,
  credentials: InstagramCredentials,
): Promise<UserCounts> {
  const counts = await fetchCountsFromProfilePage(username)
  for (const kind of ["followers", "following"] as const) {
    if (counts[kind] === null) counts[kind] = await countViaGraphQL(userId, kind, credentials)
  }
  if (counts.followers !== null && counts.following !== null) return counts

  const legacy = await fetchCountsFallback(username, credentials)
  return {
    followers: counts.followers ?? legacy.followers,
    following: counts.following ?? legacy.following,
  }
}

// --- Follower/following lists ------------------------------------------------

/**
 * Why `fetchUsers` came back with nothing. Distinct from "legitimately zero
 * followers" — only set when a page request actually failed. Consumers (the
 * cron runner) use this to classify why an automated run didn't succeed.
 */
export type PageFailureReason =
  | { kind: "http_error", status: number }
  | { kind: "network_error", message: string }
  | { kind: "invalid_response", message: string }

/**
 * `incomplete`: the list came back short of the profile's own count by more
 * than the allowed shortfall. `cause` is the page failure that cut it short,
 * or null when Instagram simply never returned the rest.
 */
export type InstagramFetchFailureReason =
  | PageFailureReason
  | {
    kind: "incomplete"
    list: "followers" | "following"
    fetched: number
    expected: number
    cause: PageFailureReason | null
  }

export class InstagramFetchError extends Error {
  readonly reason: InstagramFetchFailureReason

  constructor(reason: InstagramFetchFailureReason) {
    super(InstagramFetchError.describe(reason))
    this.name = "InstagramFetchError"
    this.reason = reason
  }

  private static describe(reason: InstagramFetchFailureReason): string {
    switch (reason.kind) {
      case "http_error":
        return `Instagram API returned HTTP ${reason.status}`
      case "network_error":
        return `Network error: ${reason.message}`
      case "invalid_response":
        return `Unexpected response shape: ${reason.message}`
      case "incomplete":
        return `Only fetched ${reason.fetched} of ${reason.expected} ${reason.list}: Instagram returned an incomplete list`
          + (reason.cause ? ` (${InstagramFetchError.describe(reason.cause)})` : "")
    }
  }
}

/** Maps an error thrown by `fetchWithRetry` to a page failure ("HTTP 503: ..." becomes an http_error). */
function classifyThrownFetchFailure(error: unknown): PageFailureReason {
  const message = error instanceof Error ? error.message : String(error)
  const status = /^HTTP (\d+)/.exec(message)?.[1]
  return status === undefined
    ? { kind: "network_error", message }
    : { kind: "http_error", status: Number(status) }
}

function toUserNode(rawEntry: unknown): UserNode | null {
  const parsed = rawFollowUserSchema.safeParse(rawEntry)
  if (!parsed.success) return null

  const entry = parsed.data
  const rawId = entry.pk ?? entry.pk_id
  const id = rawId == null ? "" : String(rawId)
  if (!id) return null

  return {
    id,
    username: entry.username ?? "",
    fullName: entry.full_name ?? "",
    avatarURL: entry.profile_pic_url ?? "",
    isPrivate: entry.is_private ?? false,
    isVerified: entry.is_verified ?? false,
  }
}

type FollowPageResult =
  | { ok: true, body: unknown }
  | { ok: false, failure: PageFailureReason }

type JsonRead = { parsed: true, value: unknown } | { parsed: false, error: unknown }

async function readJson(response: Response): Promise<JsonRead> {
  try {
    return { parsed: true, value: await response.json() }
  } catch (problem) {
    return { parsed: false, error: problem }
  }
}

/**
 * Loads one follow-list page as JSON. A 200 whose body isn't JSON is
 * Instagram's soft throttle (an HTML "please wait" page instead of a 429), and
 * it's the only hint that a pause may let the request through, so that case
 * is retried after a growing wait. JSON of the wrong shape is a real data
 * problem; the caller rejects it without a retry.
 */
async function fetchFollowPage(
  url: string,
  credentials: InstagramCredentials,
  kind: ListKind,
): Promise<FollowPageResult> {
  let tries = 0
  for (;;) {
    let reply: Response
    try {
      reply = await apiRequest(url, credentials)
    } catch (thrown) {
      return { ok: false, failure: classifyThrownFetchFailure(thrown) }
    }
    if (!reply.ok) return { ok: false, failure: { kind: "http_error", status: reply.status } }

    const read = await readJson(reply)
    if (read.parsed) return { ok: true, body: read.value }

    tries += 1
    logger.warn(`${kind} page body is not JSON (try ${tries}/${NON_JSON_TRIES})`, read.error)
    if (tries >= NON_JSON_TRIES) {
      return { ok: false, failure: { kind: "invalid_response", message: "response body was not valid JSON" } }
    }
    await wait(exponential(NON_JSON_BASE_WAIT_MS, tries - 1))
  }
}

/** How many people may be missing from a list of `expected` and it still counts as complete: 2%, at least 1. */
export function allowedShortfall(expected: number): number {
  return Math.max(1, Math.floor(expected * ALLOWED_SHORTFALL_RATIO))
}

/** Someone on the list at the previous snapshot, with the profile details stored for them. */
export interface PreviousListEntry {
  id: string
  username: string
  fullName: string
  avatarURL: string
}

/** The list as of the previous snapshot. */
export interface PreviousList {
  members: readonly PreviousListEntry[]
  /** The profile's count when that list was saved; null for snapshots saved before counts were recorded. */
  profileCount: number | null
}

/** What an ambiguous run asks the person taking the snapshot. */
export interface WhoStayedQuestion {
  list: "followers" | "following"
  /** Everyone on the previous snapshot that today's list doesn't have. */
  candidates: readonly PreviousListEntry[]
  /** The count leaves room for at most this many of them to still be there. */
  maxStillThere: number
  /** And at least this many: fewer would leave more counted people unlisted than a list may have. */
  minStillThere: number
  /** Ids the automatic checks already found still there: they stay ticked, only the rest is open. */
  confirmed: readonly string[]
}

/** Ids of the candidates the person says are still there, or null to save nothing. */
export type AskWhoStayed = (question: WhoStayedQuestion) => Promise<string[] | null>

export interface FetchUsersOptions {
  /** Known follower/following count, if available — enables parallel streams and an early stop. */
  targetCount?: number | null
  /** The previous snapshot's list, to tell people who left from people Instagram hid today. */
  previous?: PreviousList | null
  /** The tracked profile's username: lets an ambiguous run look itself up in the missing people's own lists. */
  username?: string | null
  /**
   * Asked when the checks can't tell which missing people left. Only a manual
   * snapshot passes one: a scheduled run has nobody to ask, so it refuses.
   */
  askWhoStayed?: AskWhoStayed | null
  onProgress?: (loadedCount: number) => void
}

/**
 * Fetches a follower/following list by unioning passes (see `workerLoop`).
 *
 * With a count and a previous snapshot, the list is reconciled against both
 * so a saved snapshot never records someone as gone who wasn't:
 *
 * - The count includes accounts Instagram never lists (seen: a following
 *   list of 109 at a count of 114, every time). That gap is taken as stable,
 *   so the list should now hold `expected` = previous list + change in the count.
 * - Instagram also hides a different subset each day (seen: a list that
 *   reached 563/564 one day came back at ~513 the next, count unchanged; the
 *   follow-list search hides the same people). `hidden` = expected − listed.
 * - hidden ≤ 0: nobody is hidden, so previously-seen people missing left.
 * - missing ≤ hidden: the count leaves room for all of them; they're kept.
 * - missing > hidden: some of them left, and nothing says which: refused.
 *
 * If the previous snapshot has no recorded count (saved before counts were),
 * anyone missing while the list is short of the count means a refusal.
 */
export async function fetchUsers(
  userId: string,
  kind: "followers" | "following",
  credentials: InstagramCredentials,
  options: FetchUsersOptions = {},
): Promise<UserNode[]> {
  const { targetCount = null, previous = null, username = null, askWhoStayed = null, onProgress } = options
  const hasTarget = targetCount != null && targetCount > 0
  const previousMembers = previous?.members ?? []
  const hasPreviousList = hasTarget && previousMembers.length > 0
  // A snapshot saved before counts were recorded can't say how the count
  // moved since (assuming "unchanged" once kept 5 real unfollows when the
  // count had gone 289 -> 284), so nobody missing can be judged.
  const previousCountUnknown = hasPreviousList && previous!.profileCount == null
  const expectedSize = hasPreviousList && !previousCountUnknown
    ? previousMembers.length + targetCount! - previous!.profileCount!
    : null
  /** Passes stop once the list holds this many: everyone listable has been seen. */
  const passTarget = hasTarget ? (expectedSize ?? targetCount!) : null
  const maxCarry = hasTarget ? Math.floor(targetCount! * CARRY_LIMIT_RATIO) : 0
  const maxUnseen = hasTarget ? Math.floor(targetCount! * CONVERGED_SHORTFALL_RATIO) : 0

  const usersById = new Map<string, UserNode>()
  let streamsLaunched = 0
  let consecutiveEmptyStreams = 0
  let lastFailure: PageFailureReason | null = null

  const missingFromPrevious = (): PreviousListEntry[] => previousMembers.filter(p => !usersById.has(p.id))
  const targetReached = (): boolean => passTarget !== null && usersById.size >= passTarget

  /** Whether keeping every previously-seen person still missing would give an acceptable list now. */
  function settledByCarrying(): boolean {
    if (expectedSize === null || lastFailure !== null) return false
    const hidden = expectedSize - usersById.size
    const missing = missingFromPrevious()
    return missing.length <= hidden
      && missing.length <= maxCarry
      && missing.every(p => p.username)
      && hidden - missing.length <= maxUnseen
  }

  async function runStream(): Promise<number> {
    const rankToken = `${userId}_${crypto.randomUUID()}`
    let cursor: string | null = null
    let addedInStream = 0
    let pages = 0
    let stopReason = "target reached before first page"
    const streamNo = ++streamsLaunched

    for (;;) {
      if (targetReached()) break

      const url = buildFollowEndpoint(kind, userId, { maxId: cursor, rankToken })
      const page = await fetchFollowPage(url, credentials, kind)
      if (!page.ok) {
        lastFailure = page.failure
        stopReason = `page failed ${JSON.stringify(page.failure)}`
        break
      }
      pages++

      const parsed = followListResponseSchema.safeParse(page.body)
      if (!parsed.success) {
        logger.warn(`Rejected malformed ${kind} response page`, parsed.error.issues)
        lastFailure = { kind: "invalid_response", message: "response failed schema validation" }
        stopReason = "page failed schema validation"
        break
      }

      for (const rawEntry of parsed.data.users ?? []) {
        const node = toUserNode(rawEntry)
        if (!node) {
          logger.warn(`Rejected invalid ${kind} entry`, rawEntry)
          continue
        }
        if (!usersById.has(node.id)) {
          usersById.set(node.id, node)
          addedInStream++
        }
      }

      onProgress?.(usersById.size)

      if (targetReached()) {
        stopReason = "target reached"
        break
      }

      const rawNext = parsed.data.next_max_id
      const nextCursor = rawNext == null ? null : String(rawNext)
      if (!nextCursor) {
        stopReason = "no next_max_id (end of list)"
        break
      }
      if (nextCursor === cursor) {
        stopReason = "next_max_id repeated"
        break
      }
      cursor = nextCursor
    }

    logger.info(
      `${kind} stream #${streamNo}: ${pages} page(s), +${addedInStream} new, `
      + `total ${usersById.size}/${passTarget ?? "?"} — stopped: ${stopReason}`,
    )
    return addedInStream
  }

  /**
   * Instagram ends every pass "normally" (no next_max_id) after returning
   * only a subset of the list — a different subset per rank_token. So passes
   * keep running and are unioned until the target is reached or two passes in
   * a row add nobody new, with or without a target. A failing page stops new
   * passes: launching more into a throttle only makes it worse. With a
   * previous list, passes also stop after a few once carrying forward the
   * rest would settle the list: later passes cost a full list each and add
   * almost nobody.
   */
  async function workerLoop(): Promise<void> {
    while (
      streamsLaunched < PASS_LIMIT
      && consecutiveEmptyStreams < IDLE_PASS_LIMIT
      && lastFailure === null
      && !targetReached()
      && !(streamsLaunched >= PASSES_BEFORE_CARRYING && settledByCarrying())
    ) {
      const added = await runStream()
      consecutiveEmptyStreams = added === 0 ? consecutiveEmptyStreams + 1 : 0
    }
  }

  // Without a count there's no early stop to share, so one pass at a time.
  const workerCount = hasTarget ? PARALLEL_PASSES : 1
  await Promise.all(Array.from({ length: workerCount }, workerLoop))

  // Zero results with no recorded failure is a legitimate outcome (a brand
  // new account really can have 0 followers). Zero results WITH a recorded
  // failure means we never got real data — surface that distinctly instead
  // of silently reporting "0 followers".
  if (usersById.size === 0 && lastFailure) {
    throw new InstagramFetchError(lastFailure)
  }

  /**
   * Some missing people left and `hidden` of them are still counted, but the
   * list can't say which. Three checks can settle it, each only ever
   * confirming that someone is still counted, never that they left:
   * 1. search the tracked profile's own list for their username, as the web
   *    app's search box does: it finds people the plain list hides, private
   *    accounts included (verified 2026-12-18);
   * 2. search their own list for the tracked profile (public accounts only);
   * 3. load their profile page: a deactivated account is counted but never
   *    listed, and has no profile page.
   * When exactly `hidden` are confirmed, those are kept and everyone else
   * left (`settled`). Otherwise `confirmed` holds whoever was found, for the
   * question to start from; it's empty when more were found than the count
   * allows, since then a check can't be trusted.
   */
  async function settleAmbiguity(
    missing: PreviousListEntry[],
    hidden: number,
    summary: string,
  ): Promise<{ settled: boolean, confirmed: PreviousListEntry[] }> {
    if (missing.length > MAX_PROFILE_CHECKS || missing.some(p => !p.username)) return { settled: false, confirmed: [] }
    const confirmed: PreviousListEntry[] = []
    const steps: Array<(candidates: PreviousListEntry[]) => Promise<PreviousListEntry[] | null>> = [
      candidates => findInTrackedList(candidates, summary),
      candidates => findInTheirLists(candidates, summary),
      candidates => findGoneProfiles(candidates, summary),
    ]
    for (const step of steps) {
      const candidates = missing.filter(p => !confirmed.includes(p))
      confirmed.push(...((await step(candidates)) ?? []))
      if (confirmed.length > hidden) return { settled: false, confirmed: [] }
      if (confirmed.length === hidden) return { settled: true, confirmed }
    }
    return { settled: false, confirmed }
  }

  /**
   * The count says nobody is hidden, so the missing left. That leans on the
   * gap between count and list staying put, and it doesn't always: on
   * 2026-12-20 a following list's gap shifted while someone still followed
   * was hidden, and they'd have been recorded as unfollowed. So the missing
   * are looked up anyway, and anyone found is kept. Only direct evidence that
   * they're still there counts (the searches); a vanished profile doesn't,
   * since a deleted account leaves the count. Too many missing to look up is
   * a mass change, and the count is trusted.
   */
  async function findStillThere(missing: PreviousListEntry[], summary: string): Promise<PreviousListEntry[]> {
    if (missing.length > MAX_PROFILE_CHECKS) return []
    const lookable = missing.filter(p => p.username)
    const found = (await findInTrackedList(lookable, summary)) ?? []
    const rest = lookable.filter(p => !found.includes(p))
    found.push(...((await findInTheirLists(rest, summary)) ?? []))
    return found
  }

  /**
   * Last resort for a manual snapshot: the person taking it checks in the app
   * and says who is still there. Their answer is held to the same arithmetic:
   * at most `hidden` stay, and the rest of `hidden` (counted people never
   * listed, likely new) must fit the unseen allowance. Whoever the checks
   * already found (`confirmed`) is ticked from the start and must stay ticked.
   */
  async function askThePerson(
    missing: PreviousListEntry[],
    hidden: number,
    maxUnseen: number,
    confirmed: PreviousListEntry[],
    summary: string,
  ): Promise<PreviousListEntry[] | null> {
    if (!askWhoStayed || missing.length > MAX_ASKED) return null
    const minStillThere = Math.max(confirmed.length, hidden - maxUnseen)
    const confirmedIds = confirmed.map(p => p.id)
    logger.info(
      `${summary}: the checks couldn't settle it (${confirmed.length} found still there), asking who else is`,
    )
    const answer = await askWhoStayed({
      list: kind,
      candidates: missing,
      maxStillThere: hidden,
      minStillThere,
      confirmed: confirmedIds,
    })
    if (answer === null) {
      logger.info(`${summary}: not answered`)
      return null
    }
    const picked = missing.filter(p => answer.includes(p.id))
    const fits = picked.length === new Set(answer).size && picked.length <= hidden && picked.length >= minStillThere
      && confirmedIds.every(id => answer.includes(id))
    if (!fits || picked.some(p => !p.username)) {
      logger.warn(`${summary}: the answer (${answer.length} still there) doesn't fit the count`)
      return null
    }
    logger.info(`${summary}: confirmed by hand, ${picked.length} still there`)
    return picked
  }

  /** Runs `found` on a control before and after the candidates; null when the control isn't found both times. */
  async function confirmEach(
    candidates: PreviousListEntry[],
    control: UserNode | undefined,
    found: (person: Pick<UserNode, "id" | "username">) => Promise<boolean | null>,
    describe: { what: string, confirmed: string },
    summary: string,
  ): Promise<PreviousListEntry[] | null> {
    if (candidates.length === 0) return []
    if (!control) return null
    const controlFound = await found(control)
    if (controlFound !== true) {
      const why = controlFound === null ? "the request failed" : "it didn't find them"
      logger.warn(`${summary}: ${describe.what} failed for someone on today's list (${why}), so it can't be trusted`)
      return null
    }
    const confirmed: PreviousListEntry[] = []
    for (const person of candidates) {
      await wait(PROFILE_CHECK_PAUSE_MS)
      if ((await found(person)) === true) confirmed.push(person)
    }
    await wait(PROFILE_CHECK_PAUSE_MS)
    if ((await found(control)) !== true) {
      logger.warn(`${summary}: ${describe.what} stopped working during the checks`)
      return null
    }
    logger.info(`${summary}: ${describe.what}, ${confirmed.length} of ${candidates.length} ${describe.confirmed}`)
    return confirmed
  }

  /** Searches `listOwnerId`'s `list` for `query`; whether `wantedId` is among the results (null: the search failed). */
  async function searchList(listOwnerId: string, list: ListKind, query: string, wantedId: string): Promise<boolean | null> {
    const params = new URLSearchParams({ count: String(SEARCH_PAGE_SIZE), query, search_surface: "follow_list_page" })
    const url = `https://www.instagram.com/api/v1/friendships/${listOwnerId}/${list}/?${params.toString()}`
    const page = await fetchFollowPage(url, credentials, list)
    if (!page.ok) return null
    const parsed = followListResponseSchema.safeParse(page.body)
    if (!parsed.success) return null
    return (parsed.data.users ?? []).some(entry => toUserNode(entry)?.id === wantedId)
  }

  function findInTrackedList(candidates: PreviousListEntry[], summary: string): Promise<PreviousListEntry[] | null> {
    const control = Array.from(usersById.values()).find(u => u.username)
    return confirmEach(
      candidates,
      control,
      person => searchList(userId, kind, person.username, person.id),
      { what: `searched the ${kind} list by name`, confirmed: "found" },
      summary,
    )
  }

  function findInTheirLists(candidates: PreviousListEntry[], summary: string): Promise<PreviousListEntry[] | null> {
    if (!username) return Promise.resolve(null)
    const theirList: ListKind = kind === "followers" ? "following" : "followers"
    const control = Array.from(usersById.values()).find(u => !u.isPrivate)
    return confirmEach(
      candidates,
      control,
      person => searchList(person.id, theirList, username, userId),
      { what: "searched their own lists", confirmed: `still ${kind === "followers" ? "follow" : "followed"}` },
      summary,
    )
  }

  /**
   * Which of `candidates` no longer have a profile page, or null when a check
   * failed or a control profile (someone on today's list) didn't load before
   * and after: a throttled page lacks og:description too.
   */
  async function findGoneProfiles(candidates: PreviousListEntry[], summary: string): Promise<PreviousListEntry[] | null> {
    if (candidates.length === 0) return []
    const control = Array.from(usersById.values()).find(u => u.username)
    if (!control) return null
    const controlAnswers = async (): Promise<boolean> => (await checkProfileExists(control.username)) === "exists"

    if (!(await controlAnswers())) {
      logger.warn(`${summary}: a profile known to exist didn't load, so profile checks can't be trusted`)
      return null
    }
    const gone: PreviousListEntry[] = []
    for (const person of candidates) {
      await wait(PROFILE_CHECK_PAUSE_MS)
      const state = await checkProfileExists(person.username)
      if (state === "unknown") {
        logger.warn(`${summary}: the profile check for one of them failed`)
        return null
      }
      if (state === "gone") gone.push(person)
    }
    await wait(PROFILE_CHECK_PAUSE_MS)
    if (!(await controlAnswers())) {
      logger.warn(`${summary}: a profile known to exist stopped loading during the checks`)
      return null
    }
    logger.info(`${summary}: checked ${candidates.length} profile(s), ${gone.length} no longer exist`)
    return gone
  }

  const incomplete = (): InstagramFetchError => new InstagramFetchError({
    kind: "incomplete",
    list: kind,
    fetched: usersById.size,
    expected: targetCount!,
    cause: lastFailure,
  })

  if (expectedSize !== null) {
    const listed = usersById.size
    const hidden = expectedSize - listed
    const missing = missingFromPrevious()
    const summary = `${kind}: ${listed} listed, ${expectedSize} expected (count ${targetCount}), `
      + `${missing.length} previously-seen missing`
    if (hidden <= 0) {
      if (missing.length === 0) {
        logger.info(`${summary}: nobody hidden`)
        return Array.from(usersById.values())
      }
      const stillThere = await findStillThere(missing, summary)
      for (const p of stillThere) {
        usersById.set(p.id, { ...p, isPrivate: false, isVerified: false })
      }
      logger.info(
        stillThere.length > 0
          ? `${summary}: the count says nobody is hidden, yet ${stillThere.length} were found still there (kept); `
          + `the other ${missing.length - stillThere.length} left`
          : `${summary}: nobody hidden, so they left`,
      )
      return Array.from(usersById.values())
    }
    if (lastFailure !== null) {
      logger.warn(`${summary}, and a page failed: refusing`)
      throw incomplete()
    }
    if (missing.length > hidden) {
      const checks = await settleAmbiguity(missing, hidden, summary)
      const confirmed = checks.settled
        ? checks.confirmed
        : await askThePerson(missing, hidden, maxUnseen, checks.confirmed, summary)
      if (confirmed === null) {
        logger.warn(
          `${summary}, but the count only leaves room for ${hidden}: ${missing.length - hidden} of them left `
          + "and the list doesn't say which — refusing rather than guessing",
        )
        throw incomplete()
      }
      for (const p of confirmed) {
        usersById.set(p.id, { ...p, isPrivate: false, isVerified: false })
      }
      logger.info(
        `${summary}: kept the ${confirmed.length} confirmed still counted; the other ${missing.length - confirmed.length} left`,
      )
      return Array.from(usersById.values())
    }
    if (missing.length > maxCarry) {
      logger.warn(`${summary}: more than the ${maxCarry} that may be carried forward — refusing`)
      throw incomplete()
    }
    if (missing.some(p => !p.username)) {
      // A username is required to save someone; without one they'd be recorded as gone.
      logger.warn(`${summary}, some with no stored username: they can't be kept — refusing`)
      throw incomplete()
    }
    const unseen = hidden - missing.length
    if (unseen > maxUnseen) {
      logger.warn(`${summary}, and ${unseen} counted people never listed: more than ${maxUnseen} — refusing`)
      throw incomplete()
    }
    for (const p of missing) {
      usersById.set(p.id, { ...p, isPrivate: false, isVerified: false })
    }
    logger.info(
      `${summary}: kept them all (hidden today, not gone)`
      + (unseen > 0 ? `; ${unseen} counted people not listed yet (new ones show up on a later snapshot)` : ""),
    )
    return Array.from(usersById.values())
  }

  if (previousCountUnknown) {
    const missing = missingFromPrevious()
    if (missing.length > 0 && usersById.size < targetCount!) {
      logger.warn(
        `${kind}: ${usersById.size} listed of ${targetCount}, ${missing.length} previously-seen missing, and the previous `
        + "snapshot has no recorded count: can't tell who left from who's hidden — refusing",
      )
      throw incomplete()
    }
  }

  // First snapshot of a profile (or nothing to judge): no reconciling. A short list
  // saved as a snapshot shows the missing people as fake unfollows (and fake
  // re-follows next time), so it's refused, not saved — unless it converged:
  // then the rest is people Instagram doesn't list.
  if (hasTarget && usersById.size < targetCount! - allowedShortfall(targetCount!)) {
    const converged = lastFailure === null && consecutiveEmptyStreams >= IDLE_PASS_LIMIT
    const withinConvergedLimit = usersById.size >= targetCount! * (1 - CONVERGED_SHORTFALL_RATIO)
    if (converged && withinConvergedLimit) {
      logger.warn(
        `${kind} list converged at ${usersById.size}/${targetCount}: accepting it — Instagram doesn't list `
        + `${targetCount! - usersById.size} of the counted accounts (likely deactivated or hidden)`,
      )
      return Array.from(usersById.values())
    }
    throw incomplete()
  }
  if (!hasTarget) {
    logger.warn(`No ${kind} count known for user ${userId}: completeness of ${usersById.size} ${kind} can't be checked`)
  }

  logger.info(
    `Fetched ${usersById.size}/${hasTarget ? targetCount : "?"} ${kind} for user ${userId} `
    + `(${streamsLaunched} stream(s), consecutive empty: ${consecutiveEmptyStreams}, last failure: ${JSON.stringify(lastFailure)})`,
  )
  return Array.from(usersById.values())
}
