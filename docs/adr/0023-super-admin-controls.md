---
status: proposed
date: 2026-12-19
decision-makers: [Rdvia tech lead]
---

# Super admin controls: manage accounts, and close or hand over a business

## Context and problem statement

ADR-0022 gave Rdvia operators ("super admins") the lists of every business and every account, and support access: open a business for an hour and work in it like its owner. It kept three things with the owner: deleting the business, handing it to another owner, and inviting people to its team. Accounts could only be seen, and the super admin role could only be given or taken away from a terminal (`infra/scripts/platform-admin.mjs`, with a service-account key or Application Default Credentials).

The product owner now asks that super admins also delete and update accounts and businesses: delete an account, block or unblock it, make someone a super admin or remove the role from the website; delete a business, hand it to another owner, and invite people to its team.

How do super admins get these powers without one mistake, or one stolen session, removing other super admins or erasing what happened?

## Decision drivers

- Super admins can do from the dashboard what today needs a terminal or the Firebase console.
- Same path as everything else: `api` commands, zod validation, the rate limiter, structured logs (ADR-0005, ADR-0006). No new client writes.
- Every action asks for a fresh sign-in, as destructive actions do for owners (ADR-0014): a stolen or left-open session must not make a lasting super admin or lock the others out.
- A super admin cannot lock out or erase other super admins in one step, and cannot act on their own account from the users list.
- Every action leaves a record that survives what it deletes.

## Considered options

- **Super admin commands for accounts, and support access without the owner-only exceptions** (chosen).
- Keep the terminal for the super admin role and the Firebase console for accounts; only open the owner's business actions to support access.
- A separate admin back office (another app or the Firebase console with custom roles).

## Decision outcome

Chosen option: "Super admin commands for accounts, and support access without the owner-only exceptions", because it gives the product owner what was asked, in the dashboard super admins already use, with the checks and records the rest of the product has.

