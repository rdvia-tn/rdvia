# Rdvia architecture

Rdvia is an AI receptionist for small businesses in Tunisia (first verticals: dentists and beauty salons). It answers WhatsApp messages and, later, phone calls, books appointments, sends reminders, collects deposits and reduces no-shows. Clients write in Tunisian Arabic (Derja), Modern Standard Arabic, French and English, often mixed.

This document is the target design. Each section says what exists today and what is planned; decisions and trade-offs are in [`docs/adr/`](adr/).

| Status      | Meaning                                   |
| ----------- | ----------------------------------------- |
| **Live**    | Deployed today                            |
| **Phase N** | Planned for that phase (one PR per phase) |

## System context

```mermaid
flowchart LR
  subgraph People
    visitor["Prospect<br/>(browser)"]
    client["Client<br/>(WhatsApp, phone)"]
    owner["Owner / staff<br/>(browser, later mobile)"]
  end

  subgraph External["External providers"]
    meta["Meta WhatsApp<br/>Cloud API"]
    voice["Voice provider<br/>(Phase 4, ADR pending)"]
    pay["Tunisian payment<br/>gateway"]
    llm["LLM API<br/>(Claude by default)"]
  end

  subgraph GCP["Firebase / Google Cloud (europe-west1)"]
    landing["Hosting: landing<br/>(Live)"]
    dash["Hosting: dashboard<br/>(Phase 1)"]
    auth["Firebase Auth<br/>(Phase 1)"]
    fn["Cloud Functions 2nd gen<br/>webhooks, agent, domain commands<br/>(Phase 1-3)"]
    tasks["Cloud Tasks + Scheduler<br/>reminders, retries<br/>(Phase 3)"]
    fs[("Firestore<br/>(Live: waitlist)")]
    sm["Secret Manager"]
    obs["Cloud Logging<br/>+ Monitoring"]
  end

  visitor --> landing
  landing -- "create-only, App Check" --> fs
  owner --> dash
  dash --> auth
  dash -- "rules-scoped reads,<br/>commands via functions" --> fs
  dash --> fn
  client <--> meta
  client <--> voice
  meta -- "signed webhook" --> fn
  voice --> fn
  fn -- "send" --> meta
  fn <--> llm
  fn -- "deposit link" --> pay
  pay -- "signed webhook" --> fn
  fn <--> fs
  fn --> tasks
  tasks --> fn
  fn -. secrets .-> sm
  fn -. logs, metrics .-> obs
```

## Repository layout

| Path                           | What                                                                            | Status                             |
| ------------------------------ | ------------------------------------------------------------------------------- | ---------------------------------- |
| `apps/landing`                 | Static waitlist page, EN/FR/AR, vanilla HTML/CSS/JS, no build step              | **Live**                           |
| `apps/dashboard`               | Owner web app: React + Vite + TS + Tailwind (logical properties, RTL) + i18next | Phase 1                            |
| `apps/mobile`                  | Expo app: push notifications, today's agenda, handoff replies                   | Phase 5                            |
| `services/functions`           | Cloud Functions 2nd gen, `europe-west1`                                         | Phase 1-3                          |
| `packages/shared`              | Domain types, zod schemas, constants                                            | Empty (Phase 0), filled in Phase 1 |
| `packages/scheduling`          | Pure TS availability and booking engine, `Africa/Tunis`                         | Phase 1                            |
| `packages/agent`               | LLM orchestration: prompts, tool definitions, guardrails, eval fixtures         | Phase 2                            |
| `packages/channels`            | `ChannelProvider` + adapters (WhatsApp first, voice later)                      | Phase 2                            |
| `packages/payments`            | `PaymentProvider` + adapters (a Tunisian gateway first)                         | Phase 3                            |
| `packages/i18n`                | Shared translations for the dashboard and the agent's fixed messages            | Phase 1                            |
| `infra`                        | Firestore rules + tests, indexes, emulator config script, waitlist export       | **Live**                           |
| `firebase.json`, `.firebaserc` | Firebase CLI config (repo root, see ADR-0003)                                   | **Live**                           |

