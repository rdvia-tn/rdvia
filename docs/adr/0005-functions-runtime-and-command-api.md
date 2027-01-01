---
status: accepted
date: 2026-12-06
decision-makers: [Rdvia tech lead]
---

# Cloud Functions runtime, packaging and the command API

## Context and problem statement

Phase 1 adds the first server code: the dashboard's writes (create a business, services, staff, opening hours, bookings, status changes, client export and deletion) and a health endpoint. Three questions come with it. Which Node runtime? How do we deploy functions from a pnpm workspace whose packages (`@rdvia/shared`, `@rdvia/scheduling`) are not published? And what shape does the API take: one function per action, or one entry point?

## Decision drivers

- Same Node major in tooling, CI and production (ADR-0002 uses Node 24).
- Cloud Build installs function dependencies with npm from the uploaded source; it cannot resolve `workspace:*` links.
- One validation source: the zod schemas in `@rdvia/shared`, used by the dashboard before sending and by the server before acting.
- Every write is authorised for the caller's role in the business and audited.
- Few cold-start surfaces and little deploy configuration while traffic is small.

## Considered options

- Runtime: **Node.js 24** or Node.js 22.
- Packaging: **esbuild bundle into `dist/`**, `pnpm deploy` of the functions package, or publishing the workspace packages to a private registry.
- API: **one `api` callable taking typed commands**, one callable per action, or a REST API on one HTTPS function.

## Decision outcome

**Runtime: Node.js 24 (`nodejs24`)**, 2nd gen, region `europe-west1` (the location of Firestore, or one of its regions: `rdvia-b824f` is in `eur3`), declared both in `firebase.json` (`functions[].runtime`) and in `engines.node`. Node 24 is listed as a supported Cloud Run functions runtime (GA, deprecation 2028-04-30, decommission 2028-10-31) in the [runtime support schedule](https://cloud.google.com/functions/docs/runtime-support), and firebase-tools 15.38.1 accepts `nodejs24`.

**Packaging: esbuild bundle.** `services/functions/scripts/build.mjs` bundles `src/index.ts` with the workspace packages, zod and luxon inlined into `dist/index.js`, and writes `dist/package.json` with only `firebase-admin` and `firebase-functions` (pinned) as dependencies. `firebase.json` deploys `services/functions/dist` with a `predeploy` build. Locally, `dist/node_modules` is a symlink to the package's `node_modules` so the Functions emulator finds the SDK binary in a pnpm layout; `functions[].ignore` keeps `node_modules` out of uploads.

**API: one callable, `api`, taking a discriminated union of commands** (`commandSchema` in `@rdvia/shared`: `business.create`, `service.upsert`, `availability.get`, `appointment.create`, `appointment.setStatus`, `client.export`, `client.delete`, …). The handler:

1. validates the payload with zod (`invalid-argument` with field paths, never the submitted values, since they may hold personal data);
2. reads the caller's role from `businesses/{businessId}/members/{uid}` and checks `OWNER_ONLY_COMMANDS` (`permission-denied` without revealing whether the business exists);
3. runs the domain handler (transactions where needed) and writes an `auditLog` entry;
4. maps failures to `HttpsError`: domain codes (`slot_unavailable`, `closed`, `invalid_transition`, …) in `details.code`, a `correlationId` on every error, internal errors without details.

Logs are structured JSON with `correlationId` and `businessId`. `GET /health` (public, `Cache-Control: no-store`) reads one Firestore document and returns 200 or 503 with the revision.

### Consequences

- Good, because the deployed artefact is one file plus two dependencies: fast cold starts, no workspace resolution in Cloud Build.
- Good, because the dashboard and, from Phase 2, the agent tools call the same commands with the same schemas and authorisation path.
- Good, because adding a command is a schema entry and a handler, with no new function to deploy or secure.
- Bad, because `dist/package.json` has no lockfile: transitive dependencies of `firebase-admin` and `firebase-functions` are resolved by Cloud Build at deploy time. Accepted for now (both are pinned); revisit with `pnpm deploy` if a transitive update breaks a deploy.
- Bad, because one function means one scaling and memory setting for all commands (256 MiB, max 10 instances). Split a command out if it needs different limits (for example the agent worker in Phase 2).
- Neutral: App Check is not enforced on `api` yet (`enforceAppCheck: false`); switch it on with the dashboard's production deploy.

### Confirmation

- Unit tests (authz, error mapping, logger) and emulator integration tests for every command, including two concurrent bookings of the same slot.
- `pnpm dev` runs the bundle in the Functions emulator; the dashboard smoke test exercises it end to end.

## Pros and cons of the options

### Node.js 22

- Good, because longer in production use.
- Bad, because it differs from the Node 24 used by tooling and CI, and reaches end of support earlier.

### `pnpm deploy` of the functions package

- Good, because a real lockfile goes with the upload.
- Bad, because it copies a full `node_modules` tree, and workspace packages would still need a build step and correct `exports`; more moving parts for no gain at this size.

### One callable per action

- Good, because per-function metrics and IAM.
- Bad, because every action repeats auth, validation, logging and deploy configuration, and each one is a cold start.

### REST API on one HTTPS function

- Good, because usable without the Firebase SDK.
- Bad, because we would reimplement ID-token verification and error mapping that callables provide.
