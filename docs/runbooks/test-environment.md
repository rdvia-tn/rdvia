# Runbook: the deployed test environment (`rdvia-b824f`)

How to put the dashboard and its backend online on `rdvia-b824f`, keep them up to date, and test there. Why it lives on the production project for now: [ADR-0016](../adr/0016-interim-test-environment.md). It ends when the staging project exists (#19, #20, #43).

**What deploys how**

| Part                         | How                                                              | When                                       |
| ---------------------------- | ---------------------------------------------------------------- | ------------------------------------------ |
| Dashboard (live)             | `firebase-hosting-merge.yml`                                     | every merge to `main`                      |
| Dashboard (preview)          | `firebase-hosting-pr.yml`, URL posted on the PR                  | every push to a PR                         |
| Firestore rules              | `firebase-hosting-merge.yml`                                     | every merge to `main`                      |
| Functions, Firestore indexes | by hand, from your computer ([section 2](#2-deploy-the-backend)) | after a backend change is merged to `main` |

- **Dashboard:** `https://rdvia-dashboard.web.app` (the `dashboard` target of `rdvia-b824f` in `.firebaserc`).
- **Costs:** the project is on the Blaze plan. Functions, Secret Manager and Cloud Tasks are billed by use; at test volume this stays within or close to the free quotas ([pricing](https://firebase.google.com/pricing)).
- **Data:** this is the production database. Use test emails and test phone numbers only, never real client data, and clean up ([section 4](#4-clean-up-test-data)).

## 1. One-time setup

You need the Owner or Editor role on the Firebase project, and Node 24 with pnpm on your computer. On Windows, use WSL until #73 (functions build on Windows) is merged.

### 1.1 Create the dashboard Hosting site

Firebase console → **Hosting** → **Advanced** → **Add another site** → site id `rdvia-dashboard` ([multiple sites](https://firebase.google.com/docs/hosting/multisites)). Or from the repo:

```bash
pnpm --filter @rdvia/infra exec firebase hosting:sites:create rdvia-dashboard --project rdvia-b824f
```

If the id is taken, pick another one and change it in `.firebaserc` (`targets.rdvia-b824f.hosting.dashboard`) and in this file.

### 1.2 Turn on sign-in

Firebase console → **Authentication** → **Get started** → **Sign-in method**:

1. enable **Email/Password** ([docs](https://firebase.google.com/docs/auth/web/password-auth));
2. enable **Google** and pick a support email ([docs](https://firebase.google.com/docs/auth/web/google-signin)).

Then **Settings** → **Authorized domains**: add `rdvia-dashboard.web.app` if it isn't listed. Google sign-in only works from the domains in this list.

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
pnpm --filter @rdvia/infra smoke -- --project rdvia-b824f --dashboard https://rdvia-dashboard.web.app/
```

The dashboard line of the smoke test passes only once the dashboard is live (merge of the first PR that deploys it).

## 3. Test

- **Live:** open `https://rdvia-dashboard.web.app`, create an account with a test email and set up a test business.
- **A PR:** open the dashboard preview URL posted on the PR. The preview is that PR's dashboard against the backend deployed from `main`: a PR that also changes the functions shows the new screens against the old backend until it is merged and section 2 is run again.
- **Google sign-in on a preview URL** needs the preview domain in Authentication → Settings → Authorized domains. The preview deploy tries to add it; the deploy account is Hosting-only, so it can't, and the run logs a warning. Add the domain by hand for the PRs where you test Google sign-in, or test it on the live site.

Bugs go in a `type:bug` issue, with ids and blurred screenshots, never client data (CONTRIBUTING.md).

## 4. Clean up test data

- In the dashboard: **Account** → **Delete the business**, then **Delete my account**. This removes the business with everything in it, and the sign-in.
- Accounts that never created a business: Firebase console → Authentication → Users → delete.

## 5. If something fails

| What you see                                                 | Likely cause and fix                                                                                                                                                                                                                                         |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The dashboard preview step fails on a PR with a missing site | Step 1.1 isn't done, or the site id differs from `.firebaserc`.                                                                                                                                                                                              |
| Sign-up shows the generic error                              | Step 1.2 isn't done, or the web API key is restricted: Google Cloud console → APIs & Services → Credentials → the browser key must allow the dashboard domain and the Identity Toolkit API ([API keys](https://firebase.google.com/docs/projects/api-keys)). |
| "Something went wrong. Please try again." on a save          | The functions aren't deployed (section 2), or they are older than the dashboard.                                                                                                                                                                             |
| The deploy can't make a function public                      | An organization policy restricts who can be granted access ([domain restricted sharing](https://cloud.google.com/resource-manager/docs/organization-policy/restricting-domains)). The organization admin has to allow it for this project.                   |
| The deploy asks for a parameter                              | A new parameter was added to the code: add it to `services/functions/.env.rdvia-b824f` (see `.env.example`).                                                                                                                                                 |
