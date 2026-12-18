# Runbook: the deployed test environment (`rdvia-b824f`)

How to put the dashboard and its backend online on `rdvia-b824f`, keep them up to date, and test there. The dashboard is served at `/app/` of the landing page's address ([ADR-0018](../adr/0018-one-address.md)). Why it lives on the production project for now: [ADR-0016](../adr/0016-interim-test-environment.md). It ends when the staging project exists (#19, #20, #43).

**What deploys how**

| Part                         | How                                                              | When                                       |
| ---------------------------- | ---------------------------------------------------------------- | ------------------------------------------ |
| Landing page + dashboard     | `firebase-hosting-merge.yml`                                     | every merge to `main`                      |
| Preview of both              | `firebase-hosting-pr.yml`, URL posted on the PR                  | every push to a PR                         |
| Firestore rules              | `firebase-hosting-merge.yml`                                     | every merge to `main`                      |
| Functions, Firestore indexes | by hand, from your computer ([section 2](#2-deploy-the-backend)) | after a backend change is merged to `main` |

- **Address:** `https://rdvia-b824f.web.app` (landing page, with a **Log in** button) and `https://rdvia-b824f.web.app/app/` (dashboard). One Hosting site, the `landing` target. The first address, `https://rdvia-dashboard.web.app`, redirects to `/app/`.
- **Costs:** the project is on the Blaze plan. Functions, Secret Manager and Cloud Tasks are billed by use; at test volume this stays within or close to the free quotas ([pricing](https://firebase.google.com/pricing)).
- **Data:** this is the production database. Use test emails and test phone numbers only, never real client data, and clean up ([section 4](#4-clean-up-test-data)).

## 1. One-time setup

You need the Owner or Editor role on the Firebase project, and Node 24 with pnpm: on your computer, or in [Cloud Shell](https://shell.cloud.google.com) with nothing to install locally.

### 1.1 Hosting site

Nothing to create: the landing page's site (`rdvia-b824f`, the project's default site) serves the dashboard at `/app/`. The `rdvia-dashboard` site, made for the first version, only redirects to it; keep it so old links still work.

### 1.2 Turn on sign-in

Firebase console → **Authentication** → **Get started** → **Sign-in method**:

1. enable **Email/Password** ([docs](https://firebase.google.com/docs/auth/web/password-auth));
2. enable **Google** and pick a support email ([docs](https://firebase.google.com/docs/auth/web/google-signin)).

Then **Settings** → **Authorized domains**: check that `rdvia-b824f.web.app` is listed (Firebase lists the project's default domains), and add it if not. Google sign-in only works from the domains in this list.

### 1.3 Sign in to the Firebase CLI

From the repo root, on `main`:

```bash
pnpm install
```

```bash
pnpm --filter @rdvia/infra exec firebase login
```

### 1.4 Save the secrets

The functions declare eight secrets and won't deploy until each one exists in Secret Manager ([docs](https://firebase.google.com/docs/functions/config-env#secret-manager)). None of the outside services is connected yet, so save placeholders now and replace each one when its account exists.

Run this once per name. It asks for the value:

```bash
pnpm --filter @rdvia/infra exec firebase functions:secrets:set WHATSAPP_APP_SECRET --project rdvia-b824f
```

| Secret                  | Value for now        | Why                                                              |
| ----------------------- | -------------------- | ---------------------------------------------------------------- |
| `WHATSAPP_APP_SECRET`   | a new random value   | verifies Meta's webhook signatures: it must not be guessable     |
| `WHATSAPP_VERIFY_TOKEN` | a new random value   | answers Meta's webhook verification                              |
| `FLOUCI_PRIVATE_KEY`    | a new random value   | verifies payment webhook signatures                              |
| `VOICE_SHARED_SECRET`   | a new random value   | signs requests between the functions and the voice worker        |
| `WHATSAPP_ACCESS_TOKEN` | `dev-not-configured` | no number is linked, so nothing is sent                          |
| `FLOUCI_PUBLIC_KEY`     | `dev-not-configured` | deposits are off (`PAYMENT_WEBHOOK_URL` is empty)                |
| `ANTHROPIC_API_KEY`     | `dev-not-configured` | `LLM_PROVIDER=offline`: no model call                            |
| `EXPO_ACCESS_TOKEN`     | `dev-not-configured` | a value starting with `dev-` sends no token (`src/providers.ts`) |

Print a random value (a different one for each of the four):

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Never paste a real key into a chat, an issue or a commit.

## 2. Deploy the backend

Do this once after the setup, then again each time a change under `services/functions`, `packages/` or `infra/firestore.indexes.json` is merged to `main`.

```bash
git checkout main
```

```bash
git pull
```

```bash
pnpm install
```

```bash
pnpm turbo run build --filter=@rdvia/functions...
```

```bash
pnpm --filter @rdvia/infra exec firebase deploy --only functions,firestore:indexes --project rdvia-b824f
```

The parameters come from `services/functions/.env.rdvia-b824f`. The first deploy takes several minutes: it turns on the Google Cloud APIs the functions need and may ask how long to keep build images (accept the default). If it stops on a permission that was just granted, wait a few minutes and run the same command again.

Check it:

```bash
pnpm --filter @rdvia/infra smoke -- --project rdvia-b824f --dashboard https://rdvia-b824f.web.app/app/
```

## 3. Test

- **Live:** open `https://rdvia-b824f.web.app`, click **Log in**, create an account with a test email and set up a test business.
- **A PR:** open the preview URL posted on the PR and add `/app/` for the dashboard. The preview is that PR's dashboard against the backend deployed from `main`: a PR that also changes the functions shows the new screens against the old backend until it is merged and section 2 is run again.
- **Google sign-in on a preview URL** needs the preview domain in Authentication → Settings → Authorized domains. The preview deploy tries to add it; the deploy account is Hosting-only, so it can't, and the run logs a warning. Add the domain by hand for the PRs where you test Google sign-in, or test it on the live site.

Bugs go in a `type:bug` issue, with ids and blurred screenshots, never client data (CONTRIBUTING.md).

## 4. Clean up test data

- In the dashboard: **Account** → **Delete the business**, then **Delete my account**. This removes the business with everything in it, and the sign-in.
- Accounts that never created a business: Firebase console → Authentication → Users → delete.

## 5. If something fails

| What you see                                        | Likely cause and fix                                                                                                                                                                                                                                         |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/app/` shows "Page Not Found"                      | The deploy went out without the dashboard: check the "Put the app in the site at /app/" step of the workflow run.                                                                                                                                            |
| Sign-up shows the generic error                     | Step 1.2 isn't done, or the web API key is restricted: Google Cloud console → APIs & Services → Credentials → the browser key must allow the dashboard domain and the Identity Toolkit API ([API keys](https://firebase.google.com/docs/projects/api-keys)). |
| "Something went wrong. Please try again." on a save | The functions aren't deployed (section 2), or they are older than the dashboard.                                                                                                                                                                             |
| The deploy can't make a function public             | An organization policy restricts who can be granted access ([domain restricted sharing](https://cloud.google.com/resource-manager/docs/organization-policy/restricting-domains)). The organization admin has to allow it for this project.                   |
| The deploy asks for a parameter                     | A new parameter was added to the code: add it to `services/functions/.env.rdvia-b824f` (see `.env.example`).                                                                                                                                                 |

## 6. WhatsApp with Meta's test number

Lets the team message the assistant from their own phones before a real WhatsApp Business account exists (#32). Every step is manual: Meta account, secrets and Firestore. Follow Meta's [get started guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started) for the Meta side.

1. **Meta app.** In the App Dashboard, create an app with the **Connect with customers through WhatsApp** use case. On **API Setup**, note the test number's **phone number id**, its display number and the **WhatsApp Business Account id** (WABA id).
2. **Test recipients.** On **API Setup**, add each team phone to the **To** list and verify it with the code WhatsApp sends.
3. **Permanent token.** Don't use the token shown on **API Setup**: it expires within a day, and sends then fail with Meta error `190`. In Business Settings → **System users**, add a user, give it the app and the WhatsApp account with full control, and generate a token with no expiry and the `business_management`, `whatsapp_business_messaging` and `whatsapp_business_management` permissions.
4. **Secrets** (section 1.4 command, or a new version in Cloud Console → Secret Manager; typed only there, never pasted anywhere else):
   - `WHATSAPP_ACCESS_TOKEN`: the system user token from step 3;
   - `WHATSAPP_APP_SECRET`: the app's **App secret** (App settings → Basic);
   - `WHATSAPP_VERIFY_TOKEN`: keep the random value from section 1.4. Read it for step 6 in Cloud Console → Secret Manager.
5. **Deploy** the backend (section 2). A deploy pins each function to the secret versions that exist at that moment: a new version is only used after the next deploy.
6. **Webhook.** In the app's WhatsApp → Configuration, set the callback URL to the `whatsappWebhook` URL printed by the deploy and the verify token from step 4, then subscribe to the `messages` field ([webhooks](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint)).
7. **Subscribe the app to the WhatsApp Business Account.** Without this, Meta verifies the webhook but delivers no messages ([manage webhooks](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/manage-webhooks)). In your own terminal. The token goes to curl through standard input, so it stays out of the shell history and out of the process list:
   ```bash
   read -rs WA_TOKEN   # paste the system user token, then Enter
   ```
   ```bash
   printf 'Authorization: Bearer %s\n' "$WA_TOKEN" | curl -X POST "https://graph.facebook.com/v26.0/<WABA id>/subscribed_apps" -H @-; unset WA_TOKEN
   ```
   It answers `{"success":true}`.
8. **Link the number to the test business.** Sign in once with your Google account (application default credentials, no key file):
   ```bash
   gcloud auth application-default login
   ```
   ```bash
   gcloud auth application-default set-quota-project rdvia-b824f
   ```
   Find the business id in the Firebase console (Firestore → `businesses`), then:
   ```bash
   FIREBASE_PROJECT_ID=rdvia-b824f pnpm --filter @rdvia/infra link-whatsapp <businessId> <phone number id> <+15551234567> --yes
   ```
   The display number is in international format with no spaces or dashes (API Setup shows `+1 555-…`; type `+1555…`). It prints `linked <phone number id> to business <businessId>`.
9. **Check both directions.** Send a message from a team phone to the test number: it shows up in the dashboard inbox. Then answer it from the inbox: the reply reaches the phone and isn't marked as not delivered.

**Assistant replies.** `LLM_PROVIDER` in `services/functions/.env.rdvia-b824f` chooses the model; `offline` hands every conversation to the team. The other values, and the secret each one needs, are in `services/functions/.env.example`. After changing it, deploy again (section 2).

**Old secret versions.** After a deploy, versions that no deployed function uses can be removed with `pnpm --filter @rdvia/infra exec firebase functions:secrets:prune --project rdvia-b824f`. It lists them and asks before destroying; destroying can't be undone.
