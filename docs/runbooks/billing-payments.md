# Runbook: billing payments (manual and online)

How to configure Flouci for Rdvia and how to test both ways a business pays its subscription invoice (ADR-0015):

- **Online**: the owner clicks "Pay … online" on the Plan & billing page and pays on Flouci's checkout page. The invoice turns paid once Flouci's verified status comes back. Nobody at Rdvia has to do anything.
- **Manual**: the business pays Rdvia by bank transfer, cash or cheque, and a Rdvia operator records it on the `/operator` page.

The same Flouci app also takes client deposits (ADR-0010). Setting it up once covers both.

Use `<project>` for the Firebase project id. Staging is `rdvia-b824f`, with the dashboard at `https://rdvia-b824f.web.app/app/` (ADR-0025). Until `docs/runbooks/staging-setup.md` is done, its backend is deployed by hand: follow `docs/runbooks/test-environment.md`. **Ask the tech lead first** where marked.

## 1. Test locally (no Flouci account, no money)

`pnpm dev` starts the emulators, the functions, the dashboard and a **mock Flouci** on http://127.0.0.1:9989 (`services/functions/scripts/mock-flouci.mjs`). The emulated functions create payments at the mock instead of Flouci (`FLOUCI_BASE_URL` in `services/functions/.env.local.example`). The mock's checkout page has **Pay** and **Fail** buttons. Each one sends a signed v2 webhook to `flouciWebhook`, as Flouci does.

1. Start everything (needs Node 24 and Java 21+):
   ```bash
   pnpm install
   ```
   ```bash
   pnpm dev
   ```
