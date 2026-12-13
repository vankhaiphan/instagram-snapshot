/** Why a cron run failed, surfaced verbatim in the dashboard alongside the raw message. */
export const CRON_ERROR_CATEGORIES = [
  "not_logged_in",
  "rate_limited",
  "network",
  "invalid_response",
  "unknown",
] as const

export type CronErrorCategory = (typeof CRON_ERROR_CATEGORIES)[number]
