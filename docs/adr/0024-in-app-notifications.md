---
status: proposed
date: 2026-12-19
decision-makers: [Rdvia tech lead]
---

# In-app notifications for every action, for the team and super admins

## Context and problem statement

The dashboard's bell listed three things, read live from the business's own data: clients waiting for a reply, bookings the assistant made in the last 24 hours (`createdBy` `ai` or `client`), and the owner's billing reminder. Nothing was stored for it.

On the test site the bell stayed empty. WhatsApp is not connected there, so the assistant books nothing and no client waits for a reply, and a booking made in the dashboard was left out on purpose. The rest of what happens was never in the bell: an account asking for access (ADR-0019), a business created, someone joining a team, a client deleted, an invoice paid, a sign-up on the landing page's waitlist.

The product owner asks for the bell to show every action on the website: account sign-ups, requests to join, new bookings, and the rest.

What do we store, and who reads it, so the bell can show every change without copying clients' or accounts' personal data into another place?

## Decision drivers

- The team sees every booking and every change to the team, whoever made it: the assistant, a colleague, a client paying a deposit, or Rdvia support.
- The owner also sees changes to settings, billing, client data and support access. Staff do not: today they cannot read the audit log either.
- Rdvia's super admins see the platform: accounts asking for access, businesses created or deleted, team joins, payments, what other super admins did to accounts, and waitlist sign-ups.
- A notification is never missing or doubled: written in the same transaction as the change it reports.
- Minimum data (Organic Law 2004-63): no client name, phone number or email address copied into a notification; a deletion of a client or an account leaves nothing behind. Notifications expire.
- No client writes (ADR-0006); the rules decide who reads what.

## Considered options

- **Notification documents written by the functions with the audit entry, and a super admin feed** (chosen).
- Let the bell read the audit log: owners only (staff cannot read it, and it has no audience), no super admin feed, and it holds actions nobody needs to see.
- Keep reading live data and add more sources (members, invitations, invoices, account requests, waitlist): a listener per source, and the waitlist and account requests are closed to clients.
- A Firestore trigger per collection writing notifications afterwards: a second write that can fail or repeat, and the triggers do not know who made the change.

## Decision outcome

Chosen option: "Notification documents written by the functions with the audit entry, and a super admin feed", because every change already goes through `audit()` in the transaction that makes it, with its actor, so one place decides what notifies.

**Business notifications**: `businesses/{businessId}/notifications/{auditEntryId}`.

- `audit()` writes the notification in the same transaction or batch as the audit entry, under the same id, when the action is in `BUSINESS_NOTIFICATIONS` (`packages/shared/src/notifications.ts`).
- Each action has an audience:
  - `team` (every member): bookings (`appointment.create`, `confirmed`, `cancelled`, `completed`, `no_show`, `reschedule`, `deposit_paid`, `hold_expired`), the team (`member.add`, `member.remove`, `member.leave`) and `business.transferOwnership`.
  - `owners`: the business's details, settings and opening hours, onboarding, services, staff, exceptions, invitations, a client's data exported or deleted, refunds and late payments, invoices issued, paid or voided, the plan and trial, and support access opened or closed.
- Left out: plumbing nobody acts on: `client.create` (with a booking), `payment.create`, `invoice.checkout`, `member.setNotifications`, `call.recordingUrl`.
- Fields: `action`, `actor` (as in the audit log), `target`, `audience`, `details`, `at`, `expireAt`. `details` holds ids and values that name no one: for an appointment the service, staff member, start and client id; for an invoice its number.
- Rules: the owner, and a super admin with support access (ADR-0022), read all of a business's notifications. Staff read those whose `audience` is `team`; the dashboard asks for exactly those (`where("audience", "==", "team")`), which needs a composite index (`audience` ascending, `at` descending). Nobody writes from a client.

**Super admin notifications**: `operatorNotifications/{id}`.

