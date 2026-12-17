# @rdvia/functions

Cloud Functions 2nd gen (Node 24, `europe-west1`), bundled with esbuild into `dist/` (ADR-0005).

| Function          | Trigger        | What                                                                                                                                                              |
| ----------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api`             | callable       | Dashboard commands (`@rdvia/shared` → `commandSchema`): validate, rate-limit per user (`RATE_LIMITS`, ADR-0013), check role, run, audit                           |
| `health`          | HTTPS GET      | 200 when Firestore answers                                                                                                                                        |
| `whatsappWebhook` | HTTPS (public) | Meta webhook: signature check, store each message once, enqueue `processInbound`, apply statuses, record call events and enqueue `forwardCall`                    |
| `processInbound`  | Cloud Tasks    | One inbound message: debounce, agent turn, idempotent reply, retries, dead letter (ADR-0007, ADR-0008)                                                            |
| `flouciWebhook`   | HTTPS (public) | Flouci v2 webhook: signature check on the raw body, store each event once, enqueue `processPayment`                                                               |
| `processPayment`  | Cloud Tasks    | Verify Payment, then confirm the held booking, record late / failed payments (ADR-0010)                                                                           |
| `sendReminder`    | Cloud Tasks    | One reminder as an approved template, if still valid and consented (ADR-0009)                                                                                     |
| `sweep`           | every 5 min    | Queue reminders due soon, release unpaid deposit holds, check push receipts                                                                                       |
| `forwardCall`     | Cloud Tasks    | One call event for the voice worker: forward a connect or reject it through the Calls API, pass on a hang-up; quick retries, then reject + dead letter (ADR-0011) |
| `voiceAgent`      | HTTPS (signed) | Voice worker requests (`session`, `answered`, `turn`, `end`): one agent turn per utterance (ADR-0011)                                                             |
| `pushOnAttention` | Firestore      | A conversation turns `needsAttention`: one push event, enqueue `sendPush` (ADR-0012)                                                                              |
| `pushOnBooking`   | Firestore      | The assistant books an appointment: one push event, enqueue `sendPush`                                                                                            |
| `sendPush`        | Cloud Tasks    | One push event to the members' phones through the Expo Push Service, in each phone's language; tickets kept for the receipt check                                 |

Task failures on the last retry write `deadLetters/{id}` (30-day TTL) and log `dead letter` with the queue, which alerts (`infra/terraform`). Log-based metrics count exact log messages: `src/log-contract.test.ts` checks that every counted message is still logged.

## Layout

- `src/dispatch.ts`, `src/handlers/`: command API (appointments, business, config, clients, conversations, team, account: transfer and deletion, ADR-0014)
- `src/domain/`: booking rules on Firestore (book, reschedule, change status, availability), reminders and deposits, shared by commands, agent tools and tasks
- `src/payments/`: payment webhook and the `processPayment` task
- `src/messaging/`: webhook, inbound storage, task handler, outbound delivery, statuses, agent context and tools
- `src/voice/`: calls webhook handling (`calls.ts`), signed worker client (`worker.ts`), `voiceAgent` (`agent.ts`), HMAC scheme shared with `services/voice` (`auth.ts`)
- `src/push/`: push triggers (`events.ts`), the `sendPush` task and the receipt check (`send.ts`); devices and preferences are commands in `src/handlers/devices.ts`
- `src/providers.ts`: WhatsApp client, LLM provider, payment gateway and push provider from secrets and parameters
- `test/`: integration tests on the Firestore + Auth emulators with a fake channel and scripted LLM responses

## Configuration

- Parameters: `.env.example` (Graph API version and base URL, LLM provider, model, effort, Flouci base URL, payment URLs, reminder template, App Check enforcement, voice worker URL, recordings bucket, `voiceAgent` min instances, Expo Push base URL).
- Secrets (Secret Manager): `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_ACCESS_TOKEN`, `ANTHROPIC_API_KEY`, `FLOUCI_PUBLIC_KEY`, `FLOUCI_PRIVATE_KEY`, `VOICE_SHARED_SECRET`, `EXPO_ACCESS_TOKEN`. Locally the build copies `.secret.local` (git-ignored) or the dev placeholders in `.secret.local.example` into `dist/`. With a placeholder Anthropic key the agent runs offline (hands every conversation to the team).
- `.env.local.example` points the emulated functions at the local voice worker (`pnpm --filter @rdvia/voice dev`, port 8790), the mock Graph API (`pnpm mock:graph`, which also answers call actions) the mock Flouci (`pnpm mock:flouci`) and the mock Expo Push Service (`pnpm mock:push`).

## Scripts

| Script         | What                                                                               |
| -------------- | ---------------------------------------------------------------------------------- |
| `build`, `dev` | esbuild bundle (`dev` watches)                                                     |
| `test`         | unit tests, then integration tests inside `firebase emulators:exec`                |
| `mock:graph`   | local stand-in for the Graph API send endpoint on port 9988                        |
| `mock:flouci`  | local stand-in for Flouci (generate, verify, checkout page, webhooks) on port 9989 |
| `mock:push`    | local stand-in for the Expo Push Service (send, receipts) on port 9990             |
| `simulate`     | sends a signed webhook with one text message to the emulated webhook               |

Setup for a real project (Meta app, secrets, webhook URL, TTL): [infra/README.md](../../infra/README.md#whatsapp-setup-manual-steps); reminders and deposits: [infra/README.md](../../infra/README.md#reminders-and-deposits-setup-manual-steps); push: [infra/README.md](../../infra/README.md#push-notifications-and-mobile-app-setup-manual-steps).
