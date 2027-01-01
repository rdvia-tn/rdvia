---
status: accepted
date: 2026-12-15
decision-makers: [Rdvia tech lead]
---

# Interim test environment on the production project

> Amended by [ADR-0018](0018-one-address.md): the dashboard is served at `/app/` of the landing page's site, and the `rdvia-dashboard` site only redirects there.
>
> Amended by [ADR-0025](0025-staging-and-keyless-bootstrap.md): `rdvia-b824f` becomes staging itself, and production will be a new project. Where this page says "until staging exists", read "until the [runbook](../runbooks/staging-setup.md) has been followed". "End of the interim" below no longer applies: never set `FUNCTIONS_PROD_PROJECT_ID` to `rdvia-b824f`.

## Context and problem statement

ADR-0013 deploys every merge to a staging project, then promotes to production by hand. The staging project does not exist yet (#19), and neither does the keyless deploy identity (#20). `deploy.yml` is skipped on every run, so the dashboard and the functions have never been deployed: the team can only test on the emulators, and UI checks (CONTRIBUTING.md, "Definition of done") can't be done on a real URL.

Where can the team test the deployed build now, without waiting for staging and without weakening the production pipeline that ADR-0013 and ADR-0014 describe?

## Decision drivers

- The team needs a URL this week; creating a second project needs billing and the lead's time.
- No real business uses `rdvia-b824f` yet: it holds the waitlist only.
- No new long-lived credential, and no wider role for the existing one (ADR-0014).
- Whatever is added must be easy to remove once staging exists.

## Considered options

- **Dashboard and backend on `rdvia-b824f` until staging exists** (chosen).
- Wait for the staging project and `deploy.yml`.
- A Hosting preview of the dashboard pointed at a developer's local emulators.

## Decision outcome

Chosen option: "Dashboard and backend on `rdvia-b824f` until staging exists".

- **Dashboard.** A second Hosting site in `rdvia-b824f`, mapped to the `dashboard` target in `.firebaserc`. The two landing workflows also build and deploy it: a preview channel per pull request, and the live site on every merge to `main`. They use the key the landing already uses, whose account stays Hosting-only.
- **Build config.** The Hosting workflows and `deploy.yml` read the web config of `rdvia-b824f` from the `VITE_*` GitHub repository variables and refuse a build whose project differs from the target. `apps/dashboard/.env.production` is git-ignored (amended 2026-12-17: it was committed at first).
- **Backend.** Functions and Firestore indexes are deployed by hand by a project owner (`docs/runbooks/test-environment.md`), with parameters from `services/functions/.env.rdvia-b824f`: the model, payments, voice and push are off, and the secrets hold placeholders until each provider account exists. Firestore rules keep deploying from the landing workflow.
- **End of the interim.** Setting `FUNCTIONS_PROD_PROJECT_ID` hands the rules and the dashboard over to `deploy.yml`: the landing workflow stops deploying both. Testing then moves to staging, and the test data is deleted from `rdvia-b824f` before the first pilot business is onboarded.

### Consequences

- Good, because the deployed build can be tested now, per pull request and on `main`, with no new project, credential or GitHub setting.
- Good, because nothing in `deploy.yml` or the keyless setup changes: the production pipeline of ADR-0013 stays as designed.
- Bad, because test accounts and businesses sit in the production database. Only test emails and numbers may be used, and they must be deleted before the pilot.
- Bad, because the dashboard and the rules deploy on merge while the functions wait for a manual deploy, so they can be ahead of the backend for a while. A preview likewise shows a pull request's UI against the backend from `main`.
- Bad, because the dashboard is reachable by anyone who has the URL, with App Check off. Sign-up is rate-limited by the `api` function (ADR-0013), and the page is `noindex`.
- Bad, because manual backend deploys depend on one person's machine until #20 is done.

### Confirmation

- The dashboard preview URL is posted on each pull request, and `https://rdvia-dashboard.web.app` serves the build from `main`.
- `pnpm --filter @rdvia/infra smoke -- --project rdvia-b824f --dashboard https://rdvia-dashboard.web.app/` passes after a backend deploy.
- Both workflows fail if `VITE_FIREBASE_PROJECT_ID` is not the project they deploy to.

## Pros and cons of the options

### Wait for the staging project

- Good, because test data never touches production.
- Bad, because nothing can be tested on a real URL until #19 and #20 are done, and UI checks keep piling up.

### Preview against local emulators

- Good, because it costs nothing and touches no real data.
- Bad, because a hosted page can't reach another person's emulators: each tester would still run the whole stack locally, which is what we have today.

## More information

- Runbook: `docs/runbooks/test-environment.md`.
- Follow-ups that end this ADR: #19 (staging project), #20 (keyless deploys), #43 (dashboard on staging, App Check site key and a web app registered for the dashboard).
- The ADR number skips 0015, which the billing pull request (#16) uses.
