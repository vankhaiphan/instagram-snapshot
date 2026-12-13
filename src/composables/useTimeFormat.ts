import { useI18n } from "vue-i18n"
import { Hour, Minute } from "../constants/time"

const HOURS_PER_DAY = 24

/**
 * Date/relative-time/interval formatting shared by the Popup and Dashboard.
 * Routed through vue-i18n (not hardcoded English) so M8's locale work
 * doesn't have to retrofit these — the only English-only vestige is the
 * `toLocaleString()` call, which is itself already locale-aware natively.
 */
export function useTimeFormat() {
  const { t, locale } = useI18n()

  function formatDate(timestamp: number | null): string {
    if (!timestamp) return t("common.time.never")
    return new Date(timestamp).toLocaleString()
  }

  function formatRelativeTime(timestamp: number | null): string {
    if (!timestamp) return t("common.time.never")

    const diff = Date.now() - timestamp
    if (diff < Minute) return t("common.time.just_now")
    if (diff < Hour) return t("common.time.minutes_ago", { count: Math.floor(diff / Minute) })
    if (diff < Hour * HOURS_PER_DAY) return t("common.time.hours_ago", { count: Math.floor(diff / Hour) })
    return t("common.time.days_ago", { count: Math.floor(diff / (Hour * HOURS_PER_DAY)) })
  }

  function formatIntervalTime(hours: number): string {
    if (hours < HOURS_PER_DAY) return t("common.time.hours_unit", { count: hours })
    const days = Math.floor(hours / HOURS_PER_DAY)
    const remainingHours = hours % HOURS_PER_DAY
    return remainingHours === 0
      ? t("common.time.days_unit", { count: days })
      : t("common.time.days_hours_unit", { days, hours: remainingHours })
  }

  /** "Dec 11" / "11 thg 12": the day column of the history timeline. */
  function formatDay(timestamp: number): string {
    return new Date(timestamp).toLocaleDateString(locale.value, { month: "short", day: "numeric" })
  }

  /** "6:50 PM" / "18:50": time of day without seconds. */
  function formatClock(timestamp: number): string {
    return new Date(timestamp).toLocaleTimeString(locale.value, { hour: "numeric", minute: "2-digit" })
  }

  return { formatDate, formatRelativeTime, formatIntervalTime, formatDay, formatClock }
}
