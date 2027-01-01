---
status: accepted
date: 2026-12-07
decision-makers: [Rdvia tech lead]
---

# Mobile app (Expo) and push notifications through the Expo Push Service

## Context and problem statement

Owners and staff work from their phones, not from a desk. They need to know at once when the assistant hands a conversation over, when a call is missed, or when the assistant books someone. They also need today's agenda and a way to answer a handed-over client from the phone. Phase 5 adds an iOS and Android app for owners and staff, with push notifications. The questions are:

- which framework the app uses;
- how push messages reach iOS and Android;
- which events notify whom;
- how the app is built and distributed.

## Decision drivers

- One TypeScript codebase that reuses `@rdvia/shared` (commands, records) and `@rdvia/i18n` (en / fr / ar, RTL).
- The same backend contract as the dashboard: reads under Firestore rules, every write through the `api` callable (ADR-0005).
- Privacy (Law 2004-63): push text travels through third parties (Expo, Apple, Google), so it carries no client name, phone number or message text.
- Reliable delivery: retries with backoff, dead letters, and cleanup of dead device tokens.
- Only documented third-party behaviour.

## Considered options

**Framework**

- **Expo SDK 58 + Expo Router** (chosen). React Native with TypeScript and the same React mental model as the dashboard. Expo supports pnpm workspaces with isolated installs from SDK 54 and configures Metro for monorepos automatically from SDK 52 ([monorepos](https://docs.expo.dev/guides/monorepos/)).
- Bare React Native: more native setup, nothing we need beyond Expo's modules.
- A PWA: web push on iOS needs the app installed to the home screen, and the dashboard is not built as an offline PWA.

**Push delivery**

- **Expo Push Service** (chosen, the team's choice). The app gets an Expo push token with `expo-notifications`; the server POSTs to `https://exp.host/--/api/v2/push/send` (batches of up to 100) and checks receipts on `/push/getReceipts` ([sending notifications](https://docs.expo.dev/push-notifications/sending-notifications/)). One path for iOS and Android; FCM V1 and APNs credentials are held by EAS. No native Firebase module in the app.
- FCM directly (`@react-native-firebase/messaging` + `firebase-admin` messaging): no third party besides Google, but native config files, and iOS needs the APNs key in Firebase. More setup for the same result at our volume.

**Where the notifications are triggered**

- **Firestore document triggers** (chosen): `onDocumentUpdated` on conversations (needs attention: false → true) and `onDocumentCreated` on appointments created by the assistant. Every path that flags a conversation is covered (handoff, missed call, payment issue, send failure, dead letter), now and later, without touching the messaging hot path. The triggers run in `europe-west1`, the region of the Firestore database, or one of the regions of `eur3`.
- Calling a notifier inline from each code path: four flag sites and the booking tool today, and easy to miss in new code.

## Decision outcome

**App (`apps/mobile`).** Expo SDK 58, React Native 0.88, Expo Router, TypeScript strict, Firebase JS SDK 13. Auth uses `initializeAuth` with `getReactNativePersistence(AsyncStorage)`; the dashboard's email/password accounts and the `r` role claim are reused.

- **Screens:**
  - **Today:** the day's appointments for the business, with a staff filter. Owners and staff can mark completed / no-show / cancelled through `appointment.setStatus`.
  - **Inbox:** conversations that need attention, then recent ones. A conversation screen shows the messages and calls, replies through `conversation.reply` (inside the 24-hour window; the server enforces it) and hands back to the assistant with `conversation.setMode`.
  - **Settings:** business switcher, language, notification preferences, sign out.
- **Language and direction.** The app reuses `@rdvia/i18n` (a new `mobile` section). It follows the device language, or the one chosen in settings. Arabic flips the layout with the `direction` style on the root view and start/end styles, so no reload is needed.
- **Push needs a development build.** Remote push is unavailable in Expo Go on Android from SDK 53 ([expo-notifications](https://docs.expo.dev/versions/latest/sdk/notifications/)), so the app uses `expo-dev-client` builds.
- **Tests.** `jest-expo` (Jest 30) with React Native Testing Library, the only runner Expo documents ([unit testing](https://docs.expo.dev/develop/unit-testing/)). This is an exception to the Vitest convention, for this app only.

**Devices.** A device is registered per signed-in user, not per business: `pushDevices/{sha256(token)}` holds `uid`, the token, the platform and the app language. This collection is server-only.

- `device.register` is called after sign-in and when the token changes. It moves a token to the current user, so a shared phone never notifies the previous user.
- `device.unregister` is called at sign-out.
- **Preferences.** Each membership has `notifications: { attention, bookings }` on `businesses/{b}/members/{uid}`, both on by default. A member changes their own with `member.setNotifications`.

**Sending.**

1. **Trigger.** A trigger creates `pushEvents/{sha256(event id)}` once, because Firestore triggers deliver at least once. It then enqueues the `sendPush` Cloud Task.
2. **`sendPush`.**
   - It resolves the recipients: members of the business with the preference on, then their devices.
   - It builds one message per device, in the device's language. A message is a short generic title and body, plus `data: { kind, businessId, conversationId | appointmentId }` for the tap target. Booking pushes show the day, time and service, never the client.
   - It sends in batches of 100, with up to 5 attempts and backoff (429 and 5xx), then a dead letter.
3. **Tickets.** `ok` tickets are stored in `pushTickets/{id}` (TTL 1 day). A ticket error `DeviceNotRegistered` deletes the device at once.
4. **Receipts.** The 5-minute `sweep` fetches receipts for tickets older than 15 minutes, in batches of 1,000, as Expo recommends. `DeviceNotRegistered` deletes the device; other errors are logged as `push receipt error`.
5. **Access token.** Optional: `EXPO_ACCESS_TOKEN` (Secret Manager), sent as `Authorization: Bearer` once "enhanced push security" is on in the Expo project.
6. **Adapter.** The Expo client is a `PushProvider` adapter in `packages/channels/src/adapters/expo-push/` (ADR-0004), with a configurable base URL so the emulators use a local mock.

**Builds.** `apps/mobile/eas.json` has three profiles:

- `development`: dev client, internal distribution;
- `preview`: internal;
- `production`.

The `mobile-build.yml` workflow is manual (`workflow_dispatch`) and does nothing until the `EXPO_TOKEN` secret and the `EAS_PROJECT_ID` variable exist. Creating the Expo project, the Apple Developer and Play Console accounts, and the push credentials are manual steps for the owner. Store submission is not part of this phase.

### Consequences

- Good: one app for both platforms in the same monorepo and language; push for every flagged conversation with no change to the messaging pipeline; dead tokens are cleaned up automatically.
- Bad: a second test runner (Jest) in the repo. Push depends on Expo's service (no SLA, at-least-once delivery, so duplicates are possible). Development builds and store accounts cost money and time (Apple Developer $99/year, Play Console $25 once). React Native needs `react` at its renderer's exact version, so the whole workspace (dashboard included) follows the Expo SDK's React version through pnpm overrides.
- Open: App Check. The Firebase JS SDK has no App Check provider on React Native, so `api` calls from the app carry no App Check token and `APPCHECK_ENFORCE` must stay off while the app is in use. Enforcing it later needs a native provider (Play Integrity, App Attest) through `@react-native-firebase/app-check`, a new native dependency to decide then.
- Privacy: tokens are device identifiers, kept only while the user is signed in on the device. Push text carries no client data, but Expo (USA), Apple and Google see it, which is a transfer abroad like the others in ADR-0003. Confirm with the INPDP with the rest.

## More information

- Expo: [sending notifications](https://docs.expo.dev/push-notifications/sending-notifications/), [push setup](https://docs.expo.dev/push-notifications/push-notifications-setup/), [FCM credentials](https://docs.expo.dev/push-notifications/fcm-credentials/), [expo-notifications](https://docs.expo.dev/versions/latest/sdk/notifications/), [monorepos](https://docs.expo.dev/guides/monorepos/), [Firebase JS SDK](https://docs.expo.dev/guides/using-firebase/), [eas.json](https://docs.expo.dev/build/eas-json/), [building on CI](https://docs.expo.dev/build/building-on-ci/).
- Revisit if push volume nears Expo's 600 notifications per second per project, or if Expo's terms change.
