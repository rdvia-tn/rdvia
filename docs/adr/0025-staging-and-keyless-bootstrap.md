---
status: accepted
date: 2027-01-01
decision-makers: [Rdvia tech lead]
---

# Staging project and keyless bootstrap

## Context and problem statement

ADR-0013 deploys every merge to staging, and ADR-0014 lets GitHub sign in to Google without keys. Neither has ever run: there is no staging project, and the identity setup was a few paragraphs in two READMEs, with the repository's old name in the trust rule. The repository also becomes public, so that environments, required reviewers and branch protection work without a paid plan. What is created by code, by whom, and what may a workflow do once it signs in?

## Decision drivers

- One person sets this up, once per project: the steps must be reproducible and reviewable.
- A workflow must not be able to widen its own rights.
- Everything in a public repository is readable, Actions logs included.
- A mistake in a variable must not make staging write to production.

## Considered options

For the identity and roles:

- **A separate Terraform module, `infra/terraform/bootstrap`, applied by the project owner** (chosen)
- The same resources in the existing module, applied from CI
- `gcloud` commands in a runbook

For the identity pool:

- **One pool per project** (chosen)
- One pool for all projects, in the production project

## Decision outcome

**Project.** `rdvia-staging`, on Blaze, Firestore in `europe-west1`, a monthly budget that only warns. WhatsApp, the model, payments, voice and push stay off until each has a test account.

**Bootstrap module.** It holds the APIs, the identity pool and provider, the service accounts and their roles, the main module's state bucket and the voice image repository. Only the owner applies it. The main module keeps its scope and runs in CI. Firebase's own resources (web app, site, sign-in providers) are created with the Firebase CLI and the console: their Terraform resources exist only in the beta provider.

**Who may sign in.** The provider accepts a token only from this repository, by numeric id (a name can be taken over), and only from `main`. Each service account then trusts one value of `attribute.deployment`, `<environment>/<workflow file>`:

| Account              | Trusts                       | May                                                                                                      |
| -------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------- |
| `github-deploy`      | `staging/deploy.yml`         | deploy functions, rules, indexes and Hosting; act as the functions' runtime account only                 |
| `github-terraform`   | `staging/terraform.yml`      | change monitoring, log metrics, backups, TTL and database settings; not read documents, not grant a role |
| `github-voice-image` | `staging/voice-image.yml`    | push to one image repository                                                                             |
| `operator-admin`     | `staging/platform-admin.yml` | read and write accounts and documents (ADR-0015)                                                         |

So code that runs in the deploy job, a compromised npm package for example, cannot sign in as the Terraform or the operator account. It can still deploy a function, which then runs with the runtime account's rights: see the consequences.

**Production** keeps its pool, which has the same ids (`github` / `rdvia`), so it can be imported into the bootstrap module later.

**Workflows fail closed.** GitHub gives a job the repository's variable when its environment has none. `deploy.yml` therefore stops if the web config, the auth domain or the identity provider belongs to another project. `infra/scripts/landing-config.mjs` points the landing page at the deployed project and turns analytics off outside production.

**Public logs.** Email addresses and the billing account are `sensitive` in Terraform and masked in the workflows. Platform admin shortens every address.

### Consequences

- Good, because staging can be rebuilt from one runbook, and a role change is a reviewed diff.
- Good, because no long-lived key is created, and a pull request or a fork cannot sign in at all.
- Good, because tests pin the trust rule, the roles, and that accounts, workflow files and variable names agree.
- Bad, because the deploy account can run code as the functions' runtime account, and so can do what that account can: read and write Firestore, manage every Firebase Auth account (the operator claim included) and read the functions' secrets. That is at least as much as `operator-admin`. Firebase deploys need this. On staging it is test data.
- Bad, because the runtime account also builds the functions, and the builder role [reads and writes every bucket of the project](https://docs.cloud.google.com/build/docs/cloud-build-service-account), both Terraform states included. The states hold no credential, but they do hold the alert addresses and the billing account id in clear: `sensitive` hides a value from the output, not from the state. The owner reads each plan before applying it. For production, keep the states in a separate project.
- Bad, because a new secret, or a new kind of trigger, needs one deploy by the owner: CI may not grant roles.
- Bad, because renaming a workflow file breaks its sign-in until bootstrap is applied again. A test fails first.
- Bad, because the history, the issues and the authors' email addresses become public with the repository.

### Confirmation

- `infra/terraform/bootstrap/tests/bootstrap.tftest.hcl`: trust rule, one binding per account, no broad role, outputs.
- `infra/tests/environments.test.mjs`: each project in `.firebaserc` has its site, CSP entry and parameters; accounts match the workflow files.
- `infra/tests/landing-config.test.mjs`: nothing of production is left in another project's landing page.
- On the real project: sections 7 to 9 of the [runbook](../runbooks/staging-setup.md).

## Pros and cons of the options

### The same module, applied from CI

- Good, because there is one module and one state.
- Bad, because the CI account would need to grant roles, which makes it an owner in practice, and it cannot create the identity it signs in with.

### `gcloud` commands in a runbook

- Good, because there is nothing to maintain in code.
- Bad, because about 30 grants typed by hand are not reviewed, not tested and drift from one project to the next.

### One pool for all projects

- Good, because there is one provider to look after, and one `GCP_WIF_PROVIDER`.
- Bad, because staging would depend on a resource in production, and a mistake in its rule would open both.

## More information

- Google: [federation with deployment pipelines](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines), [Firestore roles](https://docs.cloud.google.com/firestore/native/docs/security/iam), [default service accounts](https://docs.cloud.google.com/iam/docs/service-account-types). GitHub: [OIDC claims](https://docs.github.com/en/actions/reference/security/oidc). Firebase: [roles](https://firebase.google.com/docs/projects/iam/permissions).
- Staging being live ends most of ADR-0016: testing moves there. Production still deploys as ADR-0016 describes until `FUNCTIONS_PROD_PROJECT_ID` is set.
- Follow-ups: move the landing deploy off its JSON key (ADR-0014), import production into the bootstrap module. Before that import, give the functions a dedicated runtime account with only the rights they need, apart from the account that builds them.
- Numbers 0020, 0021 and 0024 are used by open pull requests.
