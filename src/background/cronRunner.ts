import { HTTP_TOO_MANY_REQUESTS } from "../constants/http"
import { Second } from "../constants/time"
import { database } from "../utils/database"
import { fetchUserCounts, fetchUsers, InstagramFetchError } from "../utils/instagram"
import { createLogger } from "../utils/logger"
import { getJitter } from "../utils/alarms"
import type { CronError } from "../types/database"
import type { InstagramCredentials, UserCounts } from "../types/instapi"

const logger = createLogger("CronRunner")

/** Pause between two schedules is at least this long... */
const GAP_BASE_MS = 5 * Second // eslint-disable-line no-magic-numbers
/** ...plus a random extra of up to this much, so runs land 5–15 s apart. */
const GAP_SPREAD_MS = 10 * Second // eslint-disable-line no-magic-numbers

export interface CronRunSummary {
  processed: number
  succeeded: number
  failed: number
}

const NO_SESSION_ERROR: CronError = {
  category: "not_logged_in",
  message: "No valid Instagram session was available.",
}

function pause(ms: number): Promise<void> {
  return new Promise(done => setTimeout(done, ms))
}

function messageOf(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure)
}

/**
 * Turns whatever a run threw into a stored error category. An incomplete
 * list is filed under whatever cut it short (a 429 counts as rate limiting),
 * or as an invalid response when nothing failed and Instagram just stopped
 * short; its message keeps the fetched/expected numbers.
 */
export function classifyCronError(error: unknown): CronError {
  if (!(error instanceof InstagramFetchError)) {
    return { category: "unknown", message: messageOf(error) }
  }

  const { reason, message } = error
  let category: CronError["category"]
  if (reason.kind === "incomplete") {
    category = reason.cause
      ? classifyCronError(new InstagramFetchError(reason.cause)).category
      : "invalid_response"
  } else if (reason.kind === "http_error") {
    category = reason.status === HTTP_TOO_MANY_REQUESTS ? "rate_limited" : "unknown"
  } else if (reason.kind === "network_error") {
    category = "network"
  } else if (reason.kind === "invalid_response") {
    category = "invalid_response"
  } else {
    category = "unknown"
  }
  return { category, message }
}

/** Snapshot one tracked profile end to end, then mark its schedule as freshly run. */
async function runOne(uid: string, credentials: InstagramCredentials): Promise<void> {
  const username = (await database.userMetadata.get(uid))?.username
  const counts: UserCounts = username
    ? await fetchUserCounts(username, uid, credentials)
    : { followers: null, following: null }

  const fetchSide = async (kind: "followers" | "following") =>
    fetchUsers(uid, kind, credentials, {
      targetCount: counts[kind],
      previous: await database.getPreviousList(uid, kind === "followers"),
      username,
    })
  const followers = await fetchSide("followers")
  const following = await fetchSide("following")

  const finishedAt = Date.now()
  await database.saveSnapshot(uid, finishedAt, followers, following, counts)
  await database.updateCronRunState(uid, {
    lastRun: finishedAt,
    dueSince: null,
    notified: false,
    lastError: null,
  })
}

/**
 * The catch-up under way, if any. Every Instagram tab that loads announces
 * itself, so two tabs (or a reload mid-run) would otherwise start a second
 * catch-up that snapshots the same profiles at the same time: twice the
 * requests, enough to get throttled (seen 2026-12-18), and duplicate
 * snapshots. A second call while one runs gets that one's result.
 */
let catchUpInProgress: Promise<CronRunSummary> | null = null

/**
 * Works through every due schedule one after another, never in a burst,
 * with a random 5–15 s gap in between. Only called on CONTENT_READY from a
 * live Instagram tab, since that's the only place credentials come from;
 * an alarm on its own never gets here.
 */
export function runDueCrons(
  credentials: InstagramCredentials,
  options: { signal?: AbortSignal } = {},
): Promise<CronRunSummary> {
  if (catchUpInProgress) {
    logger.info("Due schedules are already being caught up on; not starting a second run")
    return catchUpInProgress
  }
  const run = catchUp(credentials, options).finally(() => {
    catchUpInProgress = null
  })
  catchUpInProgress = run
  return run
}

async function catchUp(
  credentials: InstagramCredentials,
  options: { signal?: AbortSignal },
): Promise<CronRunSummary> {
  const due = (await database.getAllCrons()).filter(schedule => schedule.dueSince != null)
  const summary: CronRunSummary = { processed: due.length, succeeded: 0, failed: 0 }
  if (due.length === 0) return summary

  if (!credentials.appId || !credentials.csrfToken) {
    logger.warn("Due schedules skipped: no usable Instagram session was handed over")
    for (const { uid } of due) {
      await database.updateCronRunState(uid, { lastError: { ...NO_SESSION_ERROR } })
    }
    summary.failed = due.length
    return summary
  }

  const stopped = (): boolean => options.signal?.aborted === true
  for (const [index, { uid }] of due.entries()) {
    if (stopped()) break
    if (index > 0) await pause(getJitter(GAP_BASE_MS, GAP_SPREAD_MS))
    if (stopped()) break

    try {
      await runOne(uid, credentials)
      summary.succeeded += 1
    } catch (failure) {
      logger.error(`Scheduled snapshot for user ${uid} failed`, failure)
      await database.updateCronRunState(uid, { lastError: classifyCronError(failure) })
      summary.failed += 1
    }
  }

  return summary
}
