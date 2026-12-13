import { z } from "zod"
import { MAX_CRON_INTERVAL_HOURS, MIN_CRON_INTERVAL_HOURS } from "../constants/time"
import { CRON_ERROR_CATEGORIES } from "../constants/status"
import { SETTING_AUTO_BACKUP_ENABLED, SETTING_AUTO_BACKUP_INTERVAL_HOURS } from "../constants/settings"

/**
 * Boundary validation for the storage layer. Instagram API response shapes
 * (M2) get their own, separate schemas — this file only guards what the
 * database's public write methods accept.
 */

export const userIdSchema = z.string().trim().min(1)

export const userMetadataInputSchema = z.object({
  id: userIdSchema,
  username: z.string().trim().min(1),
  fullName: z.string(),
  avatarURL: z.string(),
})

const profileCountSchema = z.number().int().nonnegative().nullable()

export const profileCountsSchema = z.object({
  followers: profileCountSchema,
  following: profileCountSchema,
})

export const snapshotHeaderSchema = z.object({
  uid: userIdSchema,
  timestamp: z.number().int().positive(),
  profileCounts: profileCountsSchema.optional(),
})

export const cronIntervalSchema = z
  .number()
  .int()
  .min(MIN_CRON_INTERVAL_HOURS)
  .max(MAX_CRON_INTERVAL_HOURS)

export type UserMetadataInputParsed = z.infer<typeof userMetadataInputSchema>

/**
 * Instagram API response shapes (M2). These are deliberately loose — an
 * undocumented, unofficial API can add/rename/omit fields at any time — but
 * every field this app actually reads is validated before use. A page that
 * fails to parse is rejected wholesale and logged; a single malformed user
 * entry within an otherwise-valid page is skipped, not the whole page.
 */

export const rawFollowUserSchema = z.object({
  pk: z.union([z.string(), z.number()]).optional(),
  pk_id: z.union([z.string(), z.number()]).optional(),
  username: z.string().optional(),
  full_name: z.string().optional(),
  profile_pic_url: z.string().optional(),
  is_private: z.boolean().optional(),
  is_verified: z.boolean().optional(),
})

export const followListResponseSchema = z.object({
  users: z.array(z.unknown()).optional(),
  next_max_id: z.union([z.string(), z.number()]).nullable().optional(),
})

const countEdgeSchema = z.object({
  edge_followed_by: z.object({ count: z.number() }).optional(),
  edge_follow: z.object({ count: z.number() }).optional(),
})

export const graphqlCountResponseSchema = z.object({
  data: z
    .object({
      user: countEdgeSchema.nullable().optional(),
    })
    .optional(),
})

/** `web_profile_info` happens to nest the same edge shape as the GraphQL count response. */
export const webProfileInfoResponseSchema = graphqlCountResponseSchema

export const userNodeSchema = z.object({
  id: z.string().min(1),
  username: z.string(),
  fullName: z.string(),
  avatarURL: z.string(),
  isPrivate: z.boolean(),
  isVerified: z.boolean(),
})

/**
 * Backup file shape (M7). Validates every row of every table before a single
 * byte of the current database is touched — a malformed backup file is
 * rejected wholesale, never partially imported.
 */

export const CURRENT_BACKUP_VERSION = 2

const userMetadataRowSchema = z.object({
  id: userIdSchema,
  username: z.string(),
  fullName: z.string(),
  avatarURL: z.string(),
  updatedAt: z.number(),
})

const snapshotDiffSchema = z.object({
  add: z.array(z.string()),
  rem: z.array(z.string()),
})

const snapshotDataRowSchema = z.object({
  id: z.number().optional(),
  belongToId: userIdSchema,
  isCheckpoint: z.union([z.literal(0), z.literal(1)]),
  timestamp: z.number().int().positive(),
  followers: snapshotDiffSchema,
  following: snapshotDiffSchema,
  profileCounts: profileCountsSchema.optional(),
})

const cronErrorRowSchema = z
  .object({
    category: z.enum(CRON_ERROR_CATEGORIES),
    message: z.string(),
  })
  .nullable()

const snapshotCronRowSchema = z.object({
  uid: userIdSchema,
  interval: cronIntervalSchema,
  lastRun: z.number(),
  dueSince: z.number().nullable(),
  notified: z.boolean(),
  lastError: cronErrorRowSchema,
})

/**
 * One row of the `settings` table. Only known keys, each with its own value
 * type/range — an unknown key or an out-of-range value rejects the whole file,
 * same as any other malformed row.
 */
export const settingRowSchema = z.discriminatedUnion("key", [
  z.object({ key: z.literal(SETTING_AUTO_BACKUP_ENABLED), value: z.boolean() }),
  z.object({ key: z.literal(SETTING_AUTO_BACKUP_INTERVAL_HOURS), value: cronIntervalSchema }),
])

const backupTables = {
  exportedAt: z.number(),
  userMetadata: z.array(userMetadataRowSchema),
  snapshots: z.array(snapshotDataRowSchema),
  crons: z.array(snapshotCronRowSchema),
}

/**
 * v1 (M7): data tables only. Still accepted on import — restoring one leaves
 * the current settings untouched.
 * v2: adds `settings`, so a reinstall + import also restores app preferences
 * (e.g. auto-backup on/off and its interval).
 */
export const backupFileSchema = z.discriminatedUnion("version", [
  z.object({ version: z.literal(1), ...backupTables }),
  z.object({ version: z.literal(CURRENT_BACKUP_VERSION), ...backupTables, settings: z.array(settingRowSchema) }),
])
