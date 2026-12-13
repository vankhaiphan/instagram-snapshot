import { ActionType } from "../constants/actions"
import { MAX_CRON_INTERVAL_HOURS, MIN_CRON_INTERVAL_HOURS } from "../constants/time"
import { SETTING_AUTO_BACKUP_ENABLED as SETTING_ENABLED, SETTING_AUTO_BACKUP_INTERVAL_HOURS as SETTING_INTERVAL_HOURS } from "../constants/settings"
import { buildBackup, serializeBackup } from "./backup"
import { database } from "./database"
import { createLogger } from "./logger"
import { browser } from "./polyfill"

/**
 * Off by default; settings/alarm-sync logic is context-agnostic (both the
 * Dashboard's BackupPanel and the background service worker call these same
 * functions — `browser.alarms`/`browser.downloads` work from either). Only
 * the alarm *listener* has to live in the background (only it is reliably
 * woken for alarm events).
 */

const logger = createLogger("AutoBackup")

export const DEFAULT_AUTO_BACKUP_INTERVAL_HOURS = 24
const MINUTES_PER_HOUR = 60

// Reuses the cron interval's bounds (1-168h) — coincidentally the same
// range makes sense here too, not because the two settings are coupled.
export const MIN_AUTO_BACKUP_INTERVAL_HOURS = MIN_CRON_INTERVAL_HOURS
export const MAX_AUTO_BACKUP_INTERVAL_HOURS = MAX_CRON_INTERVAL_HOURS

export interface AutoBackupConfig {
  enabled: boolean
  intervalHours: number
}

export async function getAutoBackupConfig(): Promise<AutoBackupConfig> {
  const [enabled, intervalHours] = await Promise.all([
    database.getSetting(SETTING_ENABLED, false),
    database.getSetting(SETTING_INTERVAL_HOURS, DEFAULT_AUTO_BACKUP_INTERVAL_HOURS),
  ])
  return { enabled, intervalHours }
}

/** Persists the config and immediately (re)syncs the alarm to match. */
export async function setAutoBackupConfig(config: AutoBackupConfig): Promise<void> {
  await database.setSetting(SETTING_ENABLED, config.enabled)
  await database.setSetting(SETTING_INTERVAL_HOURS, config.intervalHours)
  await syncAutoBackupAlarm()
}

export async function syncAutoBackupAlarm(): Promise<void> {
  const config = await getAutoBackupConfig()

  if (!config.enabled) {
    await browser.alarms.clear(ActionType.RUN_AUTO_BACKUP)
    return
  }

  await browser.alarms.create(ActionType.RUN_AUTO_BACKUP, {
    periodInMinutes: config.intervalHours * MINUTES_PER_HOUR,
  })
}

function toDataUrl(json: string): string {
  return `data:application/json;charset=utf-8,${encodeURIComponent(json)}`
}

function backupFilename(prefix: string, exportedAt: number): string {
  const stamp = new Date(exportedAt).toISOString().replace(/[:.]/g, "-")
  return `${prefix}-${stamp}.json`
}

/** Builds and downloads a backup right now, regardless of the enabled setting — used by the alarm handler and can be reused for a manual "back up now". */
export async function runAutoBackupNow(): Promise<void> {
  const backup = await buildBackup()
  const json = serializeBackup(backup)
  await browser.downloads.download({
    url: toDataUrl(json),
    filename: backupFilename("instagram-snapshot-auto-backup", backup.exportedAt),
    saveAs: false,
  })
  logger.info("Automatic backup exported")
}

/** Wired into the background's `browser.alarms.onAlarm` listener. */
export async function handleAutoBackupAlarm(alarmName: string): Promise<void> {
  if (alarmName !== ActionType.RUN_AUTO_BACKUP) return

  const config = await getAutoBackupConfig()
  if (!config.enabled) return

  try {
    await runAutoBackupNow()
  } catch (error) {
    logger.error("Automatic backup failed", error)
  }
}
