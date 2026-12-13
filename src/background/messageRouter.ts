import type Browser from "webextension-polyfill"
import { ActionType, type ExtensionMessage, type ExtensionResponse } from "../constants/actions"
import { database } from "../utils/database"
import { createLogger } from "../utils/logger"
import { unlockUser } from "../utils/locks"
import type { ProfileCounts, UserMetadataInput } from "../types/database"
import type { InstagramCredentials } from "../types/instapi"
import { runDueCrons } from "./cronRunner"

const logger = createLogger("MessageRouter")

/** What the content script sends with SAVE_SNAPSHOT. */
interface SaveSnapshotPayload {
  uid: string
  timestamp: number
  followers: UserMetadataInput[]
  following: UserMetadataInput[]
  profileCounts?: ProfileCounts
}

type Handler = (payload: unknown) => Promise<ExtensionResponse>

/**
 * Runs `work` and turns its outcome into a response: success (carrying what
 * `work` returned, if anything), or failure with the error's text after
 * logging `failureNote`.
 */
async function respond(failureNote: string, work: () => Promise<unknown>): Promise<ExtensionResponse> {
  let result: unknown
  try {
    result = await work()
  } catch (failure) {
    logger.error(failureNote, failure)
    return { success: false, error: failure instanceof Error ? failure.message : String(failure) }
  }
  return result === undefined ? { success: true } : { success: true, payload: result }
}

const handlers = new Map<string, Handler>(Object.entries({
  // A logged-in tab just announced itself: the only moment credentials exist,
  // so catch up on due schedules. Answer at once; the run carries on alone.
  [ActionType.CONTENT_READY]: async (payload) => {
    runDueCrons(payload as InstagramCredentials).catch((failure) => {
      logger.error("Catching up on due schedules failed", failure)
    })
    return { success: true }
  },

  [ActionType.SAVE_SNAPSHOT]: (payload) => {
    const { uid, timestamp, followers, following, profileCounts } = payload as SaveSnapshotPayload
    return respond("Saving the snapshot failed", async () => {
      await database.saveSnapshot(uid, timestamp, followers, following, profileCounts)
    })
  },

  [ActionType.GET_PREVIOUS_LISTS]: (payload) => {
    const uid = payload as string
    return respond("Loading the previous lists failed", async () => {
      const [followers, following] = await Promise.all([true, false].map(isFollowers =>
        database.getPreviousList(uid, isFollowers),
      ))
      return { followers, following }
    })
  },

  [ActionType.BULK_UPSERT_USER_METADATA]: payload =>
    respond("Bulk upsert of user metadata failed", async () => {
      await database.bulkUpsertUserMetadata(payload as UserMetadataInput[])
    }),

  [ActionType.SAVE_USER_METADATA]: payload =>
    respond("Saving user metadata failed", async () => {
      await database.bulkUpsertUserMetadata([payload as UserMetadataInput])
    }),

  [ActionType.SNAPSHOT_COMPLETE]: payload =>
    respond("Releasing the snapshot lock failed", async () => {
      await unlockUser(payload as string)
    }),
} satisfies Partial<Record<ActionType, Handler>>))

/**
 * The background worker's `runtime.onMessage` listener. It resolves to the
 * reply, which webextension-polyfill sends back for an async listener, so no
 * `sendResponse` bookkeeping is needed.
 */
export async function routeMessage(
  message: unknown,
  _sender: Browser.Runtime.MessageSender,
): Promise<ExtensionResponse> {
  const { type, payload } = message as ExtensionMessage
  const handle = handlers.get(type)
  return handle ? handle(payload) : { success: false, error: "Unknown action type" }
}
