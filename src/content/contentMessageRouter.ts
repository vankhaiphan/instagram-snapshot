import { ActionType, type ExtensionMessage, type ExtensionResponse } from "../constants/actions"
import { i18n } from "../i18n"
import type { useUIStore } from "../stores/ui.store"
import {
  collectCredentials,
  fetchUserCounts,
  fetchUsers,
  findUserId,
  InstagramFetchError,
  type PreviousList,
} from "../utils/instagram"
import { createLogger } from "../utils/logger"
import { browser } from "../utils/polyfill"

const log = createLogger("Content")

type UIStore = ReturnType<typeof useUIStore>
type ListKind = "followers" | "following"

/** The last username resolved on this page and its id. One page load, one entry. */
let lastLookup: { username: string, uid: string } | null = null

/** The numeric user id behind `username`; a successful answer is remembered until the page reloads. */
export async function resolveUserId(username: string): Promise<string | null> {
  if (lastLookup && lastLookup.username === username) return lastLookup.uid
  const uid = await findUserId(username)
  if (uid) lastLookup = { username, uid }
  return uid
}

/** For tests: forget the remembered lookup (normally it lives as long as the page). */
export function resetUserIdCache(): void {
  lastLookup = null
}

function send(message: ExtensionMessage): Promise<unknown> {
  return browser.runtime.sendMessage(message)
}

type PreviousLists = Record<ListKind, PreviousList>

/**
 * Both lists as saved at the last snapshot. They come from the background,
 * because IndexedDB belongs to the extension and not to this page. Null when
 * they can't be had: the snapshot still runs, it just has nothing to carry
 * forward people today's passes didn't return.
 */
async function loadPreviousLists(uid: string): Promise<PreviousLists | null> {
  let reply: ExtensionResponse<PreviousLists> | undefined
  try {
    reply = await send({ type: ActionType.GET_PREVIOUS_LISTS, payload: uid }) as typeof reply
  } catch (failure) {
    log.warn("Previous lists unavailable; people missing today won't be carried forward", failure)
    return null
  }
  return reply?.success && reply.payload ? reply.payload : null
}

export interface TakeSnapshotPayload {
  uid: string
  username: string
}

/**
 * A manual snapshot from start to finish. Credentials are read from the page
 * here and now, never received or kept. The popup took the lock before
 * sending TAKE_SNAPSHOT; SNAPSHOT_COMPLETE gives it back whatever happens.
 */
export async function takeSnapshot(payload: TakeSnapshotPayload, uiStore?: UIStore): Promise<void> {
  const { uid, username } = payload
  uiStore?.setLoading(true)
  try {
    const credentials = collectCredentials()
    if (credentials === null) {
      uiStore?.showNotification(i18n.global.t("content.snapshot.error_no_session"), "error")
      return
    }

    const counts = await fetchUserCounts(username, uid, credentials)
    log.info(`Profile counts for @${username}: ${counts.followers} followers / ${counts.following} following`)
    const previous = await loadPreviousLists(uid)

    const readList = (kind: ListKind) => {
      uiStore?.setLoadingProgress(0, kind)
      return fetchUsers(uid, kind, credentials, {
        targetCount: counts[kind],
        previous: previous?.[kind] ?? null,
        username,
        askWhoStayed: uiStore ? question => uiStore.askWhoStayed(question, username) : null,
        onProgress: loaded => uiStore?.setLoadingProgress(loaded, kind),
      })
    }
    const followers = await readList("followers")
    const following = await readList("following")

    const profileCounts = { followers: counts.followers, following: counts.following }
    const snapshot = { uid, timestamp: Date.now(), followers, following, profileCounts }
    await send({ type: ActionType.SAVE_SNAPSHOT, payload: snapshot })

    const saved = i18n.global.t("content.snapshot.success", {
      username: `@${username}`,
      followers: followers.length,
      following: following.length,
    })
    const extras = [
      unlistedNote("followers", followers.length, counts.followers),
      unlistedNote("following", following.length, counts.following),
    ]
    const summary = [saved, ...extras.filter((note): note is string => note !== null)].join(" ")
    uiStore?.showNotification(summary, "success")
  } catch (failure) {
    log.error("Snapshot failed", failure)
    uiStore?.showNotification(describeFailure(failure), "error")
  } finally {
    uiStore?.setLoading(false)
    await send({ type: ActionType.SNAPSHOT_COMPLETE, payload: uid })
  }
}

/**
 * For a list that was saved short of the profile count: a note saying how
 * many counted people Instagram doesn't list. Null when nothing is short.
 */
function unlistedNote(list: ListKind, fetched: number, expected: number | null): string | null {
  if (expected === null) return null
  const missing = expected - fetched
  if (missing <= 0) return null
  return i18n.global.t("content.snapshot.unlisted", { missing, list: i18n.global.t(`content.snapshot.list.${list}`) })
}

/** Overlay text for a failed snapshot; a refused (incomplete) list says how far it got. */
function describeFailure(failure: unknown): string {
  if (!(failure instanceof InstagramFetchError) || failure.reason.kind !== "incomplete") {
    return i18n.global.t("content.snapshot.error_failed")
  }
  const { list, fetched, expected } = failure.reason
  return i18n.global.t("content.snapshot.error_incomplete", {
    list: i18n.global.t(`content.snapshot.list.${list}`),
    fetched,
    expected,
  })
}

/**
 * Makes the content script's `runtime.onMessage` listener. It's built by a
 * factory so it can hold on to the single `uiStore` created when the page loads.
 */
export function createRouteContentMessage(uiStore?: UIStore) {
  return async function routeContentMessage(message: unknown): Promise<ExtensionResponse> {
    const { type, payload } = message as ExtensionMessage

    if (type === ActionType.GET_USER_INFO) {
      const uid = await resolveUserId(payload as string)
      return uid ? { success: true, payload: uid } : { success: false, error: "Could not resolve user id" }
    }

    if (type === ActionType.TAKE_SNAPSHOT) {
      // Reply right away; the snapshot can take minutes and reports through the overlay.
      takeSnapshot(payload as TakeSnapshotPayload, uiStore).catch((failure) => {
        log.error("Snapshot ended with an unhandled error", failure)
      })
      return { success: true }
    }

    return { success: false, error: "Unknown action type" }
  }
}
