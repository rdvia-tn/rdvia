---
status: accepted
date: 2026-12-09
decision-makers: [Rdvia tech lead]
---

# Pilot launch: account lifecycle, reminder timeliness, deploys on WIF, onboarding kit

## Context and problem statement

Phases 1 to 6 built the product and its production readiness. Before the first pilot businesses are onboarded, four gaps remain:

- **Account lifecycle.** Owners and staff can't delete their accounts themselves, and a business can't be closed or handed over. The privacy register listed self-service deletion as open question 4. App stores also expect in-app account deletion for apps that create accounts.
- **The reminder SLO counted only failures.** A reminder sent hours late counted as good, and so did one the dispatcher never picked up.
- **Firebase deploys used a long-lived JSON key.** ADR-0013 left moving them to workload identity federation (WIF) as a follow-up.
- **Onboarding a business was tribal knowledge.** The steps were scattered in `infra/README.md`. Template texts were only in the README, and there was no check that a business is set up before going live.

## Decision drivers

- No new infrastructure for a handful of pilot businesses: reuse the `api` callable, the log-based metrics and the existing scripts.
- Destructive actions need the person's intent: a recent sign-in and an explicit confirmation.
- Privacy (Law 2004-63): deletion must actually delete, and it must be tested.
- No long-lived keys where an alternative exists.
- Meta's details are checked against its docs. Anything unconfirmed stays a manual, documented step.

## Considered options

**Account and business deletion**

- **New `api` commands, deleting synchronously** (chosen): `business.transferOwnership`, `business.delete` and `account.delete`.
- Delete a business asynchronously through a task queue. This is sturdier for large businesses, but adds a queue, a status document and a UI for "deletion in progress". A pilot business holds little data and a callable runs for minutes, so it isn't needed yet.
- The Firebase "Delete User Data" extension. It doesn't know Rdvia's business-scoped collections, the routing documents or the Storage recordings.

**Proof of intent**

- **The ID token's `auth_time` is under 5 minutes old** (chosen, `RECENT_SIGN_IN_MS`), plus a typed confirmation of the business name for `business.delete`. Clients reauthenticate with the password and refresh the token first.
- Email confirmation links: more flows to build and test, for no extra safety over a fresh password check.

**Reminder timeliness**

- **Decide it in code, count it from logs** (chosen). The `reminder sent` log carries `timeliness` and `lateMs` (`reminderTimeliness`, `REMINDER_ON_TIME_MS` = 5 min). The dispatcher logs `reminder missed` for a reminder it skips as too late. Terraform counts `rdvia/reminders_on_time` (good) against `rdvia/reminders_not_on_time` (bad).
- Compute lateness in a log filter. Cloud Logging filters can't compare two fields, and the rule would live away from its tests.

**Firebase deploys**

- **WIF with `google-github-actions/auth@v3` for `deploy.yml`, `terraform.yml` and `voice-image.yml`** (chosen). firebase-tools reads the external-account credentials file that the action writes (`GOOGLE_APPLICATION_CREDENTIALS`).
- Keep the JSON key. It's long-lived and has to be rotated by hand.
- The landing workflows use `FirebaseExtended/action-hosting-deploy`, which requires `firebaseServiceAccount` as a JSON key. They keep it until the action supports WIF or the landing deploys through firebase-tools directly (follow-up).

**Onboarding**

- **A runbook, template definitions in the repo, and two scripts** (chosen):
  - `whatsapp-templates` checks template status at Meta and submits only templates that are missing (`--submit --yes`);
  - `pilot-readiness` is a read-only check of one business.
- Automate the number setup at Meta (verification, registration, webhook subscription). It's one-off per business, interactive (SMS codes, PIN), and the per-WABA subscription endpoint wasn't confirmed against Meta's docs.

## Decision outcome

**Commands** (`@rdvia/shared`; rate limit 5 per hour each; recent sign-in required):

- `business.transferOwnership` (owner).
  - Checks: the target is a staff member of the business and is under the limit on owned businesses.
  - One transaction swaps the two roles and `ownerUid`, and writes an audit entry. Custom claims are then updated.
- `business.delete` (owner; the business name must match, trimmed and case-insensitive).
  - Deletes the `whatsappNumbers` route first, so no new message lands mid-deletion.
  - Deletes the call recordings in Storage and the root collections that reference the business (`paymentRefs`, `voiceCalls`, `webhookEvents`, `providerMessages`, `pushEvents`).
  - Runs `recursiveDelete` on `businesses/{id}`.
  - Removes the business from every member's claims and revokes the other members' refresh tokens.
  - Queued tasks for the business find nothing and end, or are dead-lettered.
- `account.delete` (any member). Refused while the caller owns a business: they transfer it or delete it first. Otherwise it:
  - removes the caller's memberships;
  - clears their email on accepted invitations;
  - writes a `member.leave` audit entry per business;
  - deletes their push devices and their Auth user.

**UI.** In the dashboard, an Account page (every member) with transfer, delete-business and delete-account cards, each asking for the password. In the mobile app, "Delete my account" in settings and on the no-business screen.

**SLO.** Reminder delivery counts a reminder as good when WhatsApp accepted it by due time + 5 minutes. `reminder missed` and late sends count as bad. The log-contract test and `terraform test` pin the log strings the metrics match.

**CI.** `deploy.yml` authenticates with `GCP_WIF_PROVIDER` + `GCP_DEPLOY_SA` (GitHub variables, not secrets) and has `id-token: write`. Terraform and the voice image do the same with their own service accounts. The key secrets for those workflows can be deleted once a deploy has run on WIF (ask first: it's a GitHub settings change).

**Pilot kit.**

- `infra/whatsapp/templates.json`: the `appointment_reminder` texts in fr, ar and en. A test checks the parameter order against the reminder task.
- `infra/scripts/whatsapp-templates.mjs` and `infra/scripts/pilot-readiness.mjs`, both read-only by default. The Meta token travels only in the Authorization header and is never printed.
- `docs/runbooks/pilot-onboarding.md`: the runbook.

### Consequences

- Good: owners, staff and businesses can leave without an operator, which answers privacy open question 4. Clients' data goes with the business.
- Good: the delivery SLO now measures what a client sees, a reminder on time.
- Good: no Google key is left in the platform deploys.
- Bad: deleting a business can't be undone, except by restoring a backup into a new database (`docs/runbooks/restore.md`). Backups and PITR keep the data until they expire.
- Bad: synchronous deletion is bounded by the callable timeout. A large business will need the asynchronous version.
- Neutral: the landing page still deploys with a JSON key.

## Follow-ups

- Delete a business asynchronously (task queue plus status) before onboarding businesses with large histories.
- Move the landing deploys to WIF.
- Delete the old key secrets from GitHub once WIF deploys have run (approval needed).
- Script the number checks further only after the Meta endpoints are confirmed.

## More information

- [Firebase: verify ID tokens (`auth_time`)](https://firebase.google.com/docs/auth/admin/verify-id-tokens)
- [Firestore: delete collections (`recursiveDelete`)](https://firebase.google.com/docs/firestore/manage-data/delete-data)
- [google-github-actions/auth](https://github.com/google-github-actions/auth)
- [WhatsApp templates](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview)
- [Register a business phone number](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/registration)
- Related: ADR-0006 (tenancy), ADR-0009 (reminders), ADR-0012 (mobile app), ADR-0013 (production readiness)
