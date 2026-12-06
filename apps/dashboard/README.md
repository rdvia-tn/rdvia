# @rdvia/dashboard

Owner dashboard: email/password sign-in, onboarding (business profile → services → staff → opening hours) and the agenda (day view per staff member, week view per day). React 19 + Vite + Tailwind 4, translations from `@rdvia/i18n` (en, fr, ar with right-to-left layout).

## Run

From the repo root:

```bash
pnpm dev
```

- Dashboard (Vite, hot reload): http://127.0.0.1:5173
- Emulator UI: http://127.0.0.1:4000 (accounts, Firestore data, function logs)
- Built dashboard on the Hosting emulator, with the production CSP: `pnpm --filter @rdvia/dashboard build:emulator`, then http://127.0.0.1:5005

`pnpm dev` uses `.env.emulator` (demo project, no real keys). For a real Firebase project see `.env.example`.

## How it talks to Firebase

- **Reads**: live Firestore queries under `businesses/{businessId}/…`, allowed by `infra/firestore.rules` for members of that business. The business comes from the `r` custom claim (`businessId → role`).
- **Writes**: only through the `api` callable function (`src/lib/api.ts`), with the commands and zod schemas from `@rdvia/shared`. The dashboard validates with the same schemas before sending; the server validates again and checks the role.
- After creating a business, the ID token is refreshed so the new owner claim reaches the rules.

## Conventions

- RTL: use logical utilities only (`ms-`/`me-`, `ps-`/`pe-`, `start-`/`end-`, `text-start`, `border-s`…). `src/rtl.test.ts` fails on physical `left`/`right` classes.
- Every string goes through `t()`; add keys to `packages/i18n/src/locales/en.ts` first.
- Times are shown in the business timezone (`Africa/Tunis`), money is stored in millimes and shown in TND.
- No medical details: the appointment reason is a fixed category per business type.

## Scripts

| Script                      | What                                                    |
| --------------------------- | ------------------------------------------------------- |
| `dev`                       | Vite against the emulators (`--mode emulator`)          |
| `build` / `build:emulator`  | Production build / build wired to the emulators         |
| `typecheck`, `lint`, `test` | `tsc`, ESLint (incl. React hooks rules), Vitest + jsdom |
