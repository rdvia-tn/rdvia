# Processing register (draft)

> A working record of the personal data Rdvia processes, kept next to the code so it changes with the code. **It is not legal advice.** Have it reviewed against Organic Law 2004-63 and the INPDP's requirements before real client data is processed. Open questions are at the end.

Last reviewed: 2026-12-12 (Phase 8, billing). Update it in the same PR as any change to collections, retention or processors (CLAUDE.md, Privacy).

## Roles

| Processing                                               | Rdvia's role (to confirm) | Controller    |
| -------------------------------------------------------- | ------------------------- | ------------- |
| Waitlist sign-ups on the landing page                    | controller                | Rdvia         |
| Owner and staff accounts (dashboard, mobile app)         | controller                | Rdvia         |
| Billing of businesses (subscriptions, invoices)          | controller                | Rdvia         |
| A business's clients, conversations, appointments, calls | processor                 | each business |

## Data by purpose

| Purpose                                   | Data subjects         | Data (Firestore path)                                                                                                                                                                                                                  | Legal basis (to confirm)          | Retention                                                                                                                                            |
| ----------------------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Waitlist                                  | prospects             | WhatsApp number, business type and name, email, consent, language, page, referrer, UTM (`waitlist/{e164}`)                                                                                                                             | consent (checkbox)                | until launch outreach ends; delete on request (manual, `infra` export)                                                                               |
| Accounts and roles                        | owners, staff         | email, uid, role per business (Firebase Auth, `members/{uid}`), invitation emails (`invitations`)                                                                                                                                      | contract                          | while the account exists; deleted by the member (`account.delete`) or with the business (`business.delete`)                                          |
| Billing                                   | businesses, operators | plan, trial and paid dates (`businesses/{id}.subscription`); invoices with amount, period, status, payment method, transfer or cheque reference and the operator's uid (`invoices`); Rdvia operators' uid and email (`platformAdmins`) | contract                          | subscription and invoices: until the business is deleted (accounting retention: open question 6); operators: until revoked (`platform-admin revoke`) |
| Booking                                   | clients               | name (if given), phone (E.164), preferred language, WhatsApp consent with time and source, no-show and completed counts (`clients`); appointments with a **reason category only**, no medical details (`appointments`)                 | consent / pre-contract steps      | until the business deletes the client (`client.delete` anonymises appointments and payments)                                                         |
| Conversations (WhatsApp, AI receptionist) | clients               | message text, sender, status (`conversations/*/messages`)                                                                                                                                                                              | consent                           | **90 days** (TTL `expireAt`)                                                                                                                         |
| Calls (WhatsApp voice)                    | clients               | call metadata, spoken turns stored as messages (`calls`, `voiceCalls`); recordings only if the business turns them on, announced in the greeting (Cloud Storage `recordings/…`)                                                        | consent                           | **90 days** (TTL; bucket lifecycle for recordings)                                                                                                   |
| Reminders                                 | clients               | reminder status per appointment (`reminders`)                                                                                                                                                                                          | consent                           | with the appointment; deleted with the client                                                                                                        |
| Deposits                                  | clients               | amount, status, gateway payment id (`payments`, `paymentRefs`); gateway events (`paymentEvents`)                                                                                                                                       | contract                          | payments: with the appointment (anonymised on client deletion); events **30 days**                                                                   |
| Push notifications to the team            | owners, staff         | Expo push token, platform, language (`pushDevices`); push events with ids only (`pushEvents` **7 days**, `pushTickets` **24 h**)                                                                                                       | contract                          | device: until sign-out or token invalid                                                                                                              |
| Webhook idempotency                       | clients               | hashed provider ids, routing (`webhookEvents` **90 days**, `providerMessages` **90 days**)                                                                                                                                             | legitimate interest (reliability) | as listed (TTL)                                                                                                                                      |
| Security and audit                        | owners, staff         | audit entries: actor uid, action, target id (`auditLog`)                                                                                                                                                                               | legitimate interest (security)    | **12 months** (TTL)                                                                                                                                  |
| Abuse protection                          | owners, staff         | uid, command bucket, count per window (`rateLimits`)                                                                                                                                                                                   | legitimate interest (security)    | window + 1 hour (TTL)                                                                                                                                |
| Operations                                | all                   | failed task ids and error text, no message bodies (`deadLetters` **30 days**); structured logs with uid, businessId, correlation ids, **never phone numbers or message text** (Cloud Logging)                                          | legitimate interest               | dead letters 30 days; logs per Cloud Logging bucket retention ([default 30 days](https://cloud.google.com/logging/docs/routing/overview))            |
| Backups                                   | all                   | copies of the Firestore database (PITR versions, scheduled backups)                                                                                                                                                                    | legitimate interest (recovery)    | PITR 7 days; daily 7 days; weekly 8 weeks (production defaults)                                                                                      |

TTL deletion usually runs within 24 hours after `expireAt` ([TTL](https://firebase.google.com/docs/firestore/ttl)). Backups are not touched by TTL, so a deleted record can live on in a backup until that backup expires (at most 8 weeks). After a restore, re-run client deletions (`docs/runbooks/restore.md` → Privacy).

## Processors and transfers

| Recipient                                                                                          | What it receives                                                                                                                                                                 | Where (as configured)                           |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Google Cloud / Firebase (Firestore, Functions, Auth, Hosting, Storage, Tasks, Logging, Monitoring) | all of the above                                                                                                                                                                 | `europe-west1` (Belgium) for data and functions |
| Google Cloud Speech-to-Text and Text-to-Speech                                                     | call audio, spoken replies                                                                                                                                                       | STT location `eu` (ADR-0011)                    |
| Meta (WhatsApp Cloud API)                                                                          | messages to and from clients, phone numbers, calls                                                                                                                               | Meta's infrastructure                           |
| Anthropic (Claude API)                                                                             | conversation text of agent turns (whatever the client typed), client's WhatsApp name and name on file, business details and services; the stored client phone number is not sent | Anthropic's infrastructure                      |
| Flouci                                                                                             | deposit amount, payment link, gateway payment id                                                                                                                                 | Tunisia                                         |
| Expo Push Service, Apple APNs, Google FCM                                                          | push token and push text; **no client name, phone or message text** (ADR-0012)                                                                                                   | providers' infrastructure                       |
| GitHub, Expo EAS                                                                                   | source code and builds; no personal data                                                                                                                                         | n/a                                             |

## Data subject rights

- **Export**: `client.export` (owner) returns everything stored for one client.
- **Deletion**: `client.delete` (owner) deletes the client and their recordings and reminders, and anonymises their appointments and payments. It writes an audit entry, which holds ids only.
- **Waitlist**: export with `pnpm --filter @rdvia/infra export`; deletion is done by hand in the console.
- **Accounts**: members delete their own account from the dashboard (Account) or the mobile app (`account.delete`): memberships, push devices and the Firebase Auth user; their email is cleared from accepted invitations, and audit entries keep the uid only. An owner first transfers the business (`business.transferOwnership`) or deletes it. Owners can still remove a member (`member.remove`).
- **A business leaving**: the owner deletes the business (`business.delete`): all of its Firestore data, call recordings and number routing, and every member's access. Backups and PITR keep copies until they expire (see above).

## Security measures (summary)

- Multi-tenancy is enforced twice: by Firestore rules and by server checks (ADR-0006).
- Clients write only through the `api` callable, which validates every command with zod and rate-limits each user (ADR-0013).
- Webhooks verify their signatures before any processing.
- Secrets live in Secret Manager.
- The LLM never writes to the database.
- App Check is available on the dashboard.
- Logs carry no phone numbers or message text. Push notifications carry no client details.
- Firestore has delete protection, PITR and backups. Alerts notify on failures (`docs/runbooks/alerts.md`).

## Open questions (for counsel / INPDP)

1. **Cross-border transfers.** Data is hosted in the EU (Google, `europe-west1`) and processed by US-based providers (Anthropic, Meta, Expo). Law 2004-63 restricts transfers abroad. Which declarations or authorisations apply, and in whose name (Rdvia, or each business)? (ADR-0003.)
2. **Declaration to the INPDP** for Rdvia's own processing (waitlist, accounts), and the processor terms to offer businesses.
3. **Call recordings.** Is an announcement in the greeting enough, or is explicit consent required?
4. ~~**Account deletion** for owners and staff.~~ Resolved in Phase 7: self-service deletion of accounts and businesses (ADR-0014).
5. **Waitlist retention.** Set an end date.
6. **Billing records.** How long must Rdvia keep invoices and payment records (accounting and tax law), and must they survive `business.delete`? Today they are deleted with the business (ADR-0015).
