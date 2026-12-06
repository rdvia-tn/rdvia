# Rdvia architecture

Rdvia is an AI receptionist for small businesses in Tunisia (first verticals: dentists and beauty salons). It answers WhatsApp messages and, later, phone calls, books appointments, sends reminders, collects deposits and reduces no-shows. Clients write in Tunisian Arabic (Derja), Modern Standard Arabic, French and English, often mixed.

This document is the target design. Each section says what exists today and what is planned; decisions and trade-offs are in [`docs/adr/`](adr/).

| Status      | Meaning                                                       |
| ----------- | ------------------------------------------------------------- |
| **Live**    | Deployed today                                                |
| **Built**   | Implemented and tested locally on the emulators, not deployed |
| **Phase N** | Planned for that phase (one PR per phase)                     |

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
    dash["Hosting: dashboard<br/>(Built, not deployed)"]
    auth["Firebase Auth<br/>(Built)"]
    fn["Cloud Functions 2nd gen<br/>domain commands (Built),<br/>webhooks, agent (Phase 2-3)"]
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

| Path                           | What                                                                                          | Status                                  |
| ------------------------------ | --------------------------------------------------------------------------------------------- | --------------------------------------- |
| `apps/landing`                 | Static waitlist page, EN/FR/AR, vanilla HTML/CSS/JS, no build step                            | **Live**                                |
| `apps/dashboard`               | Owner web app: React + Vite + TS + Tailwind (logical properties, RTL) + i18next               | **Built** (Phase 1)                     |
| `apps/mobile`                  | Expo app: push notifications, today's agenda, handoff replies                                 | Phase 5                                 |
| `services/functions`           | Cloud Functions 2nd gen, Node 24, `europe-west1`: `api` command callable, `health` (ADR-0005) | **Built** (Phase 1); webhooks Phase 2-3 |
| `packages/shared`              | Domain constants, zod schemas, record shapes, command API                                     | **Built** (Phase 1)                     |
| `packages/scheduling`          | Pure TS availability and booking engine, `Africa/Tunis`                                       | **Built** (Phase 1)                     |
| `packages/agent`               | LLM orchestration: prompts, tool definitions, guardrails, eval fixtures                       | Phase 2                                 |
| `packages/channels`            | `ChannelProvider` + adapters (WhatsApp first, voice later)                                    | Phase 2                                 |
| `packages/payments`            | `PaymentProvider` + adapters (a Tunisian gateway first)                                       | Phase 3                                 |
| `packages/i18n`                | Translations (en, fr, ar) for the dashboard; later the agent's fixed messages                 | **Built** (Phase 1)                     |
| `infra`                        | Firestore rules + tests, indexes, emulator config script, waitlist export                     | **Live**                                |
| `firebase.json`, `.firebaserc` | Firebase CLI config (repo root, see ADR-0003)                                                 | **Live**                                |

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

## Data model

Tenant data lives under `businesses/{businessId}/…`, so the tenant is part of every document path. Security rules let members of a business read its documents; all writes go through the `api` function, which checks the caller's role in the `members` document and writes an audit entry. Server code receives `businessId` from the verified command (checked against the caller's membership) or, from Phase 2, the verified webhook route, never from LLM output. The zod schemas and record types in `packages/shared` and `infra/firestore.rules` are the source of truth; decisions are in ADR-0006.

