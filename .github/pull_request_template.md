## What

<!-- What changes and why, in a few lines. -->

Closes #

## How it was tested

- [ ] `pnpm lint && pnpm typecheck && pnpm test` pass
- [ ] Checked in the UI (emulator or staging), in the languages it touches (en / fr / ar, RTL)

<!-- Screenshots or a short recording of the UI change. Blur any client data. -->

## Checklist

- [ ] Strings in `@rdvia/i18n` (en, fr, ar), logical (RTL-safe) utilities only
- [ ] Firestore schema change → `infra/firestore.rules` and its tests updated
- [ ] New personal data or processor → `docs/privacy/processing-register.md` updated
- [ ] Structural change → ADR in `docs/adr/`
- [ ] No secrets, phone numbers or message bodies in code, logs or this PR
