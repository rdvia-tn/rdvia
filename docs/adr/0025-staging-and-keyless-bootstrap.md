---
status: accepted
date: 2027-01-01
decision-makers: [Rdvia tech lead]
---

# Staging project and keyless bootstrap

## Context and problem statement

ADR-0013 deploys every merge to staging, and ADR-0014 lets GitHub sign in to Google without keys. Neither has ever run: there is no staging project, and the identity setup was a few paragraphs in two READMEs, with the repository's old name in the trust rule. The one real project, `rdvia-b824f`, was meant to be production: it serves the public landing page and holds the waitlist. In practice it is where the team tests (ADR-0016), it has no client yet, and it belongs to an organization Rdvia does not control. The repository also becomes public, so that environments, required reviewers and branch protection work without a paid plan. What is created by code, by whom, and what may a workflow do once it signs in?

## Decision drivers

- One person sets this up, once per project: the steps must be reproducible and reviewable.
- A workflow must not be able to widen its own rights.
- Everything in a public repository is readable, Actions logs included.
- A mistake in a variable must not make one project write to another.
- No client data may sit in the project where unreleased code runs.
- As few manual steps as possible before the first staging deploy.

## Considered options

For the project:

- **`rdvia-b824f` becomes staging; production is a new project, created before the first pilot business** (chosen)
- A new `rdvia-staging` project, with `rdvia-b824f` as production
- One project for both

For the identity and roles:

- **A separate Terraform module, `infra/terraform/bootstrap`, applied by the project owner** (chosen)
- The same resources in the existing module, applied from CI
- `gcloud` commands in a runbook

For the identity pool:

- **One pool per project** (chosen)
- One pool for all projects

## Decision outcome

**Project.** `rdvia-b824f` is staging, for good. It already has billing, sign-in, the site and an identity pool. WhatsApp, the model, payments, voice and push stay off until each has a test account. Production will be a new project in an organization Rdvia controls; until then there is no production.

**Until production exists, the public landing page and the waitlist stay on staging.** So point-in-time recovery and weekly backups stay on there, testers use test emails and numbers only, and no business is onboarded. Creating production moves the waitlist and then deletes it from staging.

**One workflow deploys the live site.** `deploy.yml` takes over from `firebase-hosting-merge.yml` when `FUNCTIONS_STAGING_PROJECT_ID` names the same project and `GCP_WIF_PROVIDER` is set. The runbook says how to go back (section 8).

**Bootstrap module.** It holds the APIs, the identity pool and provider, the service accounts and their roles, the main module's state bucket and the voice image repository. Only the owner applies it. The main module keeps its scope and runs in CI. On `rdvia-b824f` it imports the pool, the provider and the operator account, which were made by hand (`adopt_existing`). Firebase's own resources (web app, site, sign-in providers) are created with the Firebase CLI and the console: their Terraform resources exist only in the beta provider.

**Who may sign in.** The provider accepts a token only from this repository, by numeric id (a name can be taken over), and only from `main`. Each service account then trusts one value of `attribute.deployment`, `<environment>/<workflow file>`:

| Account                  | Trusts                       | May                                                                                                      |
| ------------------------ | ---------------------------- | -------------------------------------------------------------------------------------------------------- |
| `github-firebase-deploy` | `staging/deploy.yml`         | deploy functions, rules, indexes and Hosting; act as the functions' runtime account only                 |
| `github-terraform`       | `staging/terraform.yml`      | change monitoring, log metrics, backups, TTL and database settings; not read documents, not grant a role |
| `github-voice-image`     | `staging/voice-image.yml`    | push to one image repository                                                                             |
| `operator-admin`         | `staging/platform-admin.yml` | read and write accounts and documents (ADR-0015)                                                         |

`github-deploy`, without `firebase`, is an older account of `rdvia-b824f`, made by hand and outside this module. The JSON key of the pull request previews probably belongs to it (the runbook checks). Bootstrap does not adopt it: any key it has would get the deploy roles, and every branch can use the previews' key.

So code that runs in the deploy job, a compromised npm package for example, cannot sign in as the Terraform or the operator account. It can still deploy a function, which then runs with the runtime account's rights: see the consequences.

**Workflows fail closed.** GitHub gives a job the repository's variable when its environment has none. `deploy.yml` therefore stops if the web config, the auth domain or the identity provider belongs to another project. `infra/scripts/landing-config.mjs` points the landing page at the deployed project when that is not the one committed in `apps/landing`, and turns its analytics off. Today it changes nothing; it matters from the day there are two projects.

