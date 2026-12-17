---
status: accepted
date: 2026-12-16
decision-makers: [Rdvia tech lead]
---

# Operator approval of new accounts

## Context and problem statement

Anyone with the dashboard's address can create an account and set up a business. Each business starts a free trial (ADR-0015) and can connect WhatsApp and the AI receptionist, which cost Rdvia money. Before the pilot, Rdvia wants to choose who gets in: a Rdvia operator should accept each new account before it can do anything.

Where should the check live, what does a new account see while it waits, and what do operators need to decide?

## Decision drivers

- A new account must not create a business, even by calling the `api` function directly.
- The person waiting should know where they stand without asking, and get in as soon as they are approved.
- Store no new personal data: Firebase Auth already holds the email.
- No new console step for operators: they already have the Operator page (ADR-0015).
- Existing owners and invited team members keep working as today.

## Considered options

- **An approval request per account, checked by `business.create`** (chosen).
- A custom claim set by operators (for example `approved: true`), checked by the rules and the functions.
- Firebase Auth blocking functions (`beforeUserCreated`), which refuse the account at sign-up.
- Invitation-only sign-up, with no public sign-up form.

## Decision outcome

Chosen option: "An approval request per account, checked by `business.create`", because it closes the one door that matters (creating a business) on the server, needs no paid Auth tier and no new personal data, and gives operators a list to work through.

- **Request.** A signed-in user with no business and no request calls `account.requestAccess`. It creates `accountRequests/{uid}` as `pending` with the time it was asked. It is idempotent: a second call, or a call from a rejected account, keeps the existing status.
- **Check.** `business.create` refuses with `account_not_approved` unless the request is `approved`, the account already owns a business (it was created before this check), or the caller is an operator. Nothing else changes: an account with no business has no other command to run, apart from accepting an invitation and deleting itself.
- **Invitations.** Joining a business through an invitation needs no approval: the owner who invited the person vouches for them. Such a member still needs approval to create a business of their own.
- **Operators.** Two operator commands (`PLATFORM_ADMIN_COMMANDS`): `accountRequest.list` returns the pending requests, oldest first, with each account's email and sign-in methods read from Firebase Auth at that moment; `accountRequest.decide` approves or rejects. A decision can be changed later through the same command. The Operator page lists the requests with **Approve** and **Reject**; rejecting asks for confirmation.
- **What the user sees.** Instead of the set-up, "Your account is waiting for approval". The dashboard follows the user's own request document live, so the set-up opens by itself when an operator approves. A rejected account reads that it was not approved and can delete itself from the Account page.
- **Rules.** A user may `get` their own `accountRequests/{uid}`; nobody may list the collection or write to it from a client, so nobody approves themselves. Operators read requests only through the `api` function.
- **Data.** The request holds a status, two times and the deciding operator's uid. It is deleted with the account (`account.delete`).

### Consequences

- Good, because the check is on the server and covered by tests: calling the `api` function directly does not get around it.
- Good, because no new personal data is stored: the operator sees the email from Firebase Auth when listing.
- Good, because existing owners, operators and invited team members are not affected.
- Bad, because new owners wait for a person. Operators have no notification of new requests yet; they check the Operator page.
- Bad, because the dashboard does not verify a password account's email: the operator judges from the address alone, or asks owners to use Google sign-in.
- Bad, because an approved request stays approved until the account is deleted: an operator who changes their mind about an account that already created a business has to deal with that business separately.
- Neutral, because a changed decision has no button yet; the command accepts it.

### Confirmation

- `services/functions/test/approval.test.ts`: refused until approved, idempotent requests, rejected stays rejected, operators only, deleted accounts left out of the list, owners and operators count as approved, the request goes with the account.
- `infra/tests/tenant.rules.test.mjs`: a user reads only their own request; nobody lists or writes.
- `apps/dashboard/src/account/ApprovalGate.test.tsx`, `apps/dashboard/src/billing/AccountRequests.test.tsx`, `apps/dashboard/src/App.operator.test.tsx`: the screens and where the check applies.

## Pros and cons of the options

### A custom claim set by operators

- Good, because the rules could check it without a read.
- Bad, because a claim reaches the client only after a token refresh: the waiting page could not open by itself.
- Bad, because the operator still needs a list of who is waiting, which a claim does not give.

### Firebase Auth blocking functions

- Good, because a refused person never gets an account.
- Bad, because blocking functions need the project upgraded to Firebase Authentication with Identity Platform ([docs](https://firebase.google.com/docs/auth/extend-with-blocking-functions), "Before you begin"), and they refuse sign-up outright instead of letting the person ask.

### Invitation-only sign-up

- Good, because nobody gets in without a link.
- Bad, because Rdvia would have to create every owner's account by hand, and prospects from the landing page could not sign up.

## More information

- Operator runbook: `docs/runbooks/billing-payments.md`, section 6.
- Builds on ADR-0015 (operators, `platformAdmins`). Follow-ups: a notification to operators when someone asks, and a way to find a decided request.
