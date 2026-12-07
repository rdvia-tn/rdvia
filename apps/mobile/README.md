# @rdvia/mobile

Owner and staff app (Expo SDK 58, React Native, Expo Router). Decision record: [ADR-0012](../../docs/adr/0012-mobile-app-and-push.md).

- **Today**: one day of appointments for every staff member, live; open one to confirm, cancel (asks first), mark done or no-show.
- **Inbox**: conversations that need the team first (handoffs, missed calls, failed sends), then the latest ones.
- **Conversation**: take over from the assistant, reply inside WhatsApp's 24-hour window, hand back.
- **Settings**: business switch, language (en / fr / ar, Arabic right to left without a restart), push preferences per business, sign-out.
- **Push**: the functions send through the Expo Push Service when a conversation needs the team or the assistant books. Tapping one opens the conversation or the appointment.

Same rules as the dashboard: strings come from `@rdvia/i18n` (`mobile.*` plus shared keys), reads are Firestore listeners scoped by the security rules, and every write goes through the `api` callable.

## Run locally

Push and the dev client need a native build: Expo Go cannot receive pushes on Android since SDK 53 ([docs](https://docs.expo.dev/push-notifications/push-notifications-setup/)).

1. `cp apps/mobile/.env.example apps/mobile/.env.local` and set `EXPO_PUBLIC_USE_EMULATORS=true`. Set `EXPO_PUBLIC_EMULATOR_HOST` to `10.0.2.2` for the Android emulator, `127.0.0.1` for the iOS simulator, or your computer's LAN IP for a phone. The Firebase values can be any non-empty demo values with the emulators (`EXPO_PUBLIC_FIREBASE_PROJECT_ID=demo-rdvia`).
2. `pnpm dev` at the root (emulators, functions, dashboard, mock push service).
3. Build a development client once: `pnpm --filter @rdvia/mobile exec eas build --profile development --platform android` (needs an Expo account, see below), or `npx expo run:android` with a local Android SDK.
4. `pnpm --filter @rdvia/mobile dev` and open the project in the dev client.

Sign in with an account created on the dashboard (owner sign-up or an accepted invitation).

With the emulators, the functions send pushes to the local mock (`pnpm --filter @rdvia/functions mock:push`), not to phones. To receive real pushes on a phone, run against a real project with `EXPO_ACCESS_TOKEN` set and FCM / APNs credentials uploaded (infra/README.md → Push notifications).

## Commands

- `pnpm --filter @rdvia/mobile test`: Jest (jest-expo preset) and React Native Testing Library
- `pnpm --filter @rdvia/mobile typecheck` / `lint`
- `pnpm --filter @rdvia/mobile build`: `expo export` of the Android and iOS bundles (checks the app bundles; not a store build)

## Builds (EAS)

Profiles in `eas.json`: `development` (dev client, internal), `preview` (internal, Android APK), `production` (store builds, version code / build number managed by EAS). Variables per environment are EAS environment variables, listed in `.env.example`.

One-time setup (manual, costs nothing until you build beyond the free quota; see [EAS pricing](https://expo.dev/pricing)):

1. Create the project on expo.dev and put its id in `EAS_PROJECT_ID` (EAS env vars and the GitHub variable).
2. Android push: upload the FCM V1 service account key in EAS credentials ([guide](https://docs.expo.dev/push-notifications/fcm-credentials/)).
3. iOS push: let `eas build` create the APNs key, or upload one ([guide](https://docs.expo.dev/push-notifications/push-notifications-setup/)).
4. CI: `.github/workflows/mobile-build.yml` starts EAS builds by hand (workflow_dispatch) once the `EXPO_TOKEN` secret and `EAS_PROJECT_ID` variable exist.
