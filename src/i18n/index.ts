import { createI18n } from "vue-i18n"
import en from "./locales/en"
import vi from "./locales/vi"
import { browser } from "../utils/polyfill"

const SUPPORTED_LOCALES = ["en", "vi"] as const
const DEFAULT_LOCALE = "en"

function detectLocale(): string {
  try {
    const lang = browser.i18n.getUILanguage().split("-")[0]
    return (SUPPORTED_LOCALES as readonly string[]).includes(lang) ? lang : DEFAULT_LOCALE
  } catch {
    return DEFAULT_LOCALE
  }
}

export const i18n = createI18n({
  legacy: false,
  locale: detectLocale(),
  fallbackLocale: DEFAULT_LOCALE,
  messages: { en, vi },
})
