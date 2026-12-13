/**
 * Keys of the `settings` table. Shared by `utils/autoBackup.ts` (reads/writes
 * them) and `utils/schemas.ts` (validates them inside backup files) — kept
 * here so neither has to import the other.
 */
export const SETTING_AUTO_BACKUP_ENABLED = "autoBackup.enabled"
export const SETTING_AUTO_BACKUP_INTERVAL_HOURS = "autoBackup.intervalHours"
