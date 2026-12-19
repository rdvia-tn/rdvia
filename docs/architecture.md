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
    owner["Owner / staff<br/>(browser, mobile app)"]
  end

  subgraph External["External providers"]
    meta["Meta WhatsApp<br/>Cloud API"]
    voice["Meta WhatsApp<br/>Calling API (WebRTC)"]
    pay["Flouci<br/>(payment gateway)"]
    llm["LLM API<br/>(Claude by default)"]
    expo["Expo Push Service<br/>(→ FCM / APNs)"]
  end

  subgraph GCP["Firebase / Google Cloud (europe-west1)"]
    landing["Hosting: landing<br/>(Live)"]
    dash["Hosting: dashboard at /app/<br/>(test deploy, ADR-0016, ADR-0018)"]
    app["Mobile app (Expo)<br/>(Built, not published)"]
    auth["Firebase Auth<br/>(Built)"]
    fn["Cloud Functions 2nd gen<br/>commands, WhatsApp webhook,<br/>agent, payments, sweep (Built)"]
    tasks["Cloud Tasks<br/>inbound messages (Built),<br/>reminders, payments (Built)"]
    fs[("Firestore<br/>(Live: waitlist)")]
    vm["GCE VM: voice worker<br/>Pipecat, STT/TTS (Built)"]
    speech["Google Speech-to-Text<br/>+ Text-to-Speech"]
    gcs[("Cloud Storage<br/>call recordings")]
    sm["Secret Manager"]
    obs["Cloud Logging<br/>+ Monitoring"]
  end

  visitor --> landing
  landing -- "create-only, App Check" --> fs
  owner --> dash
  dash --> auth
  dash -- "rules-scoped reads,<br/>commands via functions" --> fs
  dash --> fn
  owner --> app
  app --> auth
  app -- "rules-scoped reads,<br/>commands via functions" --> fs
  app --> fn
  fn -- "push (needs attention,<br/>AI booking)" --> expo
  expo -.-> app
  client <--> meta
  client <--> voice
  voice <-- "WebRTC audio" --> vm
  meta -- "signed webhook" --> fn
  meta -- "calls webhook" --> fn
  fn -- "connect (signed)" --> vm
  vm -- "pre_accept, accept" --> voice
  vm -- "session, turn, end (signed)" --> fn
  vm <--> speech
  vm -. recordings .-> gcs
  fn -- "send" --> meta
  fn <--> llm
  fn -- "deposit link" --> pay
  pay -- "signed webhook" --> fn
  fn <--> fs
  fn --> tasks
  sched["Cloud Scheduler<br/>sweep every 5 min (Built)"] --> fn
  tasks --> fn
  fn -. secrets .-> sm
  fn -. logs, metrics .-> obs
