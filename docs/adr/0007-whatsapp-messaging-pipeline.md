---
status: accepted
date: 2026-12-06
decision-makers: [Rdvia tech lead]
---

# WhatsApp messaging pipeline: webhook, task queue, idempotency and the 24-hour window

## Context and problem statement

Phase 2 connects Rdvia to clients over the WhatsApp Cloud API. Meta calls a webhook for every inbound message and delivery status, retries failed deliveries for up to 7 days and can deliver the same update more than once ([webhooks docs](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview)). Answering takes seconds (an LLM turn with tool calls) and can fail (model or Graph API outage). Free-form messages are only allowed within 24 hours of the client's last message ([customer service window](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages)). How do we receive, store, answer and track messages reliably, once, and within the rules?

## Decision drivers

- Acknowledge webhooks fast (SLO: p95 < 2 s) and never lose a message.
- A client gets one answer per message even when Meta or Cloud Tasks deliver twice.
- Failures are retried with backoff, then surfaced to the team, never dropped silently.
- No phone numbers or message bodies in logs, ids or task payloads.
- The 24-hour rule lives in the domain (`@rdvia/shared`), not in the adapter.

## Considered options

1. Answer inside the webhook request.
2. Webhook stores and enqueues; a Cloud Tasks function answers (chosen).
3. Firestore trigger on a stored message.

Option 1 holds Meta's request for the whole LLM turn and turns any slow turn into a Meta retry. Option 3 has at-least-once delivery without per-task retry configuration, rate limits or a natural place for dead letters. Cloud Tasks (via `onTaskDispatched`) gives retry policy, backoff, concurrency limits and a delivery count ([Firebase task functions](https://firebase.google.com/docs/functions/task-functions)).

## Decision outcome

**Webhook (`whatsappWebhook`, public HTTPS).** `GET` answers Meta's subscription check with the verify token. `POST` verifies `X-Hub-Signature-256` (HMAC-SHA256 of the raw body with the app secret, constant-time compare) before parsing. For each inbound message it:

1. resolves the business from `whatsappNumbers/{phoneNumberId}` (server-only routing, written by `infra/scripts/link-whatsapp-number.mjs`), never from payload content;
2. creates `webhookEvents/{sha256(wamid)}` with `create()`; an existing document means a duplicate and is skipped;
3. stores the message in its conversation (`conversationKeys/{sha256(phone)}` → conversation, message id = event id);
4. enqueues `processInbound({eventId})` with a 2-second delay.

If step 3 or 4 fails the event is deleted and the webhook answers 500, so Meta's retry redoes everything (each step is idempotent). Delivery statuses are applied inline through `providerMessages/{sha256(wamid)}`; a status only moves forward (`sent → delivered → read`, `failed` final) because statuses arrive out of order.

**Task (`processInbound`, Cloud Tasks).** Retry config: 5 attempts, backoff 10 s to 300 s, 20 concurrent dispatches, 300 s timeout. The task:

- skips events that are no longer `queued`;
- **debounces**: answers only if this event is still the conversation's `lastInboundMessageId` (a client sending three short messages gets one answer, which sees all three);
- stays silent in `human` mode;
- hands off non-text messages (`unsupported_message`) and clients known only by WhatsApp user id (`no_phone_number`): sending to a business-scoped user id is not confirmed in the docs we checked;
- records the reply as `messages/r_{eventId}` (`pending`) **before** sending: a retry finds it and resends the same text without running the agent again;
- marks the event `done`. On the last attempt a failure writes `deadLetters/{id}` (ids only), marks the event `dead` and flags the conversation (`needsAttention`, reason `error`).

**24-hour window in the domain.** `serviceWindow(lastInboundAt, now)` and `canSend(content, window)` in `@rdvia/shared` decide whether free text is allowed; the dashboard reply command checks them before calling the provider, and the dashboard explains it in the UI. Agent replies are always inside the window (they answer a fresh message). Templates (reminders, Phase 3) pass `canSend` outside the window. A provider `131047` (re-engagement) error is still mapped to `windowClosed` as a safety net.

**Handoff.** `conversations.mode` is `ai` or `human`. The AI hands off by tool call or on refusal, step limit or error; a member taking over or replying sets `human`; "hand back" sets `ai`. `needsAttention` + `handoffReason` drive the inbox filter.

**Retention.** Messages, webhook events and provider indexes carry `expireAt` (90 days). Deletion relies on a Firestore TTL policy, which is a manual project setting ([TTL docs](https://firebase.google.com/docs/firestore/ttl)).

### Consequences

- Good: Meta always gets a fast answer; duplicates at every layer are harmless; failures end in a visible dead letter and a flagged conversation.
- Good: no message content in logs, task payloads or ids (ids are hashes of provider ids).
- Bad: one extra Firestore transaction in the webhook per message (well under the 2 s budget in the emulator smoke test).
- Bad: a client switching from phone number to username-only identity starts a new conversation.
- Neutral: Cloud Tasks has no native dead-letter queue; the last-attempt check (`retryCount + 1 >= maxAttempts`) implements it. If the function times out on its last attempt, no dead letter is written; the event stays `queued` and can be found by query.

## More information

- Signature and payload handling: `packages/channels/src/adapters/whatsapp-cloud/`.
- Pipeline: `services/functions/src/messaging/`; tests: `services/functions/test/messaging.test.ts`.
- Not verified against Meta yet (no app connected): the Graph API version (`WHATSAPP_GRAPH_VERSION`, default `v26.0`) and sending to user-id-only contacts.