2. In a second terminal, create the demo data (emulators only; run it again to reset):
   ```bash
   pnpm --filter @rdvia/infra billing-demo
   ```
   It creates `owner@example.test` (owner of "Demo clinic", past due, invoice #2 open) and `ops@example.test` (a Rdvia operator), both with the password `secret123`.
3. To try with your own business instead: sign up at http://127.0.0.1:5173/app/, have the demo operator approve the account (step 8), and create one. It starts on a 14-day trial with no invoice; the sweep issues one 7 days before the trial ends. The integration tests cover the sweep with a controlled clock (`services/functions/test/billing.test.ts`).

### 1a. Online payment (mock Flouci)

4. Sign in as `owner@example.test` and open **Plan & billing** (or click **Pay now** in the banner). The "Amount due" card shows the open invoice.
5. Click **Pay … online**. The browser goes to the mock checkout (127.0.0.1:9989) showing the amount.
6. Click **Pay**. You come back to `/billing?payment=success` with "Payment sent". Within a few seconds the invoice shows **Paid · Online (Flouci)**, and the status card turns **Active** with the new paid-until date.
7. Try the failure path: run `billing-demo` again to reset, then click **Fail** at the mock. You come back with "Payment not completed", and the invoice stays **To pay**. Clicking Pay again opens a new checkout.

What happened on the server: `billing.payOnline` → Flouci Generate Payment → the webhook stored in `paymentEvents` → `processPayment` → Verify Payment → `invoice paid`. In the Emulator UI, look at `paymentRefs` (`kind: "invoice"`), the invoice's `payment` (`method: "online"`) and the `auditLog` entries `invoice.checkout` and `invoice.paid`.

### 1b. Manual payment (operator)

8. Sign in as `ops@example.test` (the demo operator). For another account, grant the role on the emulators:
   ```bash
   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 pnpm --filter @rdvia/infra platform-admin -- grant you@example.test --project demo-rdvia
   ```
   Then sign out and in again so the `pa` claim reaches the dashboard.
9. An operator with no business lands on the Super admin page; with a business, **Super admin** is in the menu (or open http://127.0.0.1:5173/app/operator). Under **Businesses**, click **Billing** on "Demo clinic" (or paste its id, `billingDemo`, under **Plan and invoices of a business** and click **Show**).
10. On the open invoice, choose the method (bank transfer, cash, cheque or other), enter the reference (transfer or cheque number, never a card number), then click **Record payment** and confirm. The owner's page shows the invoice paid with that method.
11. Also try **Extend** the trial, and **Cancel invoice**: the next `sweep` run issues a new one at the current plan.

### 1c. Automated tests

```bash
pnpm --filter @rdvia/functions test
```

`test/billing.test.ts` covers both paths: owner-only access, checkout reuse, repricing after a plan change, the pending → paid flow through a signed webhook, duplicate events, failed payments, wrong amounts and money for an invoice already paid another way.

## 2. Configure Flouci (staging, then prod)

The API facts below are those the code relies on, from Flouci's developer documentation at [docs.flouci.com](https://docs.flouci.com) ([Generate Payment](https://docs.flouci.com/api-reference/generate-transaction), [Verify Payment](https://docs.flouci.com/api-reference/verify-transaction)). Flouci changes its dashboard and docs: read them again before each environment and don't rely on this page alone.

**Fees.** Flouci's API documentation does not state merchant fees. Before going live, get the fees and payout terms in writing from Flouci (merchant contract). Don't assume online payment is free.

1. **Merchant account.** Create a Flouci business (merchant) account for Rdvia. Flouci decides which company documents it needs to activate live payments; ask them early, because it can take time.
2. **Developer app, test keys first.** In Flouci's developer dashboard, create an app for the environment. Note its **public key** (app token) and **private key** (app secret). Use the **test** app's keys on staging. Test and live use the same API host (`https://developers.flouci.com`); only the keys differ. Flouci's docs explain how test payments are made.
3. **Store the keys in Secret Manager** (never in the repo; ask first on prod):
   ```bash
   firebase functions:secrets:set FLOUCI_PUBLIC_KEY --project <project>
   ```
   ```bash
   firebase functions:secrets:set FLOUCI_PRIVATE_KEY --project <project>
   ```
   The private key also verifies the `X-Flouci-Signature` header of webhooks.
4. **Parameters** in `services/functions/.env.<project>` (committed, non-secret; see `services/functions/.env.example`):
   - `FLOUCI_BASE_URL=https://developers.flouci.com`
   - `PAYMENT_WEBHOOK_URL=https://europe-west1-<project>.cloudfunctions.net/flouciWebhook`: sent with each payment, so there is nothing to configure in Flouci's dashboard for it.
   - `PAYMENT_SUCCESS_URL=https://<dashboard-host>/paid` and `PAYMENT_FAIL_URL=https://<dashboard-host>/payment-failed`: client deposits return there. Owners paying invoices return to `https://<dashboard-host>/billing?payment=success|failed`, on the same host.
   - On staging, `<dashboard-host>` is `rdvia-dashboard.web.app` (it redirects to `/app/`), set in `services/functions/.env.rdvia-b824f`.

   With `PAYMENT_WEBHOOK_URL` or `PAYMENT_SUCCESS_URL` empty, online payment is off: "Pay online" answers "Online payment is not available right now", and the manual path still works.

5. **Deploy.** On staging, `deploy.yml` deploys the functions and indexes at the next merge; before the switch (`docs/runbooks/staging-setup.md`, section 8), do it by hand (`docs/runbooks/test-environment.md`, section 2). Prod: ask first. Then check the deployment:
   ```bash
   pnpm --filter @rdvia/infra smoke -- --project <project>
   ```
6. **Monitoring.** Alert on the log entries `payment amount mismatch`, `invoice payment not applied` and `payment task failed`, and on `deadLetters` from `processPayment` (infra/README.md, "Reminders and deposits setup"). The first two mean Flouci took money that Rdvia did not apply: an operator refunds it in Flouci's dashboard, or records it on the right invoice.

## 3. Test on staging with Flouci test keys

1. Sign up in the staging dashboard, then make yourself an operator (section 5; ask first if the project is shared):
   ```bash
   pnpm --filter @rdvia/infra platform-admin -- grant <your email> --project <project> --yes
   ```
2. Create a test business. On the Super admin page it appears under **Businesses**: **Billing** shows its plan and invoices. To get an invoice now, either wait for the sweep (7 days before the trial ends), or shorten the trial in the Firestore console (`subscription.trialEndsAt` and `subscription.coveredUntil` a few days ahead). The sweep issues the invoice within 5 minutes.
3. **Online:** as the owner, click **Pay … online** and pay with Flouci's test method. Check that you come back to `/billing?payment=success`, and that the invoice turns paid within a minute. Then check the functions logs for `invoice checkout created`, `payment event queued` and `invoice paid`.
4. **Failure:** cancel on Flouci's page. You come back with "Payment not completed", and the invoice stays open.
5. **Manual:** on a new invoice, record a bank transfer from `/operator`, then check the owner's page.
6. Revoke the operator role when done:
   ```bash
   pnpm --filter @rdvia/infra platform-admin -- revoke <your email> --project <project> --yes
   ```

## 4. Go live (prod, ask first)

Switch to the **live** app's keys in prod's Secret Manager (step 2.3), deploy, then make one real small payment end to end. Refund it from Flouci's dashboard and record what you did.

## 5. Operators on a real project

How to make someone a Rdvia operator on a deployed project, starting with the first one. **Ask the tech lead first.** An operator can approve accounts, record payments, cancel invoices and extend trials for every business. An operator also sees every business and account, and can open any business to read and change it like its owner, clients and messages included (section 7). Give the role to as few people as possible.

**From GitHub instead** (no key, once set up: `infra/README.md`, "Operators (billing)"): after step 1, run **Actions → Platform admin** with `grant`, the email and **confirm** unchecked; check the account in the run summary as in step 4, then run it again with **confirm** checked, and go on with step 6. `list` and `revoke` work the same way. Without that setup, use the steps below.

The command needs a **service-account key**: Firebase Authentication does not accept the login of `gcloud auth application-default login` ([Admin SDK setup, "Test with gcloud end user credentials"](https://firebase.google.com/docs/admin/setup#test-gcloud-end-user-credentials)). The key opens the whole project. Never commit it, paste it in a chat or send it to anyone, and remove it when you are done (step 7).

1. **The future operator signs up** in the deployed dashboard. They don't need to create a business. Where the login page offers it, they use **Continue with Google**: Google confirms that the address is theirs. They see "Your account is waiting for approval" (section 6): expected, it goes away once they are an operator.
2. **Get a key.** Firebase console → gear icon → **Project settings** → **Service accounts** → **Generate new private key** → **Generate key** ([Admin SDK setup, "Initialize the SDK in non-Google environments"](https://firebase.google.com/docs/admin/setup#initialize-sdk-non-google)). Save the file outside the repository, for example as `rdvia-key.json` in your home folder.
3. **Point this terminal at the key.**

   Linux or macOS:

   ```bash
   export GOOGLE_APPLICATION_CREDENTIALS="$HOME/rdvia-key.json"
   ```

   Windows PowerShell:

   ```powershell
   $env:GOOGLE_APPLICATION_CREDENTIALS = "$HOME\rdvia-key.json"
   ```

4. **Look first.** Without `--yes` the command changes nothing. It shows the account it would change: uid, creation date, how it signs in, and whether the email is verified.
   ```bash
   pnpm --filter @rdvia/infra platform-admin -- grant <email> --project <project>
   ```
   The dashboard does not verify email addresses, so anyone can create a password account with someone else's address. If the command warns that the email is not verified, compare the uid and the creation date with Firebase console → **Authentication** → **Users** before you go on.
5. **Grant.**
   ```bash
   pnpm --filter @rdvia/infra platform-admin -- grant <email> --project <project> --yes
   ```
6. **The operator signs out and in again** (**Sign out** is at the top of every page). With no business they land on the Super admin page. With a business, **Super admin** is in the menu.
7. **Remove the key.** Delete the file, then delete the key itself: Google Cloud console → **IAM & Admin** → **Service accounts** → the `firebase-adminsdk` account → **Keys** ([Create and delete service account keys](https://cloud.google.com/iam/docs/keys-create-delete)). Deleting only the file leaves the key valid.

To see who is an operator, and to take the role away (same key):

```bash
pnpm --filter @rdvia/infra platform-admin -- list --project <project>
```

```bash
pnpm --filter @rdvia/infra platform-admin -- revoke <email> --project <project> --yes
```

`list` also points out an operator whose account was deleted since, or who lost the `pa` claim. `revoke` ends the operator's sessions, so the page disappears at once.

**From the dashboard** (once there is one operator, [ADR-0023](../adr/0023-super-admin-controls.md)): Super admin page → **Users** → **Manage** on the account → **Make super admin** or **Remove super admin**. Same effect as `grant` and `revoke`, with no key, and recorded in `operatorAudit`. The dashboard calls operators "super admins". You cannot change your own role there.

## 6. Approve new accounts

Anyone can create an account, but a new account sets up a business only after an operator approves it ([ADR-0019](../adr/0019-account-approval.md)). Until then it sees "Your account is waiting for approval", and the page opens by itself once it is approved.

1. Super admin page → **Account requests**: the accounts waiting, oldest first, with their email, how they signed up and when they asked. **Refresh** reloads the list.
2. **Approve**: the account can set up its business now.
3. **Reject** asks you to confirm. The account then reads that it was not approved, and can delete itself from its Account page.

Before approving, check the email looks like a real business owner you expect (for example someone from the waitlist). A password account's email is not verified: anyone can type someone else's address.

No approval is needed for accounts that already own a business, for operators, or for team members joining through an invitation (the owner who invited them vouches for them). A rejected account leaves the list; changing that decision has no button yet.

## 7. See every business and account, and open a business (support access)

Operators see who is on Rdvia, and can work inside a business to help its team ([ADR-0022](../adr/0022-support-access.md)).

- **Businesses** (Super admin page): every business, newest first, with its owner's email, number of users, plan and billing status. **Billing** shows its plan and invoices lower on the page. **Edit** changes its name, type, main language and phone without opening it (recorded in its audit log under your role); owners change the same on their **Business details** page. **Refresh** reloads the list.
- **Users**: every account, with how it signs in, when it was created and last signed in, and the businesses it belongs to with its role. Search by name, email or business; **Show more** loads the next 100 accounts.

To work inside a business:

1. **Open** on the business, then confirm. You see it as its owner does: agenda, clients, inbox, team, settings, billing.
2. A blue banner stays on every page: "Support access: you are working in … as Rdvia support, until …". Your name card reads **Rdvia support**.
3. Do what the owner asked for. What you change is recorded in the business's audit log as done by an operator, and a message you send shows in the inbox as sent by Rdvia support.
4. **Leave** in the banner when you are done: it ends the access now. Otherwise it ends by itself after 60 minutes; closing the tab does not end it sooner. Five minutes before the end the banner turns yellow and offers **Stay one more hour**. When the access ends by itself, you are taken back to the Super admin page, which says so; **Open** again to go on.

Rules to keep:

- Open a business only when its owner asked for help, or to fix a problem Rdvia found. You are reading its clients' names, phone numbers and messages.
- Never copy client data out of Rdvia (screenshots, tickets, chats).
- You can also delete the business, hand it to a staff member (the owner stays on as staff; never to yourself or another super admin) and invite people, from **Account** and **Users** ([ADR-0023](../adr/0023-super-admin-controls.md)). Do it only when the owner asked for it, or to remove a business that breaks the rules: deleting cannot be undone. A business you delete is recorded in `operatorAudit`, since its own audit log goes with it.
- Notification preferences stay with each member.
- Each opening is recorded (`support.open` in `businesses/{id}/auditLog`, with your uid, kept 12 months). At most 30 openings per hour.
- Someone who should no longer have this access: `platform-admin revoke` (section 5). It ends an open access at once.

Try it locally with the demo data (section 1): sign in as `ops@example.test`, then **Open** on "Demo clinic".

## 8. Manage accounts

Super admins block, unblock and delete accounts, reset their password, and give or take away the super admin role ([ADR-0023](../adr/0023-super-admin-controls.md)). Super admin page → **Users** → **Manage** on the account. Each button opens a popup that says what will happen and asks for your password there (or Google, if you sign in with Google):

- **Make super admin** / **Remove super admin**: see section 5. Removing it also ends what that person had opened.
- **Block**: the account can no longer sign in. A session already open keeps working until its sign-in token expires, within the hour. **Unblock** undoes it.
- **Send reset link**: Firebase emails the account its password reset link (from the project's Firebase Auth email template). The person chooses a new password themselves; the old one keeps working until they do. Not offered when the account has no email address.
- **Set password**: type a new password (8 characters or more) in **New password**, then **Set password**. The password is shown as you type and stays on screen afterwards, so you can check it and read it out. Not offered when the account has no email address. Use it for someone who cannot read their email. The account's other sessions end within the hour. Give the password to the person privately (in person or by phone), never by email, and ask them to change it from **Profile**. An account made with Google gets a password too, as a second way to sign in. Rdvia never stores or logs the password.
- **Delete the account**: removes the person from every team and deletes their sign-in. Refused while the account owns a business: open the business, then hand it over or delete it from **Account**.
- You cannot do any of this to your own account, and you cannot block, delete or change the password of another super admin: remove that role first.

Each action is recorded in `operatorAudit` (your uid, the action, the account's uid, kept 12 months), readable in the Firebase console. Firebase console → Authentication still shows the same accounts; prefer the dashboard, which records what you do.
