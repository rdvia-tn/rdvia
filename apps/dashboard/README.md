# @rdvia/dashboard

Owner dashboard: sign-in with email and password or with Google, onboarding (business profile → services → staff → opening hours), the agenda (day view per staff member, week view per day), the WhatsApp inbox with handoff (`/inbox`), team invitations (`/team`, owner; accepted at `/join`), closures / special hours on the hours page and the profile page (`/profile`: name, password, language; the name and the password are changed in Firebase Auth from the browser). React 19 + Vite + Tailwind 4, translations from `@rdvia/i18n` (en, fr, ar with right-to-left layout).

## Run

From the repo root:

```bash
pnpm dev
```

- Dashboard (Vite, hot reload): http://127.0.0.1:5173/app/
- Emulator UI: http://127.0.0.1:4000 (accounts, Firestore data, function logs)
- Demo data: `pnpm --filter @rdvia/infra billing-demo && pnpm --filter @rdvia/infra demo-data`, then sign in as `owner@example.test` / `secret123`. You get a clinic with 3 staff members, today's appointments and WhatsApp conversations in French, Arabic and English, with made-up names and numbers.
- Built dashboard on the Hosting emulator, with the production CSP: `pnpm --filter @rdvia/dashboard build:emulator && pnpm --filter @rdvia/infra assemble-site`, then http://127.0.0.1:5000/app/
- Deployed test site (ADR-0016): https://rdvia-b824f.web.app/app/ from `main`, and a preview URL on each pull request (add `/app/`). The app is served under `/app/` of the landing page's site (ADR-0018): `base` in `vite.config.ts`, read through `src/lib/base.ts`. Setup and backend deploys: [`docs/runbooks/test-environment.md`](../../docs/runbooks/test-environment.md)

`pnpm dev` uses `.env.emulator` (demo project, no real keys). A production build (`pnpm --filter @rdvia/dashboard build`) reads the `VITE_*` variables: in CI from GitHub repository variables, locally from a git-ignored `.env.production` copied from `.env.example`.

## Sign-in

Email and password, or "Continue with Google" in a pop-up window (ADR-0017). On the emulators the Google window is the Auth emulator's stand-in: add a made-up account and continue.

On a real project, Google needs two settings in the Firebase console → Authentication:

1. Sign-in method → **Google** → Enable.
2. Settings → Authorized domains: the dashboard's domain (`<site>.web.app`) is listed. A PR preview URL is a different domain: to try Google there, add that preview domain too, or test Google on the live site.

When Google sign-in fails for a reason the page does not know, it shows a reference:

| Reference                    | Meaning                                            | Fix                                                                                      |
| ---------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `auth/operation-not-allowed` | Google is not enabled in the project               | step 1                                                                                   |
| `auth/unauthorized-domain`   | this site is not under Authorized domains          | step 2                                                                                   |
| `auth/internal-error`        | Google's script (`apis.google.com`) could not load | check `script-src` in the site's CSP (`firebase.json`), then ad blockers and the network |

An account created with Google has no password. On the Account page it confirms deleting or transferring by signing in with Google again. The mobile app signs in with email and password only.

## How it talks to Firebase

- **Reads**: live Firestore queries under `businesses/{businessId}/…`, allowed by `infra/firestore.rules` for members of that business. The business comes from the `r` custom claim (`businessId → role`).
- **Writes**: only through the `api` callable function (`src/lib/api.ts`), with the commands and zod schemas from `@rdvia/shared`. The dashboard validates with the same schemas before sending; the server validates again and checks the role.
- After creating a business or accepting an invitation, the ID token is refreshed so the new role claim reaches the rules.
- Inbox replies go through `conversation.reply`; the UI explains the 24-hour window (`src/inbox/logic.ts`) but the server decides.
- Invitation links carry the secret token in the URL fragment (`/join#b=…&i=…&t=…`), which browsers never send to the server.

## Design

