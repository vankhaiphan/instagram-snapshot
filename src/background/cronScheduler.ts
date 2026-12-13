import { ActionType } from "../constants/actions"
import { Hour } from "../constants/time"
import { database } from "../utils/database"
import { createLogger } from "../utils/logger"
import { browser } from "../utils/polyfill"
import type { SnapshotCron } from "../types/database"
import { setDueBadgeCount, showNotification } from "./notifications"

const logger = createLogger("CronScheduler")

/** How often the alarm wakes the worker to look for schedules that have come due. */
const CHECK_EVERY_MINUTES = 30

/** The tick currently running, so a newer tick can cancel it. */
let runningTick: AbortController | null = null

export function initializeAlarm(): void {
  browser.alarms.create(ActionType.CHECK_DUE_CRONS, { periodInMinutes: CHECK_EVERY_MINUTES })
  logger.info(`Due-schedule check runs every ${CHECK_EVERY_MINUTES} min`)
}

/** A schedule is due once a full `interval` (hours) has passed since its last run. */
export function isCronDue(cron: Pick<SnapshotCron, "interval" | "lastRun">, now: number): boolean {
  return cron.lastRun + cron.interval * Hour <= now
}

/**
 * Alarm handler. Marks schedules that have just come due, sends one combined
 * notification for them (a schedule already marked due is not announced
 * again), and sets the toolbar badge to how many are due in total.
 *
 * It never fetches from Instagram: an alarm has no session credentials, and
 * credentials only ever exist in memory, handed over by a live content
 * script. The actual runs happen in `cronRunner.runDueCrons` when an
 * Instagram tab sends CONTENT_READY.
 */
export async function handleAlarmTick(alarmName: string): Promise<void> {
  if (alarmName !== ActionType.CHECK_DUE_CRONS) return

  if (runningTick) {
    logger.info("A new tick arrived while the previous one was still running; cancelling the old one")
    runningTick.abort()
  }
  const tick = new AbortController()
  runningTick = tick

  try {
    await checkDueCrons(tick.signal)
  } catch (failure) {
    logger.error("Checking for due schedules failed", failure)
  } finally {
    if (runningTick === tick) runningTick = null
  }
}

/** One pass over all schedules; gives up quietly as soon as `cancelled` fires. */
async function checkDueCrons(cancelled: AbortSignal): Promise<void> {
  const checkedAt = Date.now()
  const schedules = await database.getAllCrons()

  const comingDue: SnapshotCron[] = []
  for (const schedule of schedules) {
    if (cancelled.aborted) return
    const alreadyMarked = schedule.dueSince != null
    if (alreadyMarked || !isCronDue(schedule, checkedAt)) continue
    await database.updateCronRunState(schedule.uid, { dueSince: checkedAt })
    comingDue.push(schedule)
  }
  if (cancelled.aborted) return

  if (comingDue.length > 0) {
    await notifyNewlyDue(comingDue)
    if (cancelled.aborted) return
  }

  const dueTotal = schedules.filter(schedule => isCronDue(schedule, checkedAt)).length
  await setDueBadgeCount(dueTotal)
}

/** "@username" when it's known, the numeric id otherwise. */
async function labelFor(uid: string): Promise<string> {
  const username = (await database.userMetadata.get(uid))?.username
  return username ? `@${username}` : uid
}

async function notifyNewlyDue(schedules: SnapshotCron[]): Promise<void> {
  let text: string
  if (schedules.length === 1) {
    text = `${await labelFor(schedules[0].uid)} is due for a snapshot. Open Instagram to catch up.`
  } else {
    text = `${schedules.length} tracked profiles are due for a snapshot. Open Instagram to catch up.`
  }
  await showNotification(text)

  // Persisted, so a restarted service worker doesn't announce them again.
  for (const { uid } of schedules) {
    await database.updateCronRunState(uid, { notified: true })
  }
}