```

## Repository layout

| Path                           | What                                                                                                                                                                                                                                                                                                   | Status                |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------- |
| `apps/landing`                 | Static waitlist page, EN/FR/AR, vanilla HTML/CSS/JS, no build step                                                                                                                                                                                                                                     | **Live**              |
| `apps/dashboard`               | Owner web app: React + Vite + TS + Tailwind (logical properties, RTL) + i18next                                                                                                                                                                                                                        | **Built** (Phase 1)   |
| `apps/mobile`                  | Owner and staff app: Expo SDK 58 + Expo Router; today's agenda, inbox, handoff replies, push notifications, en/fr/ar RTL (ADR-0012)                                                                                                                                                                    | **Built** (Phase 5)   |
| `services/functions`           | Cloud Functions 2nd gen, Node 24, `europe-west1`: `api`, `health`, `whatsappWebhook`, `processInbound`, `flouciWebhook`, `processPayment`, `sendReminder`, `sweep`, `voiceAgent`, `pushOnAttention`, `pushOnBooking`, `sendPush` (ADR-0005, 0007, 0009-0012); billing commands and invoices (ADR-0015) | **Built** (Phase 1-8) |
| `services/voice`               | Voice worker: Python 3.13, Pipecat, FastAPI; WhatsApp calls over WebRTC, Google STT/TTS, recordings; on a GCE VM (ADR-0011)                                                                                                                                                                            | **Built** (Phase 4)   |
| `packages/shared`              | Domain constants, zod schemas, record shapes, command API                                                                                                                                                                                                                                              | **Built** (Phase 1)   |
| `packages/scheduling`          | Pure TS availability and booking engine, `Africa/Tunis`                                                                                                                                                                                                                                                | **Built** (Phase 1)   |
| `packages/agent`               | Receptionist agent: prompt, 7 tool contracts, tool loop, `LlmProvider` + Claude adapter, evals (ADR-0008)                                                                                                                                                                                              | **Built** (Phase 2)   |
| `packages/channels`            | `ChannelProvider` + WhatsApp Cloud API adapter (signature, webhook parsing incl. calls, send, call actions); `PushProvider` + Expo Push Service adapter                                                                                                                                                | **Built** (Phase 2)   |
| `packages/payments`            | `PaymentProvider` + Flouci adapter (v2 API, signed webhooks) (ADR-0010)                                                                                                                                                                                                                                | **Built** (Phase 3)   |
| `packages/i18n`                | Translations (en, fr, ar) for the dashboard and the mobile app                                                                                                                                                                                                                                         | **Built** (Phase 1)   |
| `infra`                        | Firestore rules + tests, indexes, emulator config script, waitlist export, WhatsApp number linking, smoke tests; `infra/terraform`: monitoring, SLOs, alerts, Firestore PITR, backups and TTL (ADR-0013)                                                                                               | **Live**              |
| `firebase.json`, `.firebaserc` | Firebase CLI config (repo root, see ADR-0003)                                                                                                                                                                                                                                                          | **Live**              |

Dependency direction: `apps/*` and `services/*` depend on `packages/*`; `packages/scheduling`, `packages/agent` and `packages/shared` never import Firebase or vendor SDKs (ADR-0004). Vendor SDKs live only in adapter folders.

## Inbound WhatsApp message (Built, Phase 2)

```mermaid
sequenceDiagram
  autonumber
  participant M as Meta Cloud API
  participant W as whatsappWebhook
  participant F as Firestore
  participant Q as Cloud Tasks
  participant P as processInbound
  participant L as LLM (Claude)
  participant D as Booking domain

  M->>W: POST webhook (X-Hub-Signature-256)
  W->>W: verify HMAC on the raw body (401 if invalid)
  W->>F: whatsappNumbers/{phoneNumberId} → businessId
  W->>F: create webhookEvents/{sha256(wamid)} (exists → duplicate, skip)
  W->>F: store message in its conversation (24h window anchor, unread)
  W->>Q: enqueue {eventId}, 2 s delay (debounce)
  W-->>M: 200 (target p95 < 2 s; 500 → Meta retries, all steps idempotent)
  Q->>P: deliver task (5 attempts, backoff 10-300 s)
  P->>F: newest message? mode ai? phone known?
  P->>L: instructions + business context + turn context + last 20 messages
  L-->>P: tool call, e.g. check_availability
  P->>D: validated call (business and client from the conversation)
  D->>F: read / transaction (slot locks)
  P->>L: tool result
  L-->>P: reply text (or handoff)
  P->>F: messages/r_{eventId} pending
  P->>M: send text (inside the window)
  P->>F: status sent + providerMessages index; event done
  M->>W: status webhooks (delivered, read, failed) → forward-only update
```

On the last attempt a failure writes `deadLetters/{id}` (ids only) and flags the conversation for the team. Decisions: ADR-0007 (pipeline), ADR-0008 (agent). The LLM never writes to Firestore: each tool validates its input with zod and calls the same domain functions the dashboard uses.

## WhatsApp call (Built, Phase 4)

```mermaid
sequenceDiagram
  autonumber
  participant M as Meta Calling API
  participant W as whatsappWebhook
  participant F as Firestore
  participant V as Voice worker (VM)
  participant A as voiceAgent

  M->>W: calls webhook "connect" (SDP offer, signed)
  W->>F: calls/{id} ringing, voiceCalls/{id} (once per event)
  alt voice off, no worker, or worker full/down
    W->>M: reject → call rejected, conversation flagged "missed call"
  else
    W->>V: POST /v1/calls/connect (HMAC)
    V->>A: session (language, greeting, recording)
    V->>M: pre_accept (SDP answer), WebRTC connects, accept
    V->>A: answered → calls/{id} answered
    loop each utterance (VAD → STT)
      V->>A: turn {seq, text}
      A->>F: agent tools on the booking domain, messages in the conversation
      A-->>V: reply text (or handoff)
      V-->>M: TTS audio
    end
    V->>A: end (reason) → completed / missed
    V->>F: recording upload (only if the business records calls)
  end
  M->>W: calls webhook "terminate" → duration, status
```

The worker carries audio only: each turn runs the same agent and tools as chat in `voiceAgent`, so the LLM never touches Firestore and `businessId` comes from the stored call, not from the worker. Requests between the functions and the worker are signed both ways with `VOICE_SHARED_SECRET`. Deploy steps: [voice-deploy.md](voice-deploy.md). Decision: ADR-0011.

## Push notification (Built, Phase 5)

```mermaid
sequenceDiagram
  autonumber
  participant F as Firestore
  participant T as pushOnAttention / pushOnBooking
  participant Q as sendPush (Cloud Tasks)
  participant E as Expo Push Service
  participant P as Phones (Rdvia app)
  participant S as sweep

  F->>T: conversation turns needsAttention, or the assistant books
  T->>F: pushEvents/{sha256(event)} created once (ids, no client data)
  T->>Q: task id = push id
  Q->>F: members who want this kind → their pushDevices
  Q->>E: up to 100 messages per request, in each device's language
  E-->>Q: one ticket per message (DeviceNotRegistered → device deleted)
  Q->>F: pushTickets, sentTo (a retry skips them)
  E->>P: FCM / APNs
  S->>E: receipts for tickets older than 15 min
  S->>F: delete tickets; delete devices Expo reports gone
```

Push texts name the reason or the day, time and service, never the client. Tapping a push opens the conversation or the appointment in the app. Decision: ADR-0012.

## Data model

Tenant data lives under `businesses/{businessId}/…`, so the tenant is part of every document path. Security rules let members of a business read its documents; all writes go through the `api` function, which checks the caller's role in the `members` document and writes an audit entry. Server code receives `businessId` from the verified command (checked against the caller's membership) or, from Phase 2, the verified webhook route, never from LLM output. The zod schemas and record types in `packages/shared` and `infra/firestore.rules` are the source of truth; decisions are in ADR-0006.

| Collection (path)                            | Key fields                                                                                                                                                                                                                                                                 | Status / notes                                                                                                                                                                                                 |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `waitlist/{e164}`                            | whatsapp, business_type, business_name, email, consent, language, page, referrer, utm_*, created_at                                                                                                                                                                        | **Live.** Create-only from the landing page; see [`apps/landing/README.md`](../apps/landing/README.md).                                                                                                        |
| `businesses/{businessId}`                    | name, type (`clinic` \| `dentist` \| `salon` \| `garage` \| `gym`), defaultLanguage, phone, timezone (`Africa/Tunis`), openingHours (ISO weekday → intervals), settings (slotStepMin, minNoticeMin, maxDaysAhead, reminderOffsetsMin, depositHoldMin), onboarded, ownerUid | **Built.** `whatsapp: {phoneNumberId, displayPhone}` once linked (Phase 2). `subscription: {plan, trialEndsAt, paidThrough, coveredUntil, openInvoiceId, invoiceCount}`, server-written (Phase 8, ADR-0015).   |
| `…/members/{uid}`                            | role (`owner` \| `staff`), email, notifications `{attention, bookings}`                                                                                                                                                                                                    | **Built.** Source of truth for roles; mirrored to the `r` custom claim for rules. Missing notification preferences mean on (ADR-0012).                                                                         |
| `…/services/{serviceId}`                     | name (per language), durationMin, bufferMin, priceMillimes, deposit (none / fixed / percent), active                                                                                                                                                                       | **Built.** Money as integer millimes (1 TND = 1000 millimes).                                                                                                                                                  |
| `…/staff/{staffId}`                          | name, serviceIds, hours (own weekly hours or null = opening hours, always capped by them), active                                                                                                                                                                          | **Built.** Bookable resources (people, chairs, rooms).                                                                                                                                                         |
| `…/exceptions/{exceptionId}`                 | label, from, to (local dates), closed, intervals                                                                                                                                                                                                                           | **Built** (API, agenda and editor on the hours page). Holidays, Ramadan hours.                                                                                                                                 |
| `…/clients/{clientId}`                       | name, phone (E.164), preferredLanguage, consent `{whatsapp: {granted, at, source}}`, stats `{completed, noShows}`                                                                                                                                                          | **Built.** No medical details. Export and delete per client (deletion anonymises appointments and payments, deletes reminders).                                                                                |
| `…/appointments/{appointmentId}`             | clientId, clientName, serviceId, staffId, startAt, endAt, blockedUntil (UTC), status (`pending_deposit` \| `confirmed` \| `cancelled` \| `completed` \| `no_show`), reasonCategory, channel, createdBy, lockIds, deposit (amountMillimes, holdUntil, paymentId, paidAt)    | **Built.** `reasonCategory` is a fixed list per vertical, never free text. `deposit` only on held AI bookings (ADR-0010).                                                                                      |
| `…/slotLocks/{staffId}_{yyyyMMddHHmm}`       | appointmentId, staffId, createdAt                                                                                                                                                                                                                                          | **Built.** Server only. One per staff member and 5-minute unit (UTC), created in the booking transaction so overlapping bookings conflict; deleted when the appointment stops being active.                    |
| `…/auditLog/{entryId}`                       | actor (member uid / operator uid / `ai` / `system`), action, target, correlationId, at, expireAt                                                                                                                                                                           | **Built.** Append-only, written by the functions; owners can read. TTL 12 months.                                                                                                                              |
| `…/notifications/{auditEntryId}`             | action, actor, target, audience (`team` \| `owners`), details (serviceId, staffId, startAt, clientId, invoiceNumber), at, expireAt                                                                                                                                         | **Built.** Written by `audit()` with the audit entry (same id) for the actions in `BUSINESS_NOTIFICATIONS`. Owners read all, staff the `team` ones. Ids only. TTL 30 days (ADR-0024).                          |
| `…/conversations/{conversationId}`           | channel, clientPhone, clientUserId, profileName, clientId, mode (`ai` \| `human`), needsAttention, handoffReason, lastInboundAt, lastInboundMessageId, lastMessage*, unreadCount                                                                                           | **Built.** `lastInboundAt` anchors the 24-hour window; one conversation per phone number (or WhatsApp user id).                                                                                                |
| `…/conversations/{id}/messages/{messageId}`  | direction, sender (`client` \| `ai` \| `member` \| `operator` \| `system`), kind (`text` \| `template` \| `unsupported`), text, status, error, expireAt                                                                                                                    | **Built.** Inbound id = webhook event id; AI reply id = `r_{eventId}`. Deleted after 90 days (TTL policy).                                                                                                     |
| `…/conversationKeys/{sha256}`                | conversationId                                                                                                                                                                                                                                                             | **Built.** Server only: hashed phone / user id → conversation.                                                                                                                                                 |
| `…/invitations/{invitationId}`               | role (`staff`), email, tokenHash, status, expiresAt                                                                                                                                                                                                                        | **Built.** Owners read; the token is only in the link (URL fragment), never stored.                                                                                                                            |
| `…/reminders/{appointmentId}_{offsetMin}`    | appointmentId, offsetMin, dueAt, status (`scheduled` \| `queued` \| `sent` \| `skipped` \| `failed` \| `cancelled`), skipReason, messageId, attempts                                                                                                                       | **Built.** Planned at booking and on move; dispatched by the sweep, sent as an approved template (ADR-0009).                                                                                                   |
| `…/payments/{paymentId}`                     | appointmentId, clientId, amountMillimes, provider, providerPaymentId, status (`pending` \| `paid` \| `failed` \| `expired` \| `paid_late` \| `refunded`), method, link, expiresAt, paidAt                                                                                  | **Built.** Status changes only from Verify Payment (ADR-0010).                                                                                                                                                 |
| `…/calls/{sha256(whatsapp:callId)}`          | conversationId, clientId, status (`ringing` \| `answered` \| `completed` \| `missed` \| `rejected`), rejectReason, endReason, language, turns, recorded, recordingPath, startedAt, answeredAt, endedAt, durationSec, expireAt                                              | **Built.** Members read, server writes. Spoken turns are stored as messages in the caller's conversation. Recordings are fetched through owner-only signed URLs. TTL 90 days (ADR-0011).                       |
| `…/invoices/{invoiceId}`                     | number, plan, amountMillimes, currency, periodStart, periodEnd, status (`open` \| `paid` \| `void`), dueAt, issuedAt, paidAt, payment {method, reference, recordedBy}, voidedAt                                                                                            | **Built** (Phase 8). Owners read, server writes. Issued by the sweep, paid or voided by Rdvia operators (ADR-0015).                                                                                            |
| `…/supportAccess/{uid}`                      | openedAt, expireAt                                                                                                                                                                                                                                                         | **Built.** Server only. A Rdvia operator opened this business: until `expireAt` (60 minutes) the rules let them read it and the `api` function runs its commands for them (ADR-0022). TTL removes leftovers.   |
| `whatsappNumbers/{phoneNumberId}`            | businessId, displayPhone                                                                                                                                                                                                                                                   | **Built.** Server only. Routes webhooks to a business.                                                                                                                                                         |
| `webhookEvents/{sha256(provider id)}`        | businessId, message, status (`queued` \| `done` \| `dead`), expireAt                                                                                                                                                                                                       | **Built.** Server only. Idempotency for inbound messages; TTL 90 days.                                                                                                                                         |
| `providerMessages/{sha256(provider id)}`     | businessId, conversationId, messageId, expireAt                                                                                                                                                                                                                            | **Built.** Server only. Maps delivery statuses to stored messages.                                                                                                                                             |
| `paymentRefs/{sha256(provider:id)}`          | businessId, paymentId                                                                                                                                                                                                                                                      | **Built.** Server only. Gateway payment id → tenant payment.                                                                                                                                                   |
| `paymentEvents/{sha256(event id)}`           | provider, providerEventId, providerPaymentId, announced, status, expireAt                                                                                                                                                                                                  | **Built.** Server only. Webhook idempotency; TTL 30 days.                                                                                                                                                      |
| `voiceCalls/{sha256(whatsapp:callId)}`       | businessId, phoneNumberId, conversationId, providerCallId, events, expireAt                                                                                                                                                                                                | **Built.** Server only. Call → business for the voice worker endpoints; webhook idempotency per event.                                                                                                         |
| `voiceNonces/{sha256(v1)}`                   | expireAt                                                                                                                                                                                                                                                                   | **Built.** Server only. Signatures already accepted by `voiceAgent`: a replay inside the timestamp window is refused. TTL 10 minutes.                                                                          |
| `pushDevices/{sha256(expo:token)}`           | uid, token, platform (`ios` \| `android`), language, createdAt, updatedAt                                                                                                                                                                                                  | **Built.** Server only. One per phone; belongs to the member signed in last; deleted on sign-out or when Expo reports it gone.                                                                                 |
| `pushEvents/{sha256(push:event)}`            | businessId, content (ids only), data, status (`queued` \| `sent` \| `skipped` \| `dead`), sentTo, expireAt                                                                                                                                                                 | **Built.** Server only. Created once per trigger event (idempotency); TTL 7 days.                                                                                                                              |
| `pushTickets/{ticketId}`                     | deviceId, checkAfter, expireAt                                                                                                                                                                                                                                             | **Built.** Server only. Expo tickets waiting for their receipt; TTL 24 hours.                                                                                                                                  |
| `deadLetters/{id}`                           | queue, payload (ids), error, attempts, correlationId, createdAt, expireAt                                                                                                                                                                                                  | **Built.** Server only. Tasks that failed their last attempt; logged as `dead letter` (alert). TTL 30 days.                                                                                                    |
| `rateLimits/{uid}_{bucket}_{windowStartSec}` | uid, bucket, count, windowStart, expireAt                                                                                                                                                                                                                                  | **Built.** Server only. Per-user fixed-window counters of the `api` callable (ADR-0013); TTL window + 1 hour.                                                                                                  |
| `operatorNotifications/{id}`                 | action, actor (`user` \| `operator` uid, `system`, `visitor`), target, business (id, name), businessType, at, expireAt                                                                                                                                                     | **Built.** Super admins read, server writes: account requests and decisions, businesses created, joined, paid for or deleted, account actions, waitlist sign-ups (`notifyOnWaitlist`). TTL 30 days (ADR-0024). |
| `platformAdmins/{uid}`                       | email, createdAt                                                                                                                                                                                                                                                           | **Built** (Phase 8). Server only. Rdvia operators: billing (ADR-0015), account approval (ADR-0019), support access (ADR-0022).                                                                                 |

## Deposit payment (Built, Phase 3)

```mermaid
sequenceDiagram
  autonumber
  participant A as Agent (processInbound)
  participant D as Deposits domain
  participant G as Flouci
  participant W as flouciWebhook
  participant Q as Cloud Tasks
  participant P as processPayment
  participant S as sweep (every 5 min)

  A->>D: create_booking → pending_deposit, holdUntil
  A->>D: request_deposit
  D->>G: Generate Payment (amount, timeout = rest of hold, webhook v2)
  D-->>A: link → sent to the client in the window
  G->>W: payment.succeeded (X-Flouci-Signature)
  W->>W: verify HMAC on the raw body, store event once by event_id
  W->>Q: enqueue processPayment
  Q->>P: deliver
  P->>G: Verify Payment (source of truth)
  P->>D: paid in time → confirmed + notice; after release → paid_late, flagged
  S->>D: holds past holdUntil → cancelled, locks released, link expired
```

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

The agent tools call the same domain functions with `businessId` and the client taken from the conversation.

## Account lifecycle (Built, Phase 7)

Three `api` commands, each requiring a sign-in less than 5 minutes old (ID token `auth_time`; clients reauthenticate with the password first) and rate-limited to 5 per hour (ADR-0014):

| Command                      | Who        | Effect                                                                                                                                                                                                |
| ---------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `business.transferOwnership` | owner      | a staff member becomes owner and the owner becomes staff (one transaction, audit entry), claims updated                                                                                               |
| `business.delete`            | owner      | after typing the business name: number routing, recordings, root collections that reference the business, then `businesses/{id}` recursively; every member's claims cleared, other members signed out |
| `account.delete`             | any member | refused while the caller owns a business; removes memberships (audit `member.leave`), push devices and the Auth user                                                                                  |

The dashboard's Account page and the mobile app's settings call them. Onboarding a pilot business: [docs/runbooks/pilot-onboarding.md](runbooks/pilot-onboarding.md).

## Billing (Built, Phase 8)

Plans, trial and status rules live in `@rdvia/shared` `billing.ts` (pure); the functions enforce them, the dashboard explains them (ADR-0015).

```mermaid
stateDiagram-v2
  [*] --> trialing: business.create (14 days)
  trialing --> active: paid (online or recorded)
  trialing --> past_due: trial ends unpaid
  active --> past_due: paid period ends
  past_due --> active: paid (online or recorded)
  past_due --> suspended: 7-day grace period ends
  suspended --> active: paid (period starts that day)
```

- The status is derived from `trialEndsAt` and `paidThrough`, never stored.
- The `sweep` issues the next invoice 7 days before the trial or paid period ends.
- Businesses pay online through Flouci (`billing.payOnline`, confirmed by the same verified webhook flow as deposits, ADR-0010), or by bank transfer, cash or cheque, which a Rdvia operator (`platformAdmins/{uid}`, `pa` claim) records from the dashboard's `/operator` page.

| Command                 | Who      | Effect                                                                 |
| ----------------------- | -------- | ---------------------------------------------------------------------- |
| `billing.selectPlan`    | owner    | change plan now; reprices the open invoice                             |
| `billing.payOnline`     | owner    | Flouci checkout for the open invoice; paid once Flouci verifies it     |
| `billing.get`           | operator | a business's subscription and last 24 invoices                         |
| `billing.recordPayment` | operator | invoice paid; `paidThrough` moves to the end of the period it pays for |
| `billing.voidInvoice`   | operator | cancel an open invoice; the sweep issues a new one                     |
| `billing.extendTrial`   | operator | add 1–90 days to the trial                                             |

When suspended, the AI doesn't reply: messages are flagged `ai_paused` and calls are rejected. Plans gate voice calls, deposits and team size. Reminders keep going.

## Support access (Built, ADR-0022)

Rdvia operators see every business and account on the `/operator` page, and can open a business for an hour to help its team.

| Command                   | Who      | Effect                                                                                                     |
| ------------------------- | -------- | ---------------------------------------------------------------------------------------------------------- |
| `operator.listBusinesses` | operator | every business (at most 200): name, type, language, phone, owner's email, members, plan and billing status |
| `operator.updateBusiness` | operator | the business's name, type, main language and phone, without opening it; audit entry `business.update`      |
| `operator.listUsers`      | operator | accounts from Firebase Auth, 100 per page, with the businesses they belong to                              |
| `support.open`            | operator | `supportAccess/{uid}` for 60 minutes, audit entry `support.open`; opening again starts it over             |
| `support.close`           | operator | deletes it, audit entry `support.close`                                                                    |

Super admins also manage accounts (ADR-0023): `operator.deleteAccount` (fresh sign-in; refused while the account owns a business), `operator.setAccountDisabled` (block or unblock; blocking revokes refresh tokens) `operator.setPlatformAdmin` (the `platformAdmins` document and `pa` claim), `operator.setPassword` (fresh sign-in; sets the password through the Admin SDK and revokes refresh tokens) and `operator.sendPasswordReset` (fresh sign-in; records it and returns the address, then the dashboard calls `sendPasswordResetEmail`). Never on their own account, never blocking, deleting or changing the password of another super admin. Each of these, and a business deleted by a super admin, is recorded in the server-only `operatorAudit` collection (ids only, 12 months).

While a business is open, the rules let the operator read what its owner reads, and the `api` function runs its commands for them, the owner's included (deleting the business, handing it over, inviting: ADR-0023), except `member.setNotifications`. Both check three things on every request: the `pa` claim, `platformAdmins/{uid}`, and an unexpired `supportAccess/{uid}`; revoking the operator role ends the access at once. What the operator does is recorded as `operator` (audit entries, `createdBy` of appointments, `sender` of messages). The dashboard shows a "Support access" banner with **Leave** on every page.

## In-app notifications (Built, ADR-0024)

The dashboard's bell lists what happened, live. `audit()` writes a notification in the same transaction as the audit entry, under the same id, when the action is in `BUSINESS_NOTIFICATIONS` (`packages/shared/src/notifications.ts`): bookings and team changes for the whole team, settings, billing, client data and support access for the owner. Super admins also get `operatorNotifications`: account requests and decisions, businesses created, joined, paid for or deleted, other super admins' account actions, and landing-page waitlist sign-ups (the `notifyOnWaitlist` Firestore trigger). Both hold ids only (and a business's name); the dashboard reads clients' names and members' emails from the records. Both expire after 30 days. Push to phones is unchanged (ADR-0012).

## Cross-cutting rules

**Privacy (Organic Law 2004-63, INPDP).** Store the minimum: phone, name if given, language, consent, appointments with a reason category only (no medical details). Record consent with time and source. Support per-client export and deletion. Cross-border hosting and the LLM API are open legal questions to confirm before real client data (ADR-0003).

**WhatsApp messaging window.** `serviceWindow` and `canSend` in `@rdvia/shared` decide whether free text is allowed (within 24 hours of the client's last message) or only a pre-approved template (reminders, ADR-0009). Deposit links and payment notices are sent only inside the window (ADR-0010). The functions check before calling the provider; the adapter only transports. See ADR-0007.

**Security.** Deny-by-default Firestore rules with emulator tests for every collection; webhook signatures verified before parsing; idempotent webhook and payment handling; secrets only in Secret Manager; App Check on web clients; per-user rate limit on the `api` callable; CSP on the dashboard; dependency audit and Dependabot in CI (ADR-0013). Processing register: [docs/privacy/processing-register.md](privacy/processing-register.md).

**Observability.** Structured JSON logs (Cloud Logging) with `severity`, `message`, `correlationId`, `businessId`, `conversationId` (when known) and no message bodies or phone numbers in clear. Retries with exponential backoff on Cloud Tasks; failed tasks after the last retry go to a dead-letter record and an alert. A `/health` endpoint reports dependency status.

### First SLOs

| SLO                 | SLI                                                                    | Target    | Window  |
| ------------------- | ---------------------------------------------------------------------- | --------- | ------- |
| Webhook ack latency | Time from request received to 2xx response at the webhook function     | p95 < 2 s | 28 days |
| Reminder delivery   | Reminders accepted by WhatsApp by due time + 5 min ÷ all due reminders | 99 %      | 28 days |

Built in Phase 6 as Terraform (`infra/terraform`, ADR-0013):

- the latency SLO is a `distribution_cut` on Cloud Run's `request_latencies` for the `whatsappwebhook` service, at 2000 ms (95% of requests);
- the delivery SLO is a ratio of the log-based counters `rdvia/reminders_on_time` (good) and `rdvia/reminders_not_on_time` (bad: refused, dead-lettered, missed by the dispatcher, or sent more than 5 minutes late; Phase 7);
- each SLO has burn-rate alerts: fast at 14.4× over 1 h, slow at 6× over 6 h.

Timeliness is decided in code (`reminderTimeliness`, `REMINDER_ON_TIME_MS` in `@rdvia/shared`): the `reminder sent` log carries `timeliness` and `lateMs`, and a reminder the dispatcher finds more than 30 minutes late is skipped and logged as `reminder missed`. Alerts and what to do: [docs/runbooks/alerts.md](runbooks/alerts.md). Restore: [docs/runbooks/restore.md](runbooks/restore.md).

## Environments

| Environment | Firebase project              | Use                                                                                                                                                                           |
| ----------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| local       | `demo-rdvia` (emulators only) | `pnpm dev`, tests, CI                                                                                                                                                         |
| dev         | to create (needs approval)    | Integration with real providers in test mode                                                                                                                                  |
| staging     | to create (you, on Blaze)     | Every merge to `main` deploys here, then smoke tests (`deploy.yml`)                                                                                                           |
| prod        | `rdvia-b824f`                 | Live landing page; platform by manual promotion from `main` after staging (`deploy.yml`). Until staging exists, also the team's test environment for the dashboard (ADR-0016) |

Every variable a service needs is documented in a `.env.example` next to it: `apps/dashboard/.env.example`, `services/functions/.env.example` (parameters) and `services/functions/.secret.local.example` (secret names, dev placeholders). Local development uses `apps/dashboard/.env.emulator` and the functions' dev placeholders (demo project, no real keys). Production secrets live in Secret Manager; secrets never go in committed files.