One look for every page, taken from the Tunisian coast: a Sidi Bou Said blue accent on cool, near-white neutrals, and bougainvillea pink for two small moments (the sign-in scene and the agenda's "now" line). IBM Plex Sans (IBM Plex Sans Arabic in Arabic) at regular and medium weights, IBM Plex Mono for clock times. Quiet surfaces: white cards with a hairline border and a light side menu. Gradients only inside the sign-in scene and as a one-hue tint (the business card in the menu); the only glow is the primary button's hover. The arch (empty states, the sign-in window) is the app's own shape. Fonts are self-hosted (`@fontsource`), so no request leaves the site.

The landing page (`apps/landing/style.css`) uses the same blue and cool neutrals. The mobile app (`apps/mobile/src/components/ui.tsx`) still uses the earlier teal: moving it is a separate decision.

- **Tokens** (`src/app.css`, Tailwind `@theme`): `brand-50…900` (Sidi Bou Said blue; `brand` is 5.2:1 under white text), `bloom-50…600` (bougainvillea, small moments only), `ink-50…950` (cool grey, for text and borders; `ink-400` is the lightest text colour that passes 4.5:1 on white and on `ink-50`), `paper` and `night` (the sign-in page's brand panel and chat), shadows (`shadow-card`, `shadow-lift`, `shadow-pop`, `shadow-glow`) and the animations (`animate-fade-up`, `animate-fade-in`, `animate-pop`, `animate-rise`, `animate-drawer`…). Use `ink-*`, not `slate-*`.
- **Dark mode**: the moon/sun button (`ThemeToggle`, in the side menu, the sign-in page and the outside pages) switches it; the choice is saved in `localStorage` (`rdvia.theme`), otherwise the system setting wins. `public/theme.js` sets the `dark` class before the first paint (the CSP allows no inline script). Dark mode only changes token values (`:root.dark` in `src/app.css`), so pages need no `dark:` classes: use `bg-surface` for cards and panels (white in light, deep navy in dark) and `text-on-brand` on `bg-brand`, never `bg-white` or `text-white`. The status colours (`red`, `amber`, `emerald`, `sky`, `violet`, `cyan`) swap their light and dark ends, so `bg-red-50 text-red-800` works in both. The sign-in scene uses its own `dusk-*`, `sea-*` and `leaf-*` tokens, the same in both themes.
- **Components** (`src/components/ui.tsx`): `Button`, `IconButton`, `Segmented`, `TextField`, `SelectField`, `Switch`, `Card`, `CardHeader`, `PageHeader`, `Alert`, `Badge`, `Avatar`, `EmptyState`, `Modal`, `Spinner`, `Skeleton`. Icons are in `src/components/icons.tsx`. A new page starts with `PageHeader` and puts its content in `Card`s.
- **Home** (`src/home/HomePage.tsx`): the first page for every member (owner and staff): today's figures (each tile links to its page and counts up once), today's schedule, and the conversations waiting for a reply.
- **Notifications** (`src/home/notifications.tsx`, ADR-0024): the bell (side menu on wide screens, top bar on phones, and the Super admin page) lists clients waiting for a reply, what changed in the business (`businesses/{id}/notifications`: bookings and the team for everyone; settings, billing, client data and support access for the owner), for super admins what happened on the platform (`operatorNotifications`: access requests, new businesses, team joins, payments, account actions, waitlist sign-ups) and, for owners, the billing reminder. The notifications hold ids only: names come from the clients, members, services and staff records. Your own actions are listed ("by you") but never counted as new. What was seen is kept on the device (`localStorage`, `rdvia.notifications.<businessId>`, or `rdvia.notifications.platform` outside a business). Names inside sentences are isolated (`isolate()`), so an Arabic name keeps its place in a French or English line.
- **Shell** (`src/Layout.tsx`): a side menu on wide screens, the same menu in a drawer on small ones. To add a page to the menu, add one line to `GROUPS`.
- **Motion**: entrances, dialogs and button feedback (a one-pixel rise on hover, a press), behind `motion-safe:`; people who ask for reduced motion get none. Nothing pulses or loops: a status is shown by its colour and its words.
- **Protected actions** (delete, block, transfer, super admin role) use `useSecureAction` (`src/account/confirm.tsx`): one popup that says what happens and asks for the password, or Google, again.
- **Empty lists** use `EmptyState`: what goes here, and how to start. Messages use `Alert` (`tone`: error, warning, success, info).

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