**Public logs.** Email addresses and the billing account are `sensitive` in Terraform and masked in the workflows. Platform admin shortens every address.

### Consequences

- Good, because there is no project to create, and what is already deployed stays where it is.
- Good, because clients' data will start in a project that never ran a test.
- Good, because a role change is a reviewed diff, and production can be built from the same module.
- Good, because no long-lived key is created, and neither a pull request nor a fork can sign in through federation.
- Good, because tests pin the trust rule, the roles, and that accounts, workflow files and variable names agree.
- Bad, because the deploy account can run code as the functions' runtime account, and so can do what that account can: read and write Firestore, manage every Firebase Auth account (the operator claim included) and read the functions' secrets. That is at least as much as `operator-admin`. Firebase deploys need this. On `rdvia-b824f` that includes the real waitlist until production exists.
- Bad, because the project belongs to an organization whose administrators could give themselves access to the waitlist. The privacy register says so.
- Bad, because real sign-ups share a database with test data until then, and every merge can reach them: a bad rule or function goes live without a staging step before it. That was already so for the rules, the landing page and the app (ADR-0016).
- Bad, because the landing page now waits for the functions: if they fail to deploy, it isn't updated.
- Bad, because the public address and its links change, or need a redirect, when the landing page moves to production.
- Bad, because the runtime account also builds the functions, and the builder role [reads and writes every bucket of the project](https://docs.cloud.google.com/build/docs/cloud-build-service-account), both Terraform states included. The states hold no credential, but they do hold the alert addresses and the billing account id in clear: `sensitive` hides a value from the output, not from the state. The owner reads each plan before applying it. For production, keep the states in a separate project.
- Bad, because the older JSON key of the PR previews remains, and every branch of this repository can use it. After the switch the runbook takes away its right to change the Firestore rules; it can still publish the site. Its actions are pinned by commit. The preview action now supports federation, but pull requests need a trust rule of their own, so removing the key is a follow-up (ADR-0014).
- Bad, because a new secret, or a new kind of trigger, needs one deploy by the owner: CI may not grant roles.
- Bad, because renaming a workflow file breaks its sign-in until bootstrap is applied again. A test fails first.
- Bad, because the history, the issues and the authors' email addresses become public with the repository.

### Confirmation

- `infra/terraform/bootstrap/tests/bootstrap.tftest.hcl`: trust rule, one binding per account, no broad role, outputs.
- `infra/tests/environments.test.mjs`: each project in `.firebaserc` has its site, CSP entry and parameters; accounts match the workflow files; exactly one workflow deploys the live site.
- `infra/tests/landing-config.test.mjs`: nothing of the committed project is left in another project's landing page.
- On the real project: sections 4 to 8 of the [runbook](../runbooks/staging-setup.md).

## Pros and cons of the options

### A new `rdvia-staging` project

- Good, because test data would never share a database with the waitlist.
- Bad, because it repeats by hand what `rdvia-b824f` already has, and clients' data would end up in the project that was used for testing, in an organization Rdvia doesn't control.

### One project for both

- Good, because there is nothing to set up.
- Bad, because every merge would reach real clients, and test and client data would mix.

### The same module, applied from CI

- Good, because there is one module and one state.
- Bad, because the CI account would need to grant roles, which makes it an owner in practice, and it cannot create the identity it signs in with.

### `gcloud` commands in a runbook

- Good, because there is nothing to maintain in code.
- Bad, because about 30 grants typed by hand are not reviewed, not tested and drift from one project to the next.

### One pool for all projects

- Good, because there is one provider to look after, and one `GCP_WIF_PROVIDER`.
- Bad, because one project would depend on a resource in the other, and a mistake in its rule would open both.

## More information

- Google: [federation with deployment pipelines](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines), [Firestore roles](https://docs.cloud.google.com/firestore/native/docs/security/iam), [default service accounts](https://docs.cloud.google.com/iam/docs/service-account-types). GitHub: [OIDC claims](https://docs.github.com/en/actions/reference/security/oidc). Firebase: [roles](https://firebase.google.com/docs/projects/iam/permissions).
- This ends the "interim" of ADR-0016: its project becomes staging. Until the switch in section 8 of the runbook, deploys still work as ADR-0016 describes.
- Follow-ups: move the landing deploy off its JSON key (ADR-0014), create production before the first pilot business. Before that, give the functions a dedicated runtime account with only the rights they need, apart from the account that builds them.
- Numbers 0020, 0021 and 0024 are used by open pull requests.