- Written by the functions in the same write as the change when there is one:
  - `account.request`, `account.approved` and `account.rejected` (ADR-0019);
  - `business.create`, `member.add` (a join through an invitation) and `invoice.paid` (recorded by a super admin, or confirmed by Flouci);
  - `business.delete`, after the deletion, by the owner or a super admin;
  - the account actions of ADR-0023, written with the `operatorAudit` entry under the same id.
- `waitlist.signup`: written by a new Firestore trigger, `notifyOnWaitlist`, on `waitlist/{signupId}` created. The landing page keeps writing to Firestore directly. The notification's id is derived from the trigger event (`sha256("waitlist:" + event id)`), so a repeated delivery ([at least once](https://firebase.google.com/docs/functions/firestore-events#limitations)) writes the same document.
- Fields: `action`, `actor` (`user` or `operator` with a uid, `system`, `visitor`), `target` (type and id; for the waitlist, a hash, never the WhatsApp number that is the sign-up's id), `business` (id and name, business data, or null), `businessType` (for a waitlist sign-up), `at`, `expireAt`.
- Rules: read by super admins only (the `pa` claim and `platformAdmins/{uid}`, as for support access). Nobody writes from a client.

**Retention.** Both expire 30 days after they are written (`expireAt`, Firestore TTL in `ttl_collection_groups`). A deleted business's notifications are deleted with it.

**Dashboard.** The bell reads, live:

- clients waiting for a reply, as before;
- the business's notifications (the 30 latest, or the team's for staff);
- for a super admin, the 30 latest super admin notifications, inside or outside a business; the Super admin page now has the bell too;
- for the owner, the billing reminder, as before.

Names are read from the records at display time: a client's name from `clients` (one `in` query of at most 30 ids), a colleague's email from `members`, services and staff from the business. A deleted client reads "Client" and a member who left "A team member". The person's own actions are listed ("by you") but never counted as unread. What was seen stays on the device (`localStorage`, per business, or `platform` outside a business). If a source cannot be read, the bell lists what came and says the list may be incomplete.

Push notifications to phones (ADR-0012) do not change: they still cover clients waiting and the assistant's bookings.

### Consequences

- Good, because the bell shows every booking and team change to the whole team, whoever made it, and the rest to the owner, from the same transaction as the change.
- Good, because super admins see sign-ups, access requests and new businesses as they happen, without opening the Firebase console.
- Good, because no name, phone number or email address is copied: deleting a client or an account leaves only ids, and those expire within 30 days.
- Bad, because every notifying action writes one more document (two with the super admin feed), billed as a Firestore write, and the bell keeps up to three more listeners open.
- Bad, because the staff query needs a composite index: until it is deployed, staff see a warning that the list may be incomplete.
- Bad, because an action that does not go through `audit()` does not notify; a new action notifies only once it is added to `BUSINESS_NOTIFICATIONS`.
- Neutral, because what was seen is kept per device, as before: reading the bell on a phone does not clear it on the computer.
- Neutral, because only the 30 latest are listed; older ones stay in the audit log (owners) and `operatorAudit`.

### Confirmation

- `packages/shared/src/notifications.test.ts`: audiences, plumbing left out, the lists.
- `services/functions/test/notifications.test.ts`: a booking by a member (team audience, the same id as the audit entry, no name or phone), a reschedule by the assistant and a cancellation by staff, owner-only actions, a join through an invitation, a business deleted with its notifications (the super admin notifications stay), an access request and its decision once each, a business created, an account blocked by a super admin, the waitlist trigger (idempotent, no number or name, unknown type).
- `services/functions/test/billing.test.ts`: an invoice paid by a super admin notifies the owner and the super admins.
- `infra/tests/tenant.rules.test.mjs`: owners read all, staff only the team's (a query without the filter is refused), outsiders nothing, no client writes; super admin notifications read by super admins only.
- `infra/terraform/tests/plan.tftest.hcl`: both collections have a TTL policy.
- `apps/dashboard/src/home/*.test.ts(x)`: the bell's sources and queries for owners, staff and super admins, the rows, names read from the records, unread counts, the incomplete warning.
