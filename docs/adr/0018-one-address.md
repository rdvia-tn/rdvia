---
status: accepted
date: 2026-12-16
decision-makers: [Rdvia tech lead]
---

# One address for the landing page and the dashboard

## Context and problem statement

The landing page is served at `rdvia-b824f.web.app` and, since ADR-0016, the dashboard at `rdvia-dashboard.web.app`. Nothing links them: a visitor of the landing page has no way into the dashboard, and the team has two URLs to share and test. The request is one address for the whole product, with a "Log in" button on the landing page.

How can the landing page and the dashboard share one address without giving up the landing page's no-build setup or either page's Content-Security-Policy?

## Decision drivers

- One URL to share, test and remember, and a way from the landing page into the dashboard.
- The landing page stays plain HTML, CSS and JS with no build step (`apps/landing/CLAUDE.md`).
- Each page keeps its own CSP: the landing page's analytics and font origins stay out of the dashboard, and the dashboard's sign-in origins out of the landing page.
- No new project, domain or cost, and no new credential.

## Considered options

- **The dashboard under `/app/` of the landing page's site** (chosen).
- The landing page rebuilt inside the dashboard app.
- Two sites, with links between them.
- A custom domain with two subdomains (for example `rdvia.tn` and `app.rdvia.tn`).

## Decision outcome

Chosen option: "The dashboard under `/app/` of the landing page's site", because it gives one address today with no build step on the landing page and no new resource.

- **Build.** The dashboard is built with `base: "/app/"` (`apps/dashboard/vite.config.ts`). The router, invitation links and payment return pages read that base through `src/lib/base.ts`, so `PAYMENT_SUCCESS_URL` and `PAYMENT_FAIL_URL` become `https://<site>/app/paid` and `…/app/payment-failed`.
- **Assembly.** Before each Hosting deploy, `infra/scripts/assemble-site.mjs` copies `apps/dashboard/dist` into `apps/landing/app/` (git-ignored). It refuses a build made for another base. The three workflows deploy the `landing` target, which now holds both: the live deploy, the PR preview, and `deploy.yml`, whose `DASHBOARD_SITE` variable becomes `HOSTING_SITE`.
- **Routing.** `firebase.json` rewrites `/app/**` to `/app/index.html`. Everything else is the landing page, as before.
- **Headers.** A browser enforces every CSP it receives, so no path may get two. The dashboard's rule matches `^/app(/.*)?$`; the landing page's rule matches the exact complement (`^/([^a].*|a([^p].*)?|ap([^p].*)?|app[^/].*)?$`, since RE2 has no lookahead). The landing page's cache rules now match root files only. Inside `/app/`, `/app/assets/**` is `immutable` after a `no-cache` rule for the whole app, as on the former site. `infra/tests/hosting-config.test.mjs` checks that each path gets exactly one policy.
- **Landing page.** A "Log in" button in the header from 720 px wide, and an "Already have an account? Log in" link under the hero below that width, where the header has no room. Both go to `/app/`, in the three languages.
- **Former address.** The `rdvia-dashboard` site becomes the `dashboard-redirect` target: it redirects every path to the same path under `https://rdvia-b824f.web.app/app/`, so links already shared keep working, invitations included (the browser keeps the `#…` fragment across the redirect).
- **Once production has its pipeline.** A Hosting release replaces the whole site, so the landing page and the dashboard always go out together. While `FUNCTIONS_PROD_PROJECT_ID` is unset, `firebase-hosting-merge.yml` deploys the site on each merge. After that it stops, and `deploy.yml` deploys the site with the functions, staging first.

### Consequences

- Good, because the product has one address, and the landing page leads into the dashboard.
- Good, because the project's default domain is already an authorized domain for sign-in: Google sign-in on the live site needs no console step.
- Good, because the landing page keeps its folder, its files and its no-build workflow, and `pnpm dev` still serves it at http://127.0.0.1:5000.
- Bad, because the landing page and the dashboard now share an origin. A script the landing page loads could read what the dashboard keeps in the browser, including the Firebase sign-in session. The landing page loads only its own files, the pinned Firebase SDK, reCAPTCHA and, after consent, Google Analytics, all listed in its CSP. A subdomain for the dashboard removes this once Rdvia has its own domain.
- Bad, because a landing page fix now ships only if the dashboard builds, and once `deploy.yml` owns production, it waits for the next production deploy.
- Bad, because Firebase does not document which of two header rules wins when both set the same header. The CSP rules never overlap; only the dashboard's asset `Cache-Control` does, and at worst its assets are revalidated more often.
- Bad, because the redirect in `firebase.json` names `rdvia-b824f.web.app`. It goes away with the former site.

### Confirmation

- `infra/tests/hosting-config.test.mjs` (one CSP per path, the `/app/**` rewrite) and `infra/tests/assemble-site.test.mjs`.
- On the Hosting emulator: `/` and `/style.css` get the landing page's CSP, `/app/`, `/app/agenda` and `/app/assets/…` get the dashboard's, deep links load the dashboard, and the former site redirects `/`, `/join` and `/inbox/c1` with their paths.
- After a deploy: `pnpm --filter @rdvia/infra smoke -- --project rdvia-b824f --dashboard https://rdvia-b824f.web.app/app/`.

## Pros and cons of the options

### The landing page rebuilt inside the dashboard app

- Good, because there is one app and one build.
- Bad, because the landing page would need a framework and a build step, against its rules, and the landing page would load the dashboard's code.

### Two sites, with links between them

- Good, because nothing changes in the build or the headers.
- Bad, because there are still two addresses, which is what the request is about.

### A custom domain with two subdomains

- Good, because the two pages keep separate origins.
- Bad, because Rdvia has no domain connected yet, and it is still two addresses.

## More information

- Firebase Hosting configuration (priority order, rewrites, redirects with captures, header rules): https://firebase.google.com/docs/hosting/full-config
- Amends ADR-0016: the dashboard is no longer a second site. Runbook: `docs/runbooks/test-environment.md`.
- Revisit when a custom domain is connected: move the dashboard to its own subdomain.
