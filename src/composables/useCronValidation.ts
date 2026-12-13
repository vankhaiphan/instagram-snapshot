import { computed, type Ref } from "vue"
import { useI18n } from "vue-i18n"
import { MAX_CRON_INTERVAL_HOURS, MIN_CRON_INTERVAL_HOURS } from "../constants/time"

/**
 * The one shared interval validator — used by both the Popup's inline cron
 * toggle and the Dashboard's CronForm, so the two surfaces can never
 * disagree about what a valid interval is.
 */
export function useCronValidation(interval: Ref<number | null | undefined>) {
  const { t } = useI18n()

  const error = computed<string | null>(() => {
    const value = interval.value
    if (value == null || Number.isNaN(value)) return t("dashboard.cron.error_required")
    if (!Number.isInteger(value)) return t("dashboard.cron.error_integer")
    if (value < MIN_CRON_INTERVAL_HOURS) return t("dashboard.cron.error_min", { min: MIN_CRON_INTERVAL_HOURS })
    if (value > MAX_CRON_INTERVAL_HOURS) return t("dashboard.cron.error_max", { max: MAX_CRON_INTERVAL_HOURS })
    return null
  })

  const isValid = computed(() => error.value === null)

  return { error, isValid }
}
