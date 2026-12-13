import type { ExtensionMessage, ExtensionResponse } from "../constants/actions"
import { createLogger } from "./logger"
import { browser } from "./polyfill"

const logger = createLogger("BrowserUtils")

const DEFAULT_ATTEMPTS = 5
const DEFAULT_PAUSE_MS = 500
const DEFAULT_REPLY_WAIT_MS = 5000

interface RetryOptions {
  /** How many times to try in total. */
  maxRetries?: number
  /** Pause between two tries. */
  retryDelayMs?: number
  /** How long a single try may wait for the tab to answer. */
  timeoutMs?: number
}

const pause = (ms: number): Promise<void> => new Promise(done => setTimeout(done, ms))

/** Rejects with "Request timed out" if `pending` hasn't settled within `ms`. */
function failAfter<T>(pending: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Request timed out")), ms)
  })
  return Promise.race([pending, deadline]).finally(() => clearTimeout(timer))
}

/** Id of the focused window's active tab, or null when there is none. */
export async function getActiveTabId(): Promise<number | null> {
  const [activeTab] = await browser.tabs.query({ currentWindow: true, active: true })
  return activeTab?.id ?? null
}

/** Sends `message` to the active tab and resolves with its reply; null when no tab is active. */
export async function sendMessageToActiveTab<T = unknown>(
  message: ExtensionMessage,
): Promise<ExtensionResponse<T> | null> {
  const tabId = await getActiveTabId()
  return tabId == null ? null : browser.tabs.sendMessage(tabId, message)
}

/** One delivery attempt: any missing tab, timeout or empty reply is an error. */
async function deliverOnce<T>(message: ExtensionMessage, timeoutMs: number): Promise<ExtensionResponse<T>> {
  const tabId = await getActiveTabId()
  if (tabId == null) throw new Error("No active tab found")

  const sent = browser.tabs.sendMessage(tabId, message) as Promise<ExtensionResponse<T>>
  const reply = await failAfter(sent, timeoutMs)
  if (!reply) throw new Error("No response received")
  return reply
}

/**
 * Like `sendMessageToActiveTab`, but keeps trying for a while. Right after the
 * popup opens, the tab's content script may still be registering its listener,
 * so the first sends can fail for no lasting reason.
 */
export async function sendMessageToActiveTabWithRetry<T = unknown>(
  message: ExtensionMessage,
  options: RetryOptions = {},
): Promise<ExtensionResponse<T>> {
  const {
    maxRetries = DEFAULT_ATTEMPTS,
    retryDelayMs = DEFAULT_PAUSE_MS,
    timeoutMs = DEFAULT_REPLY_WAIT_MS,
  } = options

  for (let tried = 1; tried <= maxRetries; tried++) {
    try {
      return await deliverOnce<T>(message, timeoutMs)
    } catch (error) {
      if (tried >= maxRetries) {
        logger.error(`Active tab still unreachable after ${maxRetries} attempts`, error)
        throw error
      }
    }
    await pause(retryDelayMs)
  }

  throw new Error("Max retries exceeded")
}
