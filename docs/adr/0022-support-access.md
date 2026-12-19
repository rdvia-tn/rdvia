---
status: proposed
date: 2026-12-18
decision-makers: [Rdvia tech lead]
---

# Support access: operators see every business and account, and open a business for an hour

> Amended by [ADR-0023](0023-super-admin-controls.md): with support access a super admin also deletes the business, hands it over and invites people; only `member.setNotifications` stays blocked. Super admins also delete, block and unblock accounts and give or take away the super admin role.

## Context and problem statement

Rdvia operators (ADR-0015) approve new accounts, record payments and extend trials. They cannot see which businesses and accounts exist: to work on a business's billing they need its id from the Firestore console. They also cannot see what an owner sees, so helping an owner who is stuck means asking for screenshots or reading the database with a project-wide console role, which leaves no trace in Rdvia.

ADR-0015 kept operators out of tenant data on purpose: "operators aren't members and the rules don't open tenant data to them". The product owner now asks that operators ("super admins") have full access: see every organization and every user, and work inside any business.

How do operators get that access without making every operator session a standing copy of every client's phone number and messages?

## Decision drivers

- Operators can list all businesses and accounts, and can do for a business what its owner can do.
- A business's clients, appointments and messages are personal data that Rdvia processes for the business (Law 2004-63, processing register). Access by Rdvia staff must be limited to when it is needed and leave a record the business can read.
- A stolen or forgotten operator session should expose as little as possible.
- Taking the operator role away ends the access at once.
- No second way to change data: operators go through the same `api` commands, validation and audit as owners (ADR-0005, ADR-0006).
- The owner keeps what is theirs alone: closing the business, handing it to someone else, and choosing who joins its team.

## Considered options

- **Support access: an operator opens a business for an hour, recorded in its audit log** (chosen).
- Standing access: the rules and the `api` function treat an operator as an owner of every business, always.
- Add the operator as a member (owner or staff) of the business they help.
- Read-only access to every business.
- Keep ADR-0015 as it is and use the Firebase console for support.

## Decision outcome

Chosen option: "Support access", because it gives operators everything the request asks for, while each look into a business's client data is a deliberate, time-limited and recorded act instead of a permanent state.

**Lists** (operator commands, `PLATFORM_ADMIN_COMMANDS`):

