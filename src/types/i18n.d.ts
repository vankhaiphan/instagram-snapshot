import type { EnglishLocale } from "../i18n/locales/en"

// Same key structure as English, but leaf values widened to `string` — every
// locale (English's literal strings included) is assignable to this, so
// `t()`/`$t()` keys are checked against the shape without pinning message text.
export type LocaleShape<T> = { [K in keyof T]: T[K] extends string ? string : LocaleShape<T[K]> }

declare module "vue-i18n" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  export interface DefineLocaleMessage extends LocaleShape<EnglishLocale> {}
}
