---
status: accepted
date: 2026-12-07
decision-makers: [Rdvia tech lead]
---

# Deposits: slot held until paid, Flouci first, Verify Payment as the source of truth

## Context and problem statement

Some services require a deposit to cut no-shows. A client booking through the assistant must pay online before the slot is theirs, without blocking the slot forever if they never pay. Tunisian clients pay with local cards and wallets. Payment webhooks can be forged, retried or arrive out of order, and money can arrive after a slot was released.

## Decision drivers

- Never confirm a booking on an unverified or wrong-amount payment.
- Idempotent on retried webhooks and tasks.
- Gateway-neutral domain (ADR-0004); adapter built only from the gateway's official documentation.
- Refunds stay with the team (the gateway's dashboard), not automated.

## Considered options

- Gateways: **Flouci** (chosen: public API docs with v2 signed webhooks, test keys on the same host), Konnect, ClicToPay. Others can be added behind `PaymentProvider`.
- Hold expiry: a Cloud Task per hold, or **the same 5-minute sweep as reminders** (chosen: nothing is stranded if an enqueue fails).

## Decision outcome

**Hold.** An AI booking for a service whose deposit is above zero is created `pending_deposit` with `deposit {amountMillimes, holdUntil, paymentId, paidAt}`; `holdUntil` is now + `settings.depositHoldMin` (default 60 min). The slot locks are held as for any booking. Team bookings are confirmed directly; a member confirming a held booking records the deposit as settled outside Rdvia.

**Link.** The agent calls `request_deposit`, which reuses a pending link still open for 2+ minutes, or calls Flouci Generate Payment with the amount in millimes, `webhook_version: 2`, our payment id as `developer_tracking_id` and `session_timeout_secs` = the rest of the hold (refused under 5 minutes). It stores `payments/{paymentId}` and a global index `paymentRefs/{sha256(provider:gatewayId)}` → business and payment, for the webhook.

**Webhook (`flouciWebhook`).** Checks `X-Flouci-Signature` (HMAC-SHA256 with the private key over `t.rawBody`, 300 s tolerance) on the raw body before parsing, stores `paymentEvents/{sha256(event_id)}` with `create()` (a duplicate is acknowledged with 200), enqueues `processPayment` (on failure the event is deleted and 500 returned so Flouci retries) and answers fast. Events expire through a Firestore TTL on `expireAt` (30 days).

**Processing (`processPayment`).** Calls Verify Payment, the source of truth, as Flouci's docs advise. Paid with the expected amount while the appointment is still held → payment `paid`, appointment `confirmed`, the client is told inside the 24-hour window. Paid after the hold was released → `paid_late`, conversation flagged; the owner refunds in Flouci and records it (`payment.markRefunded`). Different amount → nothing confirmed, logged. Failed or expired → recorded, the hold keeps running. Still pending after an announced success → retried (8 attempts, backoff 30–900 s), then dead letter.

**Expiry.** The sweep cancels held appointments past `holdUntil` (collection-group index `status, deposit.holdUntil`), releases their locks, expires the pending payment, cancels reminders and tells the client inside the window.

### Consequences

- Good: a forged or replayed webhook cannot confirm anything; only Verify Payment can.
- Good: a client who never pays costs the business at most the hold duration.
- Bad: late payments need a manual refund in the gateway dashboard (Flouci lists refunds as a separate feature, not used here).
- Not documented by Flouci (as of this ADR): rate limits and idempotency keys for Generate Payment. A retried link request can create a second payment; the reuse rule limits it and only one can confirm the booking.
- Manual: Flouci app keys per environment (`FLOUCI_PUBLIC_KEY`, `FLOUCI_PRIVATE_KEY` in Secret Manager), `PAYMENT_*` URLs per project, TTL policy on `paymentEvents.expireAt`.
