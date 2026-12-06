---
status: accepted
date: 2026-12-06
decision-makers: [Rdvia tech lead]
---

# Data model, tenant isolation and double-booking guard

## Context and problem statement

Phase 1 stores the first tenant data: businesses, members, services, staff, opening hours and exceptions, clients and appointments. Many businesses share one Firestore database. How do we isolate tenants, decide who may read and write what, prevent double bookings without relational constraints, and keep personal data to the minimum the law requires?

## Decision drivers

- A bug in one layer must not leak another business's data (defence in depth).
- The dashboard needs live reads (agenda) with low latency.
- Two bookings for the same staff member and time must never both succeed, even when the dashboard and, later, the WhatsApp agent book at the same moment.
- Organic Law 2004-63 / INPDP: minimal data, no medical details, consent, per-client export and deletion.
- Money must not suffer floating-point errors.

## Decision outcome

**Path-scoped tenancy.** Every tenant document lives under `businesses/{businessId}/…` (`members`, `services`, `staff`, `exceptions`, `clients`, `appointments`, `slotLocks`, `auditLog`). Opening hours are a field of the business document (one read for the schedule); exceptions are date ranges (`from`, `to`, closed or special intervals) so a holiday or Ramadan hours is one document.

**Roles: members document is the source of truth, custom claim is a cache.** `members/{uid}` holds the role (`owner` | `staff`). The functions mirror it into the Auth custom claim `r: { [businessId]: role }`, which security rules read without a document lookup. Server code always re-reads the members document. Claims are capped at 1000 bytes by Firebase ([custom claims docs](https://firebase.google.com/docs/auth/admin/custom-claims)), so one account owns at most 5 businesses for now. The client refreshes its ID token after a role change.

**Reads through rules, writes through functions.** `infra/firestore.rules` lets members of a business read its documents (owners only for `auditLog`), denies listing businesses, and denies every client write under `businesses/`. All writes go through the `api` callable (ADR-0005), which validates with the shared zod schemas, checks the role and audits. `businessId` comes from the verified command and is checked against the caller's membership; agent tools (Phase 2) will take it from the server context, never from the model. Every collection has emulator rules tests (member, other tenant, forged claim, anonymous, writes).

**Double-booking guard: slot locks in the booking transaction.** `@rdvia/scheduling` (pure) checks opening hours, exceptions, staff hours, buffers and existing bookings. The functions then run a Firestore transaction that reads the lock documents for the booking's range and creates them with the appointment: one document per staff member and 5-minute unit, id `{staffId}_{yyyyMMddHHmm}` in UTC (independent of timezone and DST). An overlapping concurrent booking finds an existing lock and fails with `slot_unavailable`. Cancelling, completing or marking a no-show deletes the locks. Lock documents are server-only. Start times, durations and buffers are multiples of 5 minutes for this reason.

**Money in integer millimes** (1 TND = 1000 millimes), shown with three decimals in the UI.

**Privacy by design.**

- Clients: name, E.164 phone, preferred language, WhatsApp consent with time and source. Nothing else.
- Appointments carry a `reasonCategory` from a fixed list per business type (for dentists: checkup, cleaning, treatment, orthodontics, emergency, other), never free text.
- `client.export` returns a client's data and appointments. `client.delete` removes the client and anonymises their appointments (`clientId: "deleted"`, `clientName: null`) so the agenda history stays consistent.
- The appointment stores a denormalised `clientName` for the agenda; deletion clears it.

### Consequences

- Good, because tenant isolation is enforced twice (rules and server code), and the path makes cross-tenant queries impossible from the client.
- Good, because the agenda reads are plain live queries with no fan-out.
- Good, because the lock scheme is tested with two concurrent bookings on the emulator.
- Bad, because a role change reaches the rules only after the user's token refreshes (up to one hour unless the client forces it). Removing a member must also revoke their refresh tokens (Phase 2, staff invitations).
- Bad, because a long appointment creates many lock documents: a 4-hour service with a 30-minute buffer writes 54 locks, the maximum (8 hours + 2-hour buffer) 120. Check the transaction limits in the [Firestore quotas](https://firebase.google.com/docs/firestore/quotas) before raising those maximums.
- Bad, because the denormalised `clientName` must be kept in sync if clients can be renamed (not possible yet).
- Neutral: services already carry a deposit rule, but Phase 1 bookings are created `confirmed`; `pending_deposit` and payment links arrive with the payment gateway (Phase 3).

### Confirmation

- `infra/tests/tenant.rules.test.mjs` covers every collection; `services/functions/test/api.test.ts` covers authorisation, validation, booking rules, the concurrent booking, status transitions, export and deletion.
- Schema changes update `packages/shared`, `infra/firestore.rules` and their tests in the same commit (CLAUDE.md).

## Pros and cons of the options

### Top-level collections with a `businessId` field

- Good, because cross-tenant analytics are easier.
- Bad, because every rule and query must remember the filter; one missing `where` leaks data.

### Roles only in custom claims

- Good, because no members read on the server.
- Bad, because claims are not queryable, are size-limited, and lag behind changes; the server would trust a cache.

### Client writes guarded by rules

- Good, because no function cold start on writes.
- Bad, because rules cannot express the booking checks (opening hours, overlaps, transactions across locks) or write an audit log, and validation would be duplicated in rules.

### Overlap check by querying appointments in the transaction

- Good, because no lock documents.
- Bad, because correctness would rest on how Firestore isolates query results inside transactions, which differs between client and server SDKs. A conflict on a deterministic document id is explicit, works with any SDK and is easy to test.