Dependency direction: `apps/*` and `services/*` depend on `packages/*`; `packages/scheduling`, `packages/agent` and `packages/shared` never import Firebase or vendor SDKs (ADR-0004). Vendor SDKs live only in adapter folders.

## Inbound WhatsApp message (Phase 2)

```mermaid
sequenceDiagram
  autonumber
  participant M as Meta Cloud API
  participant W as Webhook function
  participant F as Firestore
  participant Q as Cloud Tasks
  participant A as Agent worker
  participant L as LLM
  participant D as Domain functions

  M->>W: POST webhook (signed)
  W->>W: verify signature on raw body (reject if invalid)
  W->>F: record provider event id (skip if already seen)
  W->>Q: enqueue "handle message" task
  W-->>M: 200 OK (target: < 2 s p95)
  Q->>A: deliver task (retries with backoff)
  A->>F: load conversation, client, business context
  A->>L: system prompt + history + tool definitions
  L-->>A: tool call, e.g. check_availability
  A->>D: validated call (businessId from server context)
  D->>F: read / transactional write
  D-->>A: result
  A->>L: tool result
  L-->>A: reply text
  A->>A: window open? session message : template
  A->>M: send reply
  A->>F: store outbound message, audit log
```

Agent tools (ADR-0004): `check_availability`, `create_booking`, `reschedule_booking`, `cancel_booking`, `request_deposit`, `get_business_info`, `handoff_to_human`. The LLM never writes to Firestore: each tool validates its input with zod and calls the same domain functions the dashboard uses.

## Data model, first version

Tenant data lives under `businesses/{businessId}/…`, so the tenant is part of every document path. Security rules check that the caller is a member of that business with the right role; server code receives `businessId` from the authenticated context or the verified webhook route, never from user or LLM input. Field lists are a starting point; the zod schemas in `packages/shared` and `infra/firestore.rules` become the source of truth in Phase 1.

| Collection (path)                           | Key fields                                                                                                                                                                                            | Notes                                                                                                                                          |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `waitlist/{e164}`                           | whatsapp, business_type, business_name, email, consent, language, page, referrer, utm_*, created_at                                                                                                   | **Live.** Create-only from the landing page; see [`apps/landing/README.md`](../apps/landing/README.md).                                        |
| `businesses/{businessId}`                   | name, type (`dentist` \| `salon` \| `clinic` \| `garage` \| `gym`), timezone (`Africa/Tunis`), languages, WhatsApp number id, plan                                                                    |                                                                                                                                                |
| `…/members/{uid}`                           | role (`owner` \| `staff`), staffId?, invitedAt                                                                                                                                                        | Source of truth for roles; mirrored to Auth custom claims.                                                                                     |
| `…/services/{serviceId}`                    | name (per language), durationMin, bufferMin, price (millimes), deposit rule (none / fixed / percent), active                                                                                          | Money as integer millimes (1 TND = 1000 millimes).                                                                                             |
| `…/staff/{staffId}`                         | name, serviceIds, working hours override                                                                                                                                                              | Bookable resources (people, chairs, rooms).                                                                                                    |
| `…/openingHours/{weekday}`                  | intervals `[{start, end}]` in local time                                                                                                                                                              |                                                                                                                                                |
| `…/exceptions/{date}`                       | closed or special intervals, label (holiday, Ramadan hours)                                                                                                                                           |                                                                                                                                                |
| `…/clients/{clientId}`                      | phoneE164, name?, preferredLanguage, consent `{channel, granted, at, source}`, noShowCount                                                                                                            | No medical details. Export and delete per client.                                                                                              |
| `…/appointments/{appointmentId}`            | clientId, serviceId, staffId, start/end (UTC), status (`pending_deposit` \| `confirmed` \| `cancelled` \| `completed` \| `no_show`), reasonCategory, channel, createdBy (`ai` \| `staff` \| `client`) | `reasonCategory` is a fixed list per vertical, never free text. Double booking prevented by a transaction with slot-lock documents (ADR-0003). |
| `…/conversations/{conversationId}`          | clientId, channel, lastInboundAt, state (`ai` \| `handoff` \| `closed`), language                                                                                                                     | `lastInboundAt` drives the WhatsApp customer-service window.                                                                                   |
| `…/conversations/{id}/messages/{messageId}` | direction, author (`client` \| `ai` \| `staff`), kind (`session` \| `template`), text / template ref, providerMessageId, status                                                                       |                                                                                                                                                |
| `…/reminders/{reminderId}`                  | appointmentId, offset (24 h, 2 h), template, taskName, status, attempts                                                                                                                               | One Cloud Task per reminder.                                                                                                                   |
| `…/payments/{paymentId}`                    | appointmentId, amount (millimes), provider, providerRef, status, events[]                                                                                                                             | Updated only from verified, idempotent gateway webhooks.                                                                                       |
| `…/auditLog/{entryId}`                      | actor (uid / `ai` / `system`), action, target, at, correlationId                                                                                                                                      | Append-only.                                                                                                                                   |
| `processedEvents/{provider}_{eventId}`      | at, expiresAt                                                                                                                                                                                         | Idempotency keys for webhooks; TTL cleanup. Server-only.                                                                                       |