**Accounts** (operator commands, `PLATFORM_ADMIN_COMMANDS`, run from **Manage** on the Super admin page's users list):

- `operator.deleteAccount {uid}`: the same deletion as `account.delete` (memberships with an audit entry `member.remove` in each business, accepted invitations' email, push devices, account request, then the Firebase Auth user). Refused while the account owns a business (`account_owns_business`): delete or hand over the business first. Needs a sign-in from the last few minutes (`recent_login_required`), like every deletion.
- `operator.setAccountDisabled {uid, disabled}`: needs a fresh sign-in too. Blocks or unblocks the Firebase Auth user ([update a user](https://firebase.google.com/docs/auth/admin/manage-users#update_a_user)). Blocking also revokes its refresh tokens ([revoke refresh tokens](https://firebase.google.com/docs/auth/admin/manage-sessions#revoke_refresh_tokens)): it cannot sign in again or renew its session. The ID token it already has keeps working until it expires, within the hour; neither the rules nor the `api` function check revocation on every request.
- `operator.setPassword {uid, password}` (added 2026-12-19): needs a fresh sign-in too. For someone who lost their password and cannot read their email: sets a new one on the Firebase Auth user ([update a user](https://firebase.google.com/docs/auth/admin/manage-users#update_a_user)), 8 to 128 characters (`MIN_PASSWORD_LENGTH`, as at sign-up), and revokes its refresh tokens so its sessions end. Refused on an account without an email address (`account_without_email`): Rdvia signs in with email and password or Google, so such a password could never be used. The dashboard shows the password as it is typed and keeps it on screen after it is set, so a typo cannot lock the person out. An account made with Google gets a password as a second way to sign in. The password goes from the dashboard to the `api` function to Firebase Auth: it is never logged (validation errors carry the field and message only) or stored by Rdvia. The super admin gives it to the person privately.
- `operator.sendPasswordReset {uid}` (added 2026-12-19): needs a fresh sign-in too. The server checks the limits, records it and returns the account's email address (`account_without_email` when it has none); the dashboard then has Firebase Auth email its reset link ([send a password reset email](https://firebase.google.com/docs/auth/web/manage-users#send_a_password_reset_email)), from the project's email template. The person chooses the new password; the old one works until then. The server records the request, not whether the email arrived.
- `operator.setPlatformAdmin {uid, admin}`: needs a fresh sign-in too. Does what `platform-admin grant|revoke` does: the `platformAdmins/{uid}` document and the `pa` claim, keeping the business roles in the claims. Taking the role away also revokes the refresh tokens; the document's deletion ends the account's support access at once (ADR-0022). The person sees a new role after signing in again.

**Limits** (on the server; the dashboard explains them instead of offering the button):

- Never on the super admin's own account (`own_account`). Their own account is deleted from their Account page, as before.
- Never blocking, deleting or changing the password of another super admin (`super_admin_account`): take the role away first. Taking the role away and giving it are allowed on another super admin's account.
- Blocking twice, or giving the role twice, changes nothing and records nothing.

**In a business opened with support access:** `SUPPORT_BLOCKED_COMMANDS` keeps only `member.setNotifications`, which belongs to one member. The super admin can now:

- delete the business (the owner's command, with the business name typed and a fresh sign-in);
- hand it over to a staff member on the owner's behalf: the owner stays on the team as staff, exactly as when the owner hands it over. Never to the super admin themselves or to another super admin (`cannot_transfer`): support access must not turn into owning the business;
- create invitations. This brings back what ADR-0022 blocked: a super admin can invite themselves and stay on the team after the hour and after losing the role. The product owner accepts it; the invitation and the new member are in the business's audit log, by uid, and the owner can remove the member.

**Business details.** A super admin also changes a business's name, type, main language and phone from the businesses list, without opening it: `operator.updateBusiness {businessId, profile}`, with the same rules as the owner's `business.update`. It writes `business.update` in that business's audit log under `actor: {type: "operator"}`, like any change made with support access, so it is not in `operatorAudit`. The owner changes the same details on a new **Business details** page (before, only during onboarding). The businesses list now also returns each business's type, language and phone, to fill the form.

**Record.** Each account action, and a business deleted by a super admin, writes `operatorAudit/{id}`: actor uid, action (`account.delete`, `account.disable`, `account.enable`, `platformAdmin.grant`, `platformAdmin.revoke`, `account.setPassword`, `account.sendPasswordReset`, `business.delete`), target type and id, correlation id, time, and `expireAt` after the audit retention (12 months, TTL). Ids only. Server-only: no client reads or writes it; it is read in the Firebase console. A deleted business's own audit log goes with it, so this is the trace that stays. Actions inside a business stay in its audit log under `actor: {type: "operator"}` (ADR-0022).

**Words.** The dashboard says "Super admin" where it said "Operator": the menu entry and page title, the badge in the users list, and next to the person's role in the business in the menu ("Staff · Super admin"). Code, commands and documents keep "operator".

### Consequences

- Good, because granting or removing a super admin no longer needs a terminal and a service-account key.
- Good, because super admins handle account problems (an abusive account, a lost employee, a duplicate) without the Firebase console, and every change is recorded in Rdvia.
- Good, because one super admin cannot remove another in a single step, or act on themselves by mistake.
- Bad, because any super admin can now erase an account or a business with all its data. The safeguards are the fresh sign-in, the typed name for a business, and the record; there is no second approval and no undo beyond backups (processing register).
- Bad, because a super admin who sets a password knows it until the person changes it. The reset link is offered first; the record shows who set it, and the runbook asks to give it privately and have it changed.
- Bad, because blocking is not instant: an open session keeps working until its ID token expires (within the hour). Checking revocation on every request would cost an Auth lookup per command and is left out.
- Bad, because a super admin can join a team through an invitation and keep that access after losing the role (see above).
- Bad, because the owner is still not told when a super admin deletes or hands over their business, or deletes or blocks a member's account.
- Neutral, because `operatorAudit` has no screen yet: it is read in the Firebase console.
- Neutral, because the command-line script stays, for the first super admin of a project and for when the dashboard is not reachable.

### Confirmation

- `services/functions/test/operatorAccounts.test.ts`: delete, block and unblock, give and take away the role, set a password (the new one signs in, the old one no longer does, sessions revoked, the record holds no password) and send a reset link (refused without an email address); the fresh sign-in; refusals for an owner, the super admin's own account and another super admin; the records in `operatorAudit`; refused to non-super-admins; taking the role away ends support access.
- `services/functions/test/support.test.ts`: a super admin changes a business's details without opening it (audit entry under the operator), refused to everyone else and for an unknown business; with support access, inviting, handing over on the owner's behalf (the owner becomes staff) and deleting the business with its record; notification preferences stay refused.
- `packages/shared/src/schemas.test.ts`, `services/functions/src/authz.test.ts`: the commands' shapes and lists.
- `infra/tests/tenant.rules.test.mjs`: `operatorAudit` is closed to every client, super admins included.
- `infra/terraform/tests/plan.tftest.hcl`: `operatorAudit` has a TTL policy.
- `apps/dashboard/src/operator/Users.test.tsx`, `account/AccountPage.test.tsx`, `billing/OperatorPage.test.tsx`, `Layout.test.tsx`, `operator/Businesses.test.tsx`, `settings/BusinessPage.test.tsx`: the business Edit panel and the owner's Business details page, the Manage panel, transfer and deletion with support access, the notice after a deletion, and "Super admin" in the menu.

## Pros and cons of the options

### Terminal and console only

- Good, because nothing new can go wrong in the product.
- Bad, because it is what the product owner asked to stop: every change needs someone with a key or a console role, and leaves no record in Rdvia.

### A separate back office

- Good, because admin powers would live apart from the owners' app.
- Bad, because it is a second app to build, deploy and secure for a team of two, while the dashboard already has the lists, the confirmations and the audit.

## More information

- ADR-0022 (support access), amended by this decision: the owner-only exceptions are gone except notification preferences.
- Processing register: "Support by Rdvia operators" and "Security and audit".
- Runbook: `docs/runbooks/billing-payments.md` (sections 5, 7 and 8).
