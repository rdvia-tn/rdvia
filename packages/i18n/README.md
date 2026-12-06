# @rdvia/i18n

Dashboard translations in English (reference), French and Arabic (right-to-left), plus small helpers (`textDirection`, `pickLanguage`, `formatLocale`). Framework-free: the dashboard loads `resources` into i18next.

- Add a key to `src/locales/en.ts` first; TypeScript then requires it in `fr.ts` and `ar.ts`.
- Keep `{{placeholders}}` identical across languages; `pnpm --filter @rdvia/i18n test` checks keys, placeholders, empty strings and that every domain enum (business types, statuses, reasons, error codes) has a label.
- Arabic is Modern Standard Arabic with Western digits. Translations need a native-speaker review before launch.
