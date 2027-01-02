# Runbook: make `rdvia-b824f` staging, with keyless deploys

From today's half-manual deploys to `deploy.yml` deploying every merge to staging ([#19](https://github.com/rdvia-tn/rdvia/issues/19), [#20](https://github.com/rdvia-tn/rdvia/issues/20)). Staging is the existing project `rdvia-b824f`; production gets its own project later ([section 9](#9-later-production)). Everything here is done by hand, once, by an Owner of the Google Cloud project who also administers the GitHub repository. The choices are explained in [ADR-0025](../adr/0025-staging-and-keyless-bootstrap.md).

Do the steps in order. 💰 = can cost money. 🔒 = cannot be undone.

**This is a live project.** Until production exists, `rdvia-b824f` serves the public landing page and holds the real waitlist. Test with test emails and test numbers only, and never delete the database or the `waitlist` collection.

**Sections 1 to 7 and steps 8.1, 8.2 and 8.5 were run on the real project on 2027-01-01.** Automatic deploys are on. What is still unproven is listed in [section 11](#11-not-proven-yet). When a step differs from what you see, fix this page in the same PR.

## 0. Tools

Node 24 with pnpm, Terraform 1.17.3, [`gcloud`](https://docs.cloud.google.com/sdk/docs/install), [`gh`](https://cli.github.com/) and `jq`. Run every command from the repo root unless it says otherwise. Sign in to Google with the account that owns `rdvia-b824f`.

```bash
gcloud auth login
```

```bash
gcloud auth application-default login
```

```bash
gcloud auth application-default set-quota-project rdvia-b824f
```

```bash
pnpm install
```

```bash
pnpm --filter @rdvia/infra exec firebase login
```

## 1. GitHub: make the repository public

Environments with required reviewers and branch protection need a public repository or a paid plan ([docs](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)).

1. **Merge the PR that added this page first.** It keeps email addresses and the billing account out of the logs.
2. **Scan the whole history for secrets**, from a full clone, for example with [gitleaks](https://github.com/gitleaks/gitleaks). Expect three hits, all public by design: the [Firebase web API key](https://firebase.google.com/docs/projects/api-keys) twice (`firebase-config.js`, `apps/dashboard/.env.production`) and the reCAPTCHA site key of App Check. Revoke anything else before you continue: deleting the commit is not enough.

   ```bash
   gitleaks git .
   ```

3. 🔒 **Delete the old Platform admin runs.** Their logs show operators' email addresses:

   ```bash
   gh run list -R rdvia-tn/rdvia --workflow platform-admin.yml --limit 100 --json databaseId --jq '.[].databaseId' | while read -r id; do gh run delete "$id" -R rdvia-tn/rdvia; done
   ```

4. **Read through** open and closed issues, PR comments and `docs/` for client data, phone numbers and prices you don't want public. The email addresses of commit authors become public too.
5. 🔒 **Settings → General → Danger Zone → Change visibility → Public** ([what changes](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/setting-repository-visibility): all Actions history becomes visible to everyone; copies made while it is public stay public).
6. **Settings → Actions → General**: require approval for **all external contributors** before their workflows run.
7. **Check that Actions runs.** From 2026-12-19 jobs were refused with "recent account payments have failed or your spending limit needs to be increased"; on 2027-01-01 they ran again. If it comes back, see the organization's billing settings.
8. **Settings → Rules → Rulesets**: on `main`, require a pull request and the CI checks, and block force pushes.

## 2. GitHub: two environments

`main` is the only branch that may use them. You approve each production run; `production` stays without values until that project exists. Variables that an environment already has are kept:

```bash
for env in staging production; do
  reviewers='[]'
  if [ "$env" = production ]; then reviewers="[{\"type\":\"User\",\"id\":$(gh api user --jq .id)}]"; fi
  gh api -X PUT "repos/rdvia-tn/rdvia/environments/$env" --input - <<< "{\"reviewers\":$reviewers,\"deployment_branch_policy\":{\"protected_branches\":false,\"custom_branch_policies\":true}}"
  gh api -X POST "repos/rdvia-tn/rdvia/environments/$env/deployment-branch-policies" -f name=main -f type=branch
done
```

## 3. Check what the project already has

These commands only read. Fix what is missing before you go on.

1. **Billing** (Blaze). It must say `billingEnabled: true`, and it names the billing account of steps 4 and 7:

   ```bash
   gcloud billing projects describe rdvia-b824f
   ```

   "Quota exceeded" (429) comes from a limit that all `gcloud` users share: try again later, or look at **Blaze** at the bottom left of the Firebase console.

2. **Database location.** It should be `eur3`, as in `infra/terraform/envs/staging.tfvars.example`. Delete protection is off until step 7:

   ```bash
   gcloud firestore databases describe --project=rdvia-b824f --format="value(locationId,type,deleteProtectionState)"
   ```

3. **Identity pool, provider and operator account.** All three must exist, because step 4 imports them:

   ```bash
   gcloud iam workload-identity-pools providers describe rdvia --workload-identity-pool=github --location=global --project=rdvia-b824f
   ```

   ```bash
   gcloud iam service-accounts get-iam-policy operator-admin@rdvia-b824f.iam.gserviceaccount.com --project=rdvia-b824f
   ```

   Keep the output of the second command: step 4.5 removes the `principalSet://…` member it shows. If none of the three exists, remove `adopt_existing` in step 4.2 and bootstrap creates them. If only some exist, create the missing ones first.

4. **Who else uses that pool.** This lists who may act as each account:

   ```bash
   gcloud iam service-accounts list --project=rdvia-b824f --format="value(email)" | while read -r sa; do echo "== $sa"; gcloud iam service-accounts get-iam-policy "$sa" --project=rdvia-b824f --flatten="bindings[].members" --format="value(bindings.role,bindings.members)" < /dev/null; done
   ```

   Write down every `principal://…` and `principalSet://…` member with its account and role. Step 4 changes the provider's mapping: some of them stop working, others (`/*`, `attribute.repository_id`, `subject`) would still let other workflows on `main` in. Step 4.5 removes them all.

   `github-deploy` was made by hand, before bootstrap. Bootstrap leaves it alone and creates `github-firebase-deploy` next to it. If this lists a key, it is most likely the one in `FIREBASE_SERVICE_ACCOUNT` (step 8.5):

   ```bash
   gcloud iam service-accounts keys list --iam-account=github-deploy@rdvia-b824f.iam.gserviceaccount.com --managed-by=user --project=rdvia-b824f
   ```

5. **What the operator account may do.** Step 4 adds roles and never removes one, so anything extra would stay, unseen by the plan. It should hold `roles/datastore.user` and `roles/firebaseauth.admin` only, and no role should be granted straight to a `principal…` member:

   ```bash
   gcloud projects get-iam-policy rdvia-b824f --flatten="bindings[].members" --filter="bindings.members~'operator-admin@|^principal'" --format="table(bindings.role,bindings.members)"
   ```

   It should have no key either:

   ```bash
   gcloud iam service-accounts keys list --iam-account=operator-admin@rdvia-b824f.iam.gserviceaccount.com --managed-by=user --project=rdvia-b824f
   ```

   Remove an extra role with `gcloud projects remove-iam-policy-binding rdvia-b824f --member=… --role=…`, and a key with `gcloud iam service-accounts keys delete`, once you know nothing uses it.

6. **Image repository.** It should answer `NOT_FOUND`, because step 4 creates it. If it exists, import it after the `init` of step 4.3 (`terraform import -var-file=envs/staging.tfvars google_artifact_registry_repository.rdvia projects/rdvia-b824f/locations/europe-west1/repositories/rdvia`):

   ```bash
   gcloud artifacts repositories describe rdvia --location=europe-west1 --project=rdvia-b824f
   ```

7. **Sign-in and the eight secrets.** Email/Password and Google must be on ([test environment, 1.2](test-environment.md#12-turn-on-sign-in)), and every secret of [1.4](test-environment.md#14-save-the-secrets) listed here:

   ```bash
   gcloud secrets list --project=rdvia-b824f --format="value(name)"
   ```

8. **The organization.** The project belongs to an organization that Rdvia doesn't control, and its administrators can restrict it. Look at who may be granted access; if this isn't allowed to you, go on, and step 6 will show a problem:

   ```bash
   gcloud org-policies describe iam.allowedPolicyMemberDomains --project=rdvia-b824f --effective
   ```

   A list of allowed customers instead of `allowAll` means that new public functions may be refused ([section 10](#10-if-something-fails)).

## 4. Bootstrap: identity, service accounts, state bucket

`infra/terraform/bootstrap` turns on the APIs, adopts the identity pool and the operator account, and creates the other service accounts, the bucket for the main module's state and the voice image repository.

1. 💰 Create the bucket for bootstrap's own state (a few kilobytes). If the name is taken, choose another: only the file of the next step names it.

   ```bash
   gcloud services enable serviceusage.googleapis.com cloudresourcemanager.googleapis.com storage.googleapis.com --project=rdvia-b824f
   ```

   ```bash
   gcloud storage buckets create gs://rdvia-b824f-tfstate-bootstrap --project=rdvia-b824f --location=EU --uniform-bucket-level-access --public-access-prevention
   ```

   ```bash
   gcloud storage buckets update gs://rdvia-b824f-tfstate-bootstrap --versioning
   ```

2. Fill in the two files (git-ignored). Check the repository's ids against the defaults in `variables.tf` with `gh api repos/rdvia-tn/rdvia --jq '.id, .owner.id'`.

   ```bash
   cd infra/terraform/bootstrap
   ```

   ```bash
   cp envs/staging.tfvars.example envs/staging.tfvars && cp envs/staging.backend.hcl.example envs/staging.backend.hcl
   ```

   Set `billing_account_id` to the account of step 3.1, the same as in step 7: it lets the Terraform workflow read the budget. Granting that needs the Billing Account Administrator role. If you can't get it, leave `billing_account_id` out of **both** files and create the budget in the console.

3. Plan, and read it before you apply. It must say **3 to import** and **0 to destroy**. The only changes may be to the three imported resources:

   ```bash
   terraform init -backend-config=envs/staging.backend.hcl
   ```

   ```bash
   terraform plan -var-file=envs/staging.tfvars -out=tfplan
   ```

   ```bash
   terraform apply tfplan
   ```

   A first apply can stop on "service account … does not exist" or "API has not been used": wait five minutes, then plan and apply again. Between the change of the provider and the new grants, Platform admin runs fail: don't start one during the apply.

4. Copy what it created into the GitHub environment:

   ```bash
   terraform output -json github_environment_variables | jq -r 'to_entries[] | "\(.key) \(.value)"' | while read -r name value; do gh variable set "$name" -R rdvia-tn/rdvia --env staging --body "$value" < /dev/null; done
   ```

   ```bash
   gh variable list -R rdvia-tn/rdvia --env staging
   ```

   ```bash
   cd ../../..
   ```

5. **Check the sign-in now**, with the one workflow that already worked: **Actions → Platform admin → Run workflow**, target `staging`, action `list`. It must say "acts on the project rdvia-b824f" and succeed (new grants can take 10 minutes). Then remove every old member you wrote down in steps 3.3 and 3.4, each with its own account and role. Keep the ones that contain `attribute.deployment`. For the operator account:

   ```bash
   gcloud iam service-accounts remove-iam-policy-binding operator-admin@rdvia-b824f.iam.gserviceaccount.com --project=rdvia-b824f --role=roles/iam.workloadIdentityUser --member="<old member>"
   ```

## 5. GitHub variables

**In the `staging` environment:**

| Variable                                                                                                                                     | Value                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `GCP_WIF_PROVIDER`, `GCP_PROJECT_ID`, `GCP_DEPLOY_SA`, `GCP_TERRAFORM_SA`, `GCP_OPERATOR_ADMIN_SA`, `GCP_VOICE_PUSHER_SA`, `TF_STATE_BUCKET` | done in step 4                                                                      |
| `HOSTING_SITE`                                                                                                                               | `rdvia-b824f`. Without it the switch of step 8 leaves the landing page undeployed   |
| `VITE_*`                                                                                                                                     | nothing to do: the repository's values are those of `rdvia-b824f`, and it uses them |

```bash
gh variable set HOSTING_SITE -R rdvia-tn/rdvia --env staging --body rdvia-b824f
```

**In the repository**, because a job-level `if` cannot see environment variables ([docs](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts)):

| Variable                       | Value                                                                    | When            |
| ------------------------------ | ------------------------------------------------------------------------ | --------------- |
| `GCP_WIF_PROVIDER`             | keep the current value: it only switches the workflows on                | already there   |
| `FIREBASE_PROJECT_ID`          | keep `rdvia-b824f`: PR previews use it                                   | already there   |
| `TF_STATE_BUCKET`              | `rdvia-b824f-tfstate`: it only switches `terraform.yml` on               | now             |
| `FUNCTIONS_STAGING_PROJECT_ID` | `rdvia-b824f`: **the switch**, every push to `main` deploys from then on | step 8, not now |

```bash
gh variable set TF_STATE_BUCKET -R rdvia-tn/rdvia --body rdvia-b824f-tfstate
```

**Leave these unset for now:**

- `FUNCTIONS_PROD_PROJECT_ID`: production has no project yet. Never set it to `rdvia-b824f`.
- `DEPLOY_STORAGE_RULES`: until the project has a default Storage bucket.
- `VOICE_IMAGE`: until you deploy the voice worker ([guide](../voice-deploy.md)). Its value is the bootstrap output `voice_image`.
- `EAS_PROJECT_ID`, `EXPO_OWNER` and the `EXPO_TOKEN` secret: mobile builds, nothing to do with staging.

## 6. One backend deploy by hand

💰 Do it even if the functions are already deployed. An owner's deploy grants roles to Google's service agents, lets the functions read each secret, and asks how long to keep build images. CI can do none of that. On an up-to-date `main`:

```bash
pnpm turbo run build --filter=@rdvia/functions...
```

```bash
pnpm --filter @rdvia/infra exec firebase deploy --only functions,firestore:rules,firestore:indexes --project rdvia-b824f
```

- "How many days do you want to keep container images": accept the default. If it didn't ask, run `pnpm --filter @rdvia/infra exec firebase functions:artifacts:setpolicy --location europe-west1 --project rdvia-b824f`.
- "Permission denied" on a Firestore trigger (Eventarc): a new service agent needs a few minutes. Run the deploy again ([docs](https://docs.cloud.google.com/eventarc/docs/troubleshooting)).
- If it offers to delete field overrides or indexes, answer **No**.

Check the backend and the site, 8 checks:

```bash
pnpm --filter @rdvia/infra smoke -- --project rdvia-b824f --dashboard https://rdvia-b824f.web.app/app/
```

## 7. Monitoring, backups and budget

After the backend deploy, because the uptime check would report `/health` as down before it.

1. Fill in the two files: `alert_emails` and `billing_account_id` (and `firestore_location`, if step 3.2 did not say `eur3`). The first two are personal: never commit them. If you left `billing_account_id` out in step 4.2, leave it out here too.

   ```bash
   cd infra/terraform
   ```

   ```bash
   cp envs/staging.tfvars.example envs/staging.tfvars && cp envs/staging.backend.hcl.example envs/staging.backend.hcl
   ```

   `staging.backend.hcl` needs no change: it names `rdvia-b824f-tfstate`, the bucket bootstrap created.

2. 💰 Plan, read it, apply. The plan must **import** `google_firestore_database.default`, never replace or destroy it: the real waitlist is in it.

   ```bash
   terraform init -backend-config=envs/staging.backend.hcl
   ```

   See whether the database already has backup schedules. Firestore allows one daily and one weekly, so adopt an existing one before you plan (for a daily one: `google_firestore_backup_schedule.daily[0]`):

   ```bash
   gcloud firestore backups schedules list --database='(default)' --project=rdvia-b824f
   ```

   ```bash
   terraform import -var-file=envs/staging.tfvars 'google_firestore_backup_schedule.weekly[0]' '<name shown by the list>'
   ```

   ```bash
   terraform plan -var-file=envs/staging.tfvars -out=tfplan
   ```

   ```bash
   terraform apply tfplan
   ```

   An adopted schedule changes new backups only: the existing ones keep their old expiry. Once newer backups are `READY`, 🔒 delete those that would outlive the 8 weeks of the [privacy register](../privacy/processing-register.md) (`gcloud firestore backups list`, then `gcloud firestore backups delete`). On `rdvia-b824f` these are the four of December 2026, the first one by 2027-01-31.

   It takes 10 minutes or more: one TTL policy per collection group. `waitlist` is not one of them. "Cannot find metric(s) that match type": new log-based metrics take up to 10 minutes to be usable. Wait, then plan and apply again.

3. Give the workflow the same file, then check that CI agrees:

   ```bash
   gh secret set TFVARS -R rdvia-tn/rdvia --env staging < envs/staging.tfvars
   ```

   ```bash
   cd ../..
   ```

   **Actions → Terraform → Run workflow**: target `staging`, **apply** unticked. It must end with "No changes". A missing permission shows here ([section 10](#10-if-something-fails)).

4. In the [Cloud console](https://console.cloud.google.com/monitoring/dashboards?project=rdvia-b824f), open the dashboard and check that it shows data. In **Billing → Budgets & alerts**, check the budget. It warns, it never stops spending ([docs](https://docs.cloud.google.com/billing/docs/how-to/budgets)).

## 8. Flip the switch

1. From now on every push to `main` deploys the functions, the rules, the indexes, the landing page and the app with `deploy.yml`, and `firebase-hosting-merge.yml` skips its deploy. Previews on pull requests don't change:

   ```bash
   gh variable set FUNCTIONS_STAGING_PROJECT_ID -R rdvia-tn/rdvia --body rdvia-b824f
   ```

2. Deploy now instead of waiting for a merge, and follow it:

   ```bash
   gh workflow run deploy.yml -R rdvia-tn/rdvia --ref main -f target=staging
   ```

   The run must deploy `functions`, `firestore:rules`, `firestore:indexes` and `hosting:landing`, and pass its smoke tests.

3. **By hand**, because no smoke test signs in. With a test email and a test number only:
   - open `https://rdvia-b824f.web.app`, join the waitlist, check the entry in the `waitlist` collection, then delete **that one entry**;
   - sign up at `/app/` with email, then with Google;
   - make yourself an operator (**Actions → Platform admin**, target `staging`), approve the account, create a business and book an appointment.

4. At the next merge, check that **Deploy** ran and that the `deploy` job of **Deploy to Firebase (live)** was skipped.
5. **Reduce the old deploy key.** Every branch can use the JSON key of the previews (`FIREBASE_SERVICE_ACCOUNT`), and it can still change the rules that protect the waitlist. `deploy.yml` deploys the rules now. List the accounts that can: `github-firebase-deploy` (new) keeps the role, the key's account loses it. That should be `github-deploy`, if step 3.4 showed a key on it:

   ```bash
   gcloud projects get-iam-policy rdvia-b824f --flatten="bindings[].members" --filter="bindings.role=roles/firebaserules.admin" --format="value(bindings.members)"
   ```

   ```bash
   gcloud projects remove-iam-policy-binding rdvia-b824f --role=roles/firebaserules.admin --member=serviceAccount:github-deploy@rdvia-b824f.iam.gserviceaccount.com
   ```

   Previews only publish the site, so they keep working. If the account isn't listed, look for a broader role (`roles/editor`, `roles/firebase.admin`) and replace it with the roles of [infra/README.md](../../infra/README.md#deploy-cicd), without Firebase Rules Admin.

6. Close the loop: tick off #19 and #20, and update `docs/status.md`.

**To go back:** give the old key's account its role again, or its deploy stops at the rules, then delete the switch. The next merge deploys the rules, the landing page and the app the old way; the functions are deployed by hand:

```bash
gcloud projects add-iam-policy-binding rdvia-b824f --role=roles/firebaserules.admin --member=serviceAccount:github-deploy@rdvia-b824f.iam.gserviceaccount.com
```

```bash
gh variable delete FUNCTIONS_STAGING_PROJECT_ID -R rdvia-tn/rdvia
```

## 9. Later: production

Before the first pilot business, in a PR and a runbook of its own. What it has to cover:

1. 🔒 **A new project, in an organization Rdvia controls.** `rdvia-b824f` belongs to another organization, whose administrators can restrict it or take it over. Clients' data should not depend on that.
2. **The repo:** a `prod` alias and a site in `.firebaserc`, the project's entry in the app's CSP (`firebase.json`), `services/functions/.env.<project id>`. `infra/tests/environments.test.mjs` checks all three.
3. **The cloud:** bootstrap with `environment = "prod"` and **without** `adopt_existing`, then sections 6 and 7 for the new project. First give the functions a dedicated runtime account (ADR-0025).
4. **GitHub:** every variable of step 5 in the `production` environment, all five `VITE_*` included: a missing one takes the repository's value, which is staging's. Then `FUNCTIONS_PROD_PROJECT_ID`. From then on don't delete `FUNCTIONS_STAGING_PROJECT_ID` or the repository's `GCP_WIF_PROVIDER`: nothing would deploy staging.
5. **The landing page:** commit production's web config in `apps/landing/firebase-config.js`. `landing-config.mjs` then points staging's copy and the PR previews at staging, and turns their analytics off.
6. **The waitlist:** move the sign-ups to production ([export and import between projects](https://firebase.google.com/docs/firestore/manage-data/move-data), collection `waitlist`), compare the counts, then 🔒 delete them from staging. Backups and point-in-time recovery keep copies until they expire.

## 10. If something fails

| What you see                                                   | Likely cause and fix                                                                                                                                                                                                                                      |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Cannot import non-existent remote object"                     | The pool, the provider or `operator-admin` isn't there (step 3.3).                                                                                                                                                                                        |
| "already exists" (409) in the bootstrap apply                  | A resource was made by hand earlier. Import it with `terraform import -var-file=envs/staging.tfvars <address> <id>`, then plan again. Don't delete a pool: its id stays taken for 30 days.                                                                |
| `deploy.yml` or `terraform.yml` is skipped                     | Not run from `main`, or a **repository** variable of step 5 is missing.                                                                                                                                                                                   |
| The landing page no longer changes after a merge               | `HOSTING_SITE` is missing from the `staging` environment (the run shows a warning), or the functions failed to deploy before it.                                                                                                                          |
| "VITE_… must be …" or "must be of the same project"            | A variable belongs to another project (step 5).                                                                                                                                                                                                           |
| `unauthorized_client` or "rejected by the attribute condition" | The token isn't from `main` of this repository, or the ids in `bootstrap/variables.tf` are wrong.                                                                                                                                                         |
| `iam.serviceAccounts.getAccessToken` denied                    | The account trusts another workflow file or environment (`bootstrap/github.tf`), or the grant is new: wait 10 minutes ([docs](https://docs.cloud.google.com/iam/docs/access-change-propagation)).                                                         |
| The deploy is denied a permission                              | The message names it. Find the smallest role that holds it, add it to `deploy.roles` in `bootstrap/github.tf` and apply bootstrap. Don't add it in the console: the next person won't know.                                                               |
| "Error generating the service identity"                        | Known open point: the Firebase CLI calls it on every functions deploy and the permission isn't documented. Same fix as above.                                                                                                                             |
| "Failed to authenticate, have you run firebase login?" in CI   | Re-run with `--debug` to see the real error ([firebase-tools#10726](https://github.com/firebase/firebase-tools/issues/10726)).                                                                                                                            |
| A deploy fails after a new `defineSecret` was merged           | Create the secret, then deploy once by hand as an owner (step 6): CI may not grant access to secrets.                                                                                                                                                     |
| "is linked to multiple sites"                                  | `HOSTING_SITE` differs from the `landing` target of `.firebaserc`.                                                                                                                                                                                        |
| Terraform in CI is denied `datastore.*`                        | The custom role is missing a permission. Add it to `database_settings` in `bootstrap/github.tf`. Last resort: `roles/datastore.owner`, which can also read every document.                                                                                |
| Terraform in CI is denied `billing.budgets.*`                  | `billing_account_id` is missing from `bootstrap/envs/staging.tfvars`. Set it and apply bootstrap (step 4).                                                                                                                                                |
| "Error acquiring the state lock"                               | A run was cancelled. Make sure none is active, then `terraform force-unlock <lock id>`.                                                                                                                                                                   |
| A function can't be made public                                | An organization policy restricts who can be granted access ([domain restricted sharing](https://docs.cloud.google.com/resource-manager/docs/organization-policy/restricting-domains)). The organization's administrator has to allow it for this project. |

**To stop all spending:** unlinking billing (`gcloud billing projects unlink rdvia-b824f`) also stops the functions, and the Firestore and Hosting limits of the free plan then apply to the public page. Never delete this project: the waitlist goes with it.

## 11. Not proven yet

The tests check what we ask Google and GitHub for, not what they answer. Watch these on the first run, then delete the line:

- whether the deploy account may **update a function**. The first run skipped all 12, because nothing in them had changed. The first merge that changes their code shows it ([section 10](#10-if-something-fails));
- the Terraform account's right to change something: its first run only planned;
- the sign-in of the voice image account (the deploy, Terraform and operator accounts work);
- that an environment variable wins over a repository variable of the same name. `deploy.yml` stops if it doesn't;
- whether the organization's policies refuse a **new** public function: service accounts, grants and the functions already deployed are fine.
