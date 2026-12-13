import { CURRENT_BACKUP_VERSION, backupFileSchema, settingRowSchema } from "./schemas"
import { database } from "./database"
import { createLogger } from "./logger"
import type { BackupFile, SettingRow } from "../types/backup"

const logger = createLogger("Backup")
const JSON_INDENT_SPACES = 2

/** Snapshots every backup-relevant table into one versioned, JSON-serializable object. */
export async function buildBackup(): Promise<BackupFile> {
  const { userMetadata, snapshots, crons, settings } = await database.exportAllData()
  return {
    version: CURRENT_BACKUP_VERSION,
    exportedAt: Date.now(),
    userMetadata,
    snapshots,
    crons,
    settings: exportableSettings(settings),
  }
}

/**
 * Keeps only settings rows that would pass import validation. A stray or
 * out-of-range stored setting is dropped (and logged) rather than failing the
 * whole export — a backup must still be producible when something is off.
 */
function exportableSettings(rows: { key: string, value: unknown }[]): SettingRow[] {
  const valid: SettingRow[] = []
  for (const row of rows) {
    const parsed = settingRowSchema.safeParse(row)
    if (parsed.success) valid.push(parsed.data)
    else logger.warn(`Skipping invalid setting "${row.key}" in backup export`, parsed.error.issues)
  }
  return valid
}

export function serializeBackup(backup: BackupFile): string {
  return JSON.stringify(backup, null, JSON_INDENT_SPACES)
}

/**
 * Parses and validates a backup file's raw text. Throws a descriptive error
 * (never returns a partially-valid object) — invalid JSON, an unknown/missing
 * version, or a single malformed row anywhere all fail the whole file.
 */
export function parseBackupFile(raw: string): BackupFile {
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    throw new Error("This file isn't valid JSON.")
  }

  const parsed = backupFileSchema.safeParse(json)
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]
    const detail = firstIssue ? `${firstIssue.path.join(".")}: ${firstIssue.message}` : "unknown validation error"
    logger.warn("Rejected invalid backup file", parsed.error.issues)
    throw new Error(`This doesn't look like a valid InstagramSnapshot backup (${detail}).`)
  }

  return parsed.data
}

/**
 * Full replace — wipes and re-populates userMetadata/snapshots/crons (and
 * settings, for a v2+ file) atomically. A legacy v1 file carries no settings,
 * so the current ones are kept.
 */
export async function restoreBackup(backup: BackupFile): Promise<void> {
  const settings = backup.version === 1 ? undefined : backup.settings
  await database.replaceAllData({
    userMetadata: backup.userMetadata,
    snapshots: backup.snapshots,
    crons: backup.crons,
    settings,
  })
  logger.info(
    `Restored v${backup.version} backup from ${new Date(backup.exportedAt).toISOString()} `
    + `(${backup.userMetadata.length} users, ${backup.snapshots.length} snapshots, ${backup.crons.length} crons, `
    + `${settings ? `${settings.length} settings` : "settings kept"})`,
  )
}

/**
 * Validates the incoming file BEFORE touching anything, then builds a
 * safety-net export of the CURRENT data and hands it to `onSafetyNetReady`
 * (so the caller can download/persist it) before finally replacing
 * everything. If the incoming file is invalid, nothing is touched at all —
 * no safety net is even built.
 */
export async function importBackupWithSafetyNet(
  raw: string,
  onSafetyNetReady: (safetyNet: BackupFile) => void | Promise<void>,
): Promise<BackupFile> {
  const incoming = parseBackupFile(raw)

  const safetyNet = await buildBackup()
  await onSafetyNetReady(safetyNet)

  await restoreBackup(incoming)
  return incoming
}