## Cross-cutting rules

**Privacy (Organic Law 2004-63, INPDP).** Store the minimum: phone, name if given, language, consent, appointments with a reason category only (no medical details). Record consent with time and source. Support per-client export and deletion. Cross-border hosting and the LLM API are open legal questions to confirm before real client data (ADR-0003).

**WhatsApp messaging window.** The domain decides whether a message is a free-form `session` message (only inside the customer-service window after the client's last message) or a pre-approved `template` (reminders, deposit links, anything outside the window). The adapter refuses a session message outside the window. Exact rules are checked against Meta's documentation in Phase 2.

**Security.** Deny-by-default Firestore rules with emulator tests for every collection; webhook signatures verified before parsing; idempotent webhook and payment handling; secrets only in Secret Manager; App Check on web clients.

**Observability.** Structured JSON logs (Cloud Logging) with `severity`, `message`, `correlationId`, `businessId`, `conversationId` (when known) and no message bodies or phone numbers in clear. Retries with exponential backoff on Cloud Tasks; failed tasks after the last retry go to a dead-letter record and an alert. A `/health` endpoint reports dependency status.

### First SLOs

| SLO                 | SLI                                                                                  | Target    | Window  |
| ------------------- | ------------------------------------------------------------------------------------ | --------- | ------- |
| Webhook ack latency | Time from request received to 2xx response at the webhook function                   | p95 < 2 s | 28 days |
| Reminder delivery   | Reminders accepted by the channel provider by their due time + 5 min ÷ reminders due | 99 %      | 28 days |

Measured from Cloud Monitoring (request latency, log-based metrics). Alerting and error budgets are set up in Phase 2 (webhook) and Phase 3 (reminders).

## Environments

| Environment | Firebase project                    | Use                                          |
| ----------- | ----------------------------------- | -------------------------------------------- |
| local       | `demo-rdvia` (emulators only)       | `pnpm dev`, tests, CI                        |
| dev         | to create (Phase 1, needs approval) | Integration with real providers in test mode |
| staging     | to create (Phase 1, needs approval) | Release candidate, preview channels          |
| prod        | `rdvia-b824f` today (to confirm)    | Live landing page                            |

Every variable a service needs is documented in a `.env.example` next to it (from Phase 1, when the first service needs one). Secrets never go in `.env` files that are committed.