- `operator.listBusinesses`: every business, newest first (at most 200, with a `truncated` flag): name, type, creation date, owner's email, number of members, plan and billing status. No client data.
- `operator.listUsers`: every account, 100 per page: email, name, sign-in methods, creation and last sign-in dates, disabled, operator or not, and the businesses it belongs to with its role (from the account's `r` claim). Read from Firebase Auth at that moment ([list all users](https://firebase.google.com/docs/auth/admin/manage-users#list_all_users)); nothing is stored again.

**Opening a business:**

- `support.open` writes `businesses/{businessId}/supportAccess/{uid}` with `openedAt` and `expireAt` (now + 60 minutes, `SUPPORT_ACCESS_MINUTES`) and an audit entry `support.open` in that business. Opening again starts the hour over. Limited to 30 per hour per operator.
- `support.close` deletes the document and writes `support.close`. The dashboard calls it when the operator clicks **Leave**. Closing twice changes nothing.
- A Firestore TTL policy on `expireAt` removes documents nobody closed. Access ends at `expireAt` whether or not the document is still there: both checks compare the time.

**While it is open:**

- **Reads.** The security rules let the operator read what the business's owner reads. The condition is: the `pa` claim, and a `platformAdmins/{uid}` document, and a `supportAccess/{uid}` document of that business whose `expireAt` is in the future. `supportAccess` itself cannot be read or written from a client.
- **Commands.** The `api` dispatcher runs a business's commands for the operator as it would for the owner, after the same three checks on the server. Four commands stay with the business's own people (`SUPPORT_BLOCKED_COMMANDS`): `business.transferOwnership`, `business.delete`, `invitation.create` and `member.setNotifications`. Inviting is blocked because the operator would get the link and could join the team with it, keeping access after the hour and after losing the operator role. Invitations hold only a hash of their token, so links created by the owner stay out of reach.
- **Trace.** Every audit entry carries `actor: {type: "operator", uid}`. Appointments booked and messages sent by an operator say so (`createdBy` and `sender` of type `operator`); the inbox shows such a message as sent by Rdvia support. Logs carry `support: true`.
- **Bookings** made by an operator take no deposit hold, like a member's.

**Dashboard.** The Operator page lists businesses (**Open**, **Billing**) and accounts (search, **Show more**). **Open** asks for confirmation, then shows the business as its owner sees it, under a banner on every page: "Support access: you are working in … as Rdvia support, until …" with **Leave**. Five minutes before the end the banner warns and offers **Stay one more hour**, which runs `support.open` again (WCAG 2.2.1 Timing Adjustable). When the access ends by itself (the hour is over, or the business can no longer be read), the dashboard goes to the Operator page and says which business and why, instead of switching silently to the operator's own business. The dashboard keeps the session in the tab only (`sessionStorage`). Closing the tab without **Leave** makes the dashboard forget the session, but the access on the server runs to its hour.

**Revoking.** `platform-admin revoke` deletes `platformAdmins/{uid}`. Rules and functions both read that document on every request, so open support access stops working at once.

**Also in this change.** The per-user rate limiter (ADR-0013) now counts a call with one atomic increment and reads the counter back, instead of a read-then-write transaction. The Operator page sends three commands at once; with the transaction they waited on each other's document lock for seconds ([transaction data contention](https://firebase.google.com/docs/firestore/transaction-data-contention)). The budget still cannot be exceeded; refused calls are now counted too.

### Consequences

- Good, because operators find every business and account without the Firebase console, and can fix a business's set-up, agenda or team the way its owner would.
- Good, because an operator session reads no client data until a business is opened, and then only the businesses it opened, each for an hour.
- Good, because every opening and every change is in the business's audit log, by operator uid, for 12 months.
- Good, because revoking the operator role ends the access at once, with no token refresh to wait for.
- Bad, because this reverses a privacy position of ADR-0015: Rdvia staff can now read clients' names, phone numbers and messages. It must be in the terms offered to businesses and reviewed with counsel (processing register, open question 7).
- Bad, because the owner is not told and the dashboard has no screen for the audit log yet: the record exists, but an owner sees it only if Rdvia shows it to them.
- Bad, because nothing asks the operator why they open a business, and no second person approves it. The limit is 30 openings per hour.
- Bad, because a live listener opened before `expireAt` may keep receiving changes after it: Firestore's documentation does not say when a time-based rule is checked again on an open listener, and we did not measure it. New reads and every command are refused after the hour, and the dashboard closes the session itself.
- Bad, because operators see every account's email in one list. It is the same data as Firebase console → Authentication, now inside Rdvia.
- Neutral, because opening a business does not close one opened before: an operator can have several open at once, at most 30 openings an hour. The dashboard shows one.
- Neutral, because the businesses list stops at 200 and has no search: enough for the pilot.
- Neutral, because the mobile app has no support mode.

### Confirmation

- `services/functions/test/support.test.ts`: lists for operators only; opening needs an existing business and writes the audit entry; commands run as `operator` while open and are refused before opening, after leaving, after the hour, in another business and after the role is revoked; the four blocked commands.
- `services/functions/test/messaging.test.ts`: a reply sent with support access is recorded as Rdvia support.
- `packages/shared/src/schemas.test.ts`, `payments.test.ts`: the four commands' shapes; no deposit hold for an operator's booking.
- `infra/tests/tenant.rules.test.mjs`, "support access (ADR-0022)": reads allowed only with the claim, the `platformAdmins` document and an unexpired access document for that business; nobody reads or writes `supportAccess`.
- `services/functions/test/api.test.ts`: commands sent at the same moment are each counted once and never exceed the budget.
- `apps/dashboard/src/business/BusinessProvider.test.tsx`: the session belongs to one account and one tab, ends at the hour or at once when the business can no longer be read, and the Operator page is told why.
- `apps/dashboard/src/operator/*.test.tsx`, `billing/OperatorPage.test.tsx`, `Layout.test.tsx`, `account/AccountPage.test.tsx`, `logic.test.ts`: the lists, opening and leaving, the warning and one more hour, the end notice, focus after **Billing**, and what is hidden in support mode.
- `infra/terraform/tests/plan.tftest.hcl`: `supportAccess` has a TTL policy.

## Pros and cons of the options

### Standing access

- Good, because it is the simplest reading of "full access": no opening, no banner.
- Bad, because every operator session, including a stolen one, can read and change every business at any time.
- Bad, because there is no record of which business an operator looked at: reads are not audited, so the opening is the only trace available.

### Add the operator as a member

- Good, because it needs no new rule: membership already gives access.
- Bad, because the operator appears in the business's team, counts against the plan's team size, and receives its notifications.
- Bad, because roles live in the `r` claim, limited to 1000 bytes ([custom claims](https://firebase.google.com/docs/auth/admin/custom-claims)): an operator could hold only a handful of businesses, and leaving one needs a token refresh.

### Read-only access

- Good, because an operator could not change a business by mistake.
- Bad, because most support requests need a change (opening hours, a service, a stuck appointment), which would go back to the Firestore console with no validation and no audit entry.

### Firebase console only

- Good, because nothing is built and ADR-0015 stays as it is.
- Bad, because console roles are project-wide, always on, and bypass Rdvia's validation and audit log.

## More information

- Amends ADR-0015 (operators and tenant data) and builds on ADR-0006 (tenancy), ADR-0013 (rate limits, TTL) and ADR-0019 (the Operator page).
- Operator runbook: `docs/runbooks/billing-payments.md`, section 7.
- Follow-ups: show owners when Rdvia support opened their business (a notice and a screen for the audit log); ask for a reason when opening; search and paging in the businesses list; an admin role inside a business is a separate decision.
- [Firestore security rules: `exists()` and `get()`](https://firebase.google.com/docs/firestore/security/rules-conditions#access_other_documents), [Firestore TTL](https://firebase.google.com/docs/firestore/ttl).
