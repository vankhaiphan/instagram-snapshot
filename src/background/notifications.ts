import { browser } from "../utils/polyfill"
import { createLogger } from "../utils/logger"

const logger = createLogger("Notifications")
const EXTENSION_NAME = "InstagramSnapshot"

/** One system notification with the given message. Callers decide when that's warranted (e.g. only once per newly-due cron). */
export async function showNotification(message: string): Promise<void> {
  try {
    await browser.notifications.create(`isnap-${Date.now()}`, {
      type: "basic",
      iconUrl: browser.runtime.getURL("images/icon.png"),
      title: EXTENSION_NAME,
      message,
    })
  } catch (error) {
    logger.warn("Failed to show notification", error)
  }
}

/** Reflects the count of currently-due (unprocessed) crons on the toolbar icon. */
export async function setDueBadgeCount(count: number): Promise<void> {
  try {
    await browser.action.setBadgeText({ text: count > 0 ? String(count) : "" })
    if (count > 0) {
      await browser.action.setBadgeBackgroundColor({ color: "#c6213f" })
    }
  } catch (error) {
    logger.warn("Failed to update badge", error)
  }
}
