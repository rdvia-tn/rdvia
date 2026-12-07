# @rdvia/functions

Cloud Functions 2nd gen (Node 24, `europe-west1`), bundled with esbuild into `dist/` (ADR-0005).

| Function          | Trigger        | What                                                                                                   |
| ----------------- | -------------- | ------------------------------------------------------------------------------------------------------ |
| `api`             | callable       | Dashboard commands (`@rdvia/shared` → `commandSchema`): validate, check role, run, audit               |
| `health`          | HTTPS GET      | 200 when Firestore answers                                                                             |
| `whatsappWebhook` | HTTPS (public) | Meta webhook: signature check, store each message once, enqueue `processInbound`, apply statuses       |
| `processInbound`  | Cloud Tasks    | One inbound message: debounce, agent turn, idempotent reply, retries, dead letter (ADR-0007, ADR-0008) |

## Layout

- `src/dispatch.ts`, `src/handlers/`: command API (appointments, business, config, clients, conversations, team)
- `src/domain/`: booking rules on Firestore (book, reschedule, change status, availability), shared by commands and agent tools
- `src/messaging/`: webhook, inbound storage, task handler, outbound delivery, statuses, agent context and tools
- `src/providers.ts`: WhatsApp client and LLM provider from secrets and parameters
- `test/`: integration tests on the Firestore + Auth emulators with a fake channel and scripted LLM responses

## Configuration

- Parameters: `.env.example` (Graph API version and base URL, LLM provider, model, effort).
- Secrets (Secret Manager): `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_ACCESS_TOKEN`, `ANTHROPIC_API_KEY`. Locally the build copies `.secret.local` (git-ignored) or the dev placeholders in `.secret.local.example` into `dist/`. With a placeholder Anthropic key the agent runs offline (hands every conversation to the team).
- `.env.local.example` points the emulated functions at the mock Graph API (`pnpm mock:graph`).

## Scripts

| Script         | What                                                                 |
| -------------- | -------------------------------------------------------------------- |
| `build`, `dev` | esbuild bundle (`dev` watches)                                       |
| `test`         | unit tests, then integration tests inside `firebase emulators:exec`  |
| `mock:graph`   | local stand-in for the Graph API send endpoint on port 9988          |
| `simulate`     | sends a signed webhook with one text message to the emulated webhook |

Setup for a real project (Meta app, secrets, webhook URL, TTL): [infra/README.md](../../infra/README.md#whatsapp-setup-manual-steps).
