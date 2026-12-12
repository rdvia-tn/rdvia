---
status: accepted
date: 2026-12-12
decision-makers: [Rdvia tech lead]
---

# Billing: plans, free trial, prepaid monthly invoices paid manually, AI paused when unpaid

## Context and problem statement

Phases 1 to 7 built the product, but Rdvia can't charge businesses: there is no plan, no trial and no invoice. The data model said "Plan arrives later". Before charging the first pilot businesses we need:

- plans that differ in what they include;
- a free trial so a business can try Rdvia before paying;
- a way to get paid;
- a clear rule for what happens when a business doesn't pay.

Many small Tunisian businesses pay suppliers by bank transfer, cash or cheque. The deposit gateway (Flouci, ADR-0010) takes one-off payments from clients; it isn't set up as a subscription billing tool.

## Decision drivers

- Charge the first businesses without new payment infrastructure or a new processor.
- One place for the plan rules, shared by the functions and the apps (ADR-0004: pure domain code).
- An unpaid business keeps its data and its dashboard. Only the automation it pays for stops.
- Money records can't be written by clients. Only Rdvia staff record payments, and every change is audited.
- No double charging and no free days from paying late.

## Considered options

**How businesses pay**

- **Manual payments recorded by a Rdvia operator** (chosen). The business pays by bank transfer, cash or cheque, and an operator records it in Rdvia.
- Flouci payment links per invoice. This fits the existing adapter, but it adds a second webhook flow and merchant terms for Rdvia's own revenue. It can be added later as another way to settle the same invoices.
- A card subscription processor. Card recurring billing for Tunisian businesses is uncommon, and none was evaluated.

**Who records payments**

- **Operator commands in the `api` callable, checked against `platformAdmins/{uid}`** (chosen). The same validation, audit log and tests as every other command.
- An operator script writing Firestore directly, like `link-whatsapp-number.mjs`. That puts money logic outside the tested domain code, with no audit entry.

**What is enforced**

- **Status derived from dates, enforced where it matters** (chosen). Nothing stores "suspended", so nothing can go stale. The AI reply path, the call path, the booking deposit rule and invitations each check the business's entitlements.
- A cached status updated by the sweep. That adds a moving part, and a missed sweep would leave a business wrongly paused or wrongly active.

## Decision outcome

**Plans** (`PLANS` in `@rdvia/shared` `billing.ts`; the prices are placeholders until the business sets them):

| Plan     | Price / month | Voice calls | Deposits | Users | Assistant conversations / month |
| -------- | ------------- | ----------- | -------- | ----- | ------------------------------- |
| starter  | 49 TND        | no          | no       | 2     | 300 (shown, not enforced yet)   |
| pro      | 99 TND        | yes         | yes      | 5     | 1000                            |
| business | 199 TND       | yes         | yes      | 15    | 3000                            |

**Subscription** (`businesses/{id}.subscription`, server-written): `plan`, `trialEndsAt`, `paidThrough`, `coveredUntil` (= max of the two, for the sweep's query), `openInvoiceId` and `invoiceCount`. A new business gets a **14-day trial** (`TRIAL_DAYS`) on `pro`, with the features of `business`.

**Status** (`subscriptionStatus`, pure):

- `trialing` before `trialEndsAt`;
- `active` before `coveredUntil`;
- `past_due` for `GRACE_DAYS` (7) after that;
- then `suspended`.

A business created before billing has no subscription. It is treated as on a trial that started when it was created.

**Invoices** (`businesses/{id}/invoices/{invoiceId}`, owners read, server writes):

- The `sweep` (every 5 minutes) issues the next invoice `INVOICE_LEAD_DAYS` (7) before `coveredUntil`, at most one open at a time. It finds the businesses with the composite index `subscription.openInvoiceId`, `subscription.coveredUntil`. The transaction checks `openInvoiceId`, so a retried or overlapping sweep issues it once.
- Invoices are numbered per business (1, 2, …).
- `billing.selectPlan` (owner) changes the plan now and reprices the open invoice. A paid period isn't prorated.

**Payments** (`billing.recordPayment`, operator):

- The paid period is fixed when the payment is recorded (`nextPeriod`). It follows on from `coveredUntil` when paid early or during the grace period, so late payers get no free days. It starts on the payment day once the business was suspended.
- `paidThrough` moves to the end of the period, the invoice becomes `paid` with its method and reference (transfer or cheque number, never card data), and the next invoice comes 7 days before the new end.
- `billing.voidInvoice` cancels an open invoice, and the sweep issues a new one at the current plan. `billing.extendTrial` (1–90 days) is for pilots and goodwill.
- `billing.get` lets operators read a business's billing, because operators aren't members and the rules don't open tenant data to them.

**Enforcement:**

- **Suspended:** inbound messages get no automatic reply. The conversation is flagged `ai_paused` for the team, and the mode is left as it was, so the AI resumes once paid. Calls are rejected (`ai_paused`).
- **Plan features:** calls are rejected on a plan without voice (`plan_excludes_voice`). AI bookings on a plan without deposits are confirmed without a hold.
- **Team size:** `invitation.create` refuses (`plan_limit`) when members plus pending invitations reach the plan's limit.
- **Reminders keep going:** they protect appointments already booked.

**Operators:**

- An operator is listed in `platformAdmins/{uid}`, which the server checks. The same script also sets the `pa` custom claim, which only shows the dashboard's `/operator` page.
- Both are granted or revoked with `pnpm --filter @rdvia/infra platform-admin -- grant|revoke <email>`.
- Audit entries carry `actor: {type: "operator", uid}`.

**Apps:** the dashboard has a Plan & billing page for owners (status, plans, how to pay, invoices) and a banner on every page:

- in the last 3 days of the trial;
- while past due, with the date the assistant stops;
- once suspended.

The mobile app shows the new handoff and call reasons through the shared texts. It has no billing screen yet.

### Consequences

- Good: Rdvia can charge pilots with no new processor, and every payment is audited in the business's log.
- Good: one pure module holds the rules. The functions enforce it and the dashboard explains it.
- Good: an unpaid business loses only the automation. Its data, dashboard and reminders stay.
- Bad: an operator must record each payment by hand, and nobody is notified when a payment is due except through the dashboard banner.
- Bad: deleting a business (ADR-0014) deletes its invoices too. If Rdvia's own accounting must keep them, they need to be copied elsewhere first. That needs an accountant's answer (privacy register, open question 6).
- Neutral: these invoices are payment requests. Whether they must also be tax invoices (VAT, fiscal stamp, tax registration number) is for an accountant. Until then, issue tax documents outside Rdvia.

## Follow-ups

- Count assistant conversations per month and enforce `aiConversationsPerMonth`.
- Email or push the owner when an invoice is issued, when the business goes past due and when it is suspended.
- Pay an invoice online through Flouci (an invoice payment link, settled by the existing verified webhook flow).
- A billing screen in the mobile app.
- Set the real prices, and have an accountant review the invoice contents and retention.
- An operator view of every business's billing status (part of an admin console).

## More information

- [Firebase: custom claims](https://firebase.google.com/docs/auth/admin/custom-claims) (1000-byte limit; reach the client on the next token refresh)
- [Firestore: aggregation queries (`count()`)](https://firebase.google.com/docs/firestore/query-data/aggregation-queries)
- [Firestore: index overview (composite indexes)](https://firebase.google.com/docs/firestore/query-data/index-overview)
- Related: ADR-0004 (provider interfaces), ADR-0005 (command API), ADR-0006 (tenancy), ADR-0010 (deposits), ADR-0011 (voice), ADR-0014 (account lifecycle)