| Collection (path)                           | Key fields                                                                                                                                                                                                                             | Status / notes                                                                                                                                                                              |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `waitlist/{e164}`                           | whatsapp, business_type, business_name, email, consent, language, page, referrer, utm_*, created_at                                                                                                                                    | **Live.** Create-only from the landing page; see [`apps/landing/README.md`](../apps/landing/README.md).                                                                                     |
| `businesses/{businessId}`                   | name, type (`clinic` \| `dentist` \| `salon` \| `garage` \| `gym`), defaultLanguage, phone, timezone (`Africa/Tunis`), openingHours (ISO weekday → intervals), settings (slotStepMin, minNoticeMin, maxDaysAhead), onboarded, ownerUid | **Built.** WhatsApp number id and plan arrive in Phase 2.                                                                                                                                   |
| `…/members/{uid}`                           | role (`owner` \| `staff`), email                                                                                                                                                                                                       | **Built.** Source of truth for roles; mirrored to the `r` custom claim for rules.                                                                                                           |
| `…/services/{serviceId}`                    | name (per language), durationMin, bufferMin, priceMillimes, deposit (none / fixed / percent), active                                                                                                                                   | **Built.** Money as integer millimes (1 TND = 1000 millimes).                                                                                                                               |
| `…/staff/{staffId}`                         | name, serviceIds, hours (own weekly hours or null = opening hours, always capped by them), active                                                                                                                                      | **Built.** Bookable resources (people, chairs, rooms).                                                                                                                                      |
| `…/exceptions/{exceptionId}`                | label, from, to (local dates), closed, intervals                                                                                                                                                                                       | **Built** (API and agenda; no editing screen yet). Holidays, Ramadan hours.                                                                                                                 |
| `…/clients/{clientId}`                      | name, phone (E.164), preferredLanguage, consent `{whatsapp: {granted, at, source}}`                                                                                                                                                    | **Built.** No medical details. Export and delete per client (deletion anonymises appointments).                                                                                             |
| `…/appointments/{appointmentId}`            | clientId, clientName, serviceId, staffId, startAt, endAt, blockedUntil (UTC), status (`pending_deposit` \| `confirmed` \| `cancelled` \| `completed` \| `no_show`), reasonCategory, channel, createdBy, lockIds                        | **Built.** `reasonCategory` is a fixed list per vertical, never free text.                                                                                                                  |
| `…/slotLocks/{staffId}_{yyyyMMddHHmm}`      | appointmentId, staffId, createdAt                                                                                                                                                                                                      | **Built.** Server only. One per staff member and 5-minute unit (UTC), created in the booking transaction so overlapping bookings conflict; deleted when the appointment stops being active. |
| `…/auditLog/{entryId}`                      | actor (member uid / `ai` / `system`), action, target, correlationId, at                                                                                                                                                                | **Built.** Append-only, written by the functions; owners can read.                                                                                                                          |
| `…/conversations/{conversationId}`          | clientId, channel, lastInboundAt, state (`ai` \| `handoff` \| `closed`), language                                                                                                                                                      | Phase 2. `lastInboundAt` drives the WhatsApp customer-service window.                                                                                                                       |
| `…/conversations/{id}/messages/{messageId}` | direction, author (`client` \| `ai` \| `staff`), kind (`session` \| `template`), text / template ref, providerMessageId, status                                                                                                        | Phase 2.                                                                                                                                                                                    |
| `…/reminders/{reminderId}`                  | appointmentId, offset (24 h, 2 h), template, taskName, status, attempts                                                                                                                                                                | Phase 3. One Cloud Task per reminder.                                                                                                                                                       |
| `…/payments/{paymentId}`                    | appointmentId, amount (millimes), provider, providerRef, status, events[]                                                                                                                                                              | Phase 3. Updated only from verified, idempotent gateway webhooks.                                                                                                                           |
| `processedEvents/{provider}_{eventId}`      | at, expiresAt                                                                                                                                                                                                                          | Phase 2. Idempotency keys for webhooks; TTL cleanup. Server-only.                                                                                                                           |

## Dashboard command flow (Phase 1)

```mermaid
sequenceDiagram
  autonumber
  participant D as Dashboard
  participant A as Firebase Auth
  participant C as api callable
  participant S as @rdvia/scheduling
  participant F as Firestore

  D->>A: sign in (email/password), ID token with r claim
  D->>F: live reads under businesses/{id} (rules: member of the business)
  D->>D: validate command with the shared zod schema
  D->>C: { type: "appointment.create", businessId, … }
  C->>C: zod validation, role from members/{uid}
  C->>F: load schedule (hours, exceptions, staff, bookings of the day)
  C->>S: checkBooking (hours, buffers, overlaps, policy)
  C->>F: transaction: slot locks + client + appointment + audit
  C-->>D: { appointmentId } or HttpsError (details.code, correlationId)
  F-->>D: snapshot updates the agenda
```

The agent tools (Phase 2) call the same commands with `businessId` injected from the server context.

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

| Environment | Firebase project              | Use                                                      |
| ----------- | ----------------------------- | -------------------------------------------------------- |
| local       | `demo-rdvia` (emulators only) | `pnpm dev`, tests, CI                                    |
| dev         | to create (needs approval)    | Integration with real providers in test mode             |
| staging     | to create (needs approval)    | Release candidate, preview channels                      |
| prod        | `rdvia-b824f`                 | Live landing page; dashboard and functions once deployed |

Every variable a service needs is documented in a `.env.example` next to it (today: `apps/dashboard/.env.example`; the functions read none yet). Local development uses `apps/dashboard/.env.emulator` (demo project, no real keys). Secrets never go in `.env` files that are committed.
