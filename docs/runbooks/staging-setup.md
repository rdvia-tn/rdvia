# Runbook: create staging and turn on keyless deploys

From nothing to `deploy.yml` deploying every merge to `rdvia-staging` ([#19](https://github.com/rdvia-tn/rdvia/issues/19), [#20](https://github.com/rdvia-tn/rdvia/issues/20)). Everything here is done by hand, once, by the person who owns the Google Cloud project and administers the GitHub repository. The choices are explained in [ADR-0025](../adr/0025-staging-and-keyless-bootstrap.md).

Do the steps in order. 💰 = can cost money. 🔒 = cannot be undone.

**Nothing below has been run on a real project yet.** What the repo's tests cannot prove is listed in [section 11](#11-not-proven-yet). When a step differs from what you see, fix this page in the same PR.

## 0. Tools, and reserve the project id

Node 24 with pnpm, Terraform 1.17.3, [`gcloud`](https://docs.cloud.google.com/sdk/docs/install), [`gh`](https://cli.github.com/) and `jq`. Run every command from the repo root unless it says otherwise.

```bash
gcloud auth login
```

```bash
gcloud auth application-default login
```

```bash
pnpm install
```

```bash
pnpm --filter @rdvia/infra exec firebase login
```

🔒 Create the project **before merging the PR that names it**: ids are global, and one that somebody used can never be used again ([docs](https://docs.cloud.google.com/resource-manager/docs/creating-managing-projects)). Add `--organization=<id>` if you have a Google Cloud organization. If Google asks for the Terms of Service, accept them in the [console](https://console.cloud.google.com/) first.

```bash
gcloud projects create rdvia-staging --name="Rdvia staging"
```

**If the id is taken**, pick another and replace it everywhere before merging:

```bash
git grep -l rdvia-staging
```

Rename `services/functions/.env.rdvia-staging` to match. `pnpm --filter @rdvia/infra test` checks that the files agree.

## 1. GitHub: make the repository public

Environments with required reviewers and branch protection need a public repository or a paid plan ([docs](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)).

1. **Merge the PR that added this page first.** It keeps email addresses and the billing account out of the logs.
2. **Scan the whole history for secrets**, from a full clone, for example with [gitleaks](https://github.com/gitleaks/gitleaks). The only expected hit is the Firebase web API key in `apps/landing/firebase-config.js`, which is [public by design](https://firebase.google.com/docs/projects/api-keys). Revoke anything else before you continue: deleting the commit is not enough.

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

## 2. GitHub: two environments, and move the operator role to `production`

Today the `staging` target of **Platform admin** acts on `rdvia-b824f`, the production project. Move it before the staging values replace it.

1. Create both environments. `main` is the only branch that may use them, and you approve each production run:

   ```bash
   for env in staging production; do
     reviewers='[]'
     if [ "$env" = production ]; then reviewers="[{\"type\":\"User\",\"id\":$(gh api user --jq .id)}]"; fi
     gh api -X PUT "repos/rdvia-tn/rdvia/environments/$env" --input - <<< "{\"reviewers\":$reviewers,\"deployment_branch_policy\":{\"protected_branches\":false,\"custom_branch_policies\":true}}"
     gh api -X POST "repos/rdvia-tn/rdvia/environments/$env/deployment-branch-policies" -f name=main -f type=branch
   done
   ```

2. Give `production` its own values:

   ```bash
   gh variable set GCP_WIF_PROVIDER -R rdvia-tn/rdvia --env production --body projects/764247795642/locations/global/workloadIdentityPools/github/providers/rdvia
   ```

   ```bash
   gh variable set GCP_PROJECT_ID -R rdvia-tn/rdvia --env production --body rdvia-b824f
   ```

   ```bash
   gh variable set GCP_OPERATOR_ADMIN_SA -R rdvia-tn/rdvia --env production --body operator-admin@rdvia-b824f.iam.gserviceaccount.com
   ```

3. See which runs that account trusts:

   ```bash
   gcloud iam service-accounts get-iam-policy operator-admin@rdvia-b824f.iam.gserviceaccount.com --project=rdvia-b824f
   ```

   If the member ends in `attribute.environment/staging`, add the same one for `production`:

   ```bash
   gcloud iam service-accounts add-iam-policy-binding operator-admin@rdvia-b824f.iam.gserviceaccount.com --project=rdvia-b824f --role=roles/iam.workloadIdentityUser --member=principalSet://iam.googleapis.com/projects/764247795642/locations/global/workloadIdentityPools/github/attribute.environment/production
   ```

4. **Actions → Platform admin → Run workflow**: target `production`, action `list`. It must say "acts on the project rdvia-b824f" and succeed. Then remove the `staging` member, if there was one (`remove-iam-policy-binding`, same arguments with `…/staging`).

## 3. Firebase, billing and the database

1. Add Firebase to the project:

   ```bash
   pnpm --filter @rdvia/infra exec firebase projects:addfirebase rdvia-staging
   ```

2. 💰 Link billing. This is what puts the project on the Blaze plan ([docs](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans)):

   ```bash
   gcloud billing accounts list --filter=open=true
   ```

   ```bash
   gcloud billing projects link rdvia-staging --billing-account=<XXXXXX-XXXXXX-XXXXXX>
   ```

3. Use this project's quota for your own commands, and turn on the APIs Terraform needs before it can turn on the others:

   ```bash
   gcloud auth application-default set-quota-project rdvia-staging
   ```

   ```bash
   gcloud services enable serviceusage.googleapis.com cloudresourcemanager.googleapis.com firestore.googleapis.com storage.googleapis.com --project=rdvia-staging
   ```

4. 🔒 Create the database. The location is permanent ([docs](https://firebase.google.com/docs/firestore/locations)):

   ```bash
   gcloud firestore databases create --project=rdvia-staging --location=europe-west1 --type=firestore-native --delete-protection
   ```

   Don't turn on backups in the console: Terraform creates them in step 8.

## 4. Bootstrap: identity, service accounts, state bucket

`infra/terraform/bootstrap` turns on the APIs and creates the identity pool, one service account per workflow, the bucket for the main module's state and the voice image repository.

1. 💰 Create the bucket for bootstrap's own state (a few kilobytes). If the name is taken, choose another: only the file of the next step names it.

   ```bash
   gcloud storage buckets create gs://rdvia-staging-tfstate-bootstrap --project=rdvia-staging --location=EU --uniform-bucket-level-access --public-access-prevention
   ```

   ```bash
   gcloud storage buckets update gs://rdvia-staging-tfstate-bootstrap --versioning
   ```

2. Fill in the two files (git-ignored). Check the repository's ids against the defaults in `variables.tf` with `gh api repos/rdvia-tn/rdvia --jq '.id, .owner.id'`.

   ```bash
   cd infra/terraform/bootstrap
   ```

   ```bash
   cp envs/staging.tfvars.example envs/staging.tfvars && cp envs/staging.backend.hcl.example envs/staging.backend.hcl
   ```

   Set `billing_account_id` to the account of step 3.2, the same as in step 8: it lets the Terraform workflow read the budget. Granting that needs the Billing Account Administrator role. If you can't get it, leave `billing_account_id` out of **both** files and create the budget in the console.

3. Plan, read it, apply. It must only add resources:

   ```bash
   terraform init -backend-config=envs/staging.backend.hcl
   ```

   ```bash
   terraform plan -var-file=envs/staging.tfvars -out=tfplan
   ```

   ```bash
   terraform apply tfplan
   ```

   A first apply can stop on "service account … does not exist" or "API has not been used": wait five minutes, then plan and apply again.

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

## 5. Site, web app, sign-in, App Check, secrets

1. **Hosting site.** The project's default site should already be `rdvia-staging`:

   ```bash
   pnpm --filter @rdvia/infra exec firebase hosting:sites:list --project rdvia-staging
   ```

   If it isn't there:

   ```bash
   pnpm --filter @rdvia/infra exec firebase hosting:sites:create rdvia-staging --project rdvia-staging
   ```

2. **Web app.** The second command prints the values of step 6:

   ```bash
   pnpm --filter @rdvia/infra exec firebase apps:create WEB "Rdvia staging" --project rdvia-staging
   ```

   ```bash
   pnpm --filter @rdvia/infra exec firebase apps:sdkconfig WEB --project rdvia-staging
   ```

3. **Sign-in.** [Firebase console](https://console.firebase.google.com/project/rdvia-staging/authentication) → Authentication → Get started → enable **Email/Password** and **Google**. Under Settings → Authorized domains, check that `rdvia-staging.web.app` is listed.
4. **App Check key** ([docs](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider)). The first command prints the key's name, `projects/<number>/keys/<site key>`. Don't turn on enforcement.

   ```bash
   gcloud recaptcha keys create --project=rdvia-staging --web --display-name="Rdvia staging App Check" --integration-type=score --domains=rdvia-staging.web.app,rdvia-staging.firebaseapp.com
   ```

   ```bash
   pnpm --filter @rdvia/infra exec firebase appcheck:providers:set recaptcha-enterprise --app <app id> --site-key <site key> --project rdvia-staging
   ```

5. **Secrets.** All eight must exist before the functions deploy. Four check signatures, so they get random values. The other four belong to services that are switched off in `services/functions/.env.rdvia-staging`. What each one is for: [test environment runbook, 1.4](test-environment.md#14-save-the-secrets).

   ```bash
   for name in WHATSAPP_APP_SECRET WHATSAPP_VERIFY_TOKEN FLOUCI_PRIVATE_KEY VOICE_SHARED_SECRET; do
     node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))' | pnpm --filter @rdvia/infra exec firebase functions:secrets:set "$name" --data-file - --project rdvia-staging
   done
   ```

   ```bash
   for name in WHATSAPP_ACCESS_TOKEN FLOUCI_PUBLIC_KEY ANTHROPIC_API_KEY EXPO_ACCESS_TOKEN; do
     printf dev-not-configured | pnpm --filter @rdvia/infra exec firebase functions:secrets:set "$name" --data-file - --project rdvia-staging
   done
   ```

## 6. GitHub variables

**In the `staging` environment** (`gh variable set <NAME> -R rdvia-tn/rdvia --env staging --body <value>`):

| Variable                                                                                                                                     | Value                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `GCP_WIF_PROVIDER`, `GCP_PROJECT_ID`, `GCP_DEPLOY_SA`, `GCP_TERRAFORM_SA`, `GCP_OPERATOR_ADMIN_SA`, `GCP_VOICE_PUSHER_SA`, `TF_STATE_BUCKET` | done in step 4                                                     |
| `HOSTING_SITE`                                                                                                                               | `rdvia-staging`, the same as the `landing` target in `.firebaserc` |
| `VITE_FIREBASE_PROJECT_ID`                                                                                                                   | `rdvia-staging`                                                    |
| `VITE_FIREBASE_AUTH_DOMAIN`                                                                                                                  | `rdvia-staging.firebaseapp.com`                                    |
| `VITE_FIREBASE_API_KEY`                                                                                                                      | `apiKey` of step 5.2                                               |
| `VITE_FIREBASE_APP_ID`                                                                                                                       | `appId` of step 5.2                                                |
| `VITE_APPCHECK_SITE_KEY`                                                                                                                     | site key of step 5.4                                               |

Set all five `VITE_*`. The repository already holds production's values under the same names, and a missing one falls back to them. `deploy.yml` refuses that for every one it can recognise, but not for the API key and the App Check key.

**In the repository** (the same command without `--env`), because a job-level `if` cannot see environment variables ([docs](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts)):

| Variable                       | Value                                                                      | When            |
| ------------------------------ | -------------------------------------------------------------------------- | --------------- |
| `GCP_WIF_PROVIDER`             | keep the current value: it only switches the workflows on                  | already there   |
| `TF_STATE_BUCKET`              | `rdvia-staging-tfstate`: it only switches `terraform.yml` on               | now             |
| `FUNCTIONS_STAGING_PROJECT_ID` | `rdvia-staging`: **the switch**, every push to `main` deploys from then on | step 9, not now |

**Leave these unset for now:**

- `FUNCTIONS_PROD_PROJECT_ID`: once set, merges no longer deploy the live landing page (`firebase-hosting-merge.yml` stops and production becomes a manual run). Set it only when `production` is ready for `deploy.yml`.
- `DEPLOY_STORAGE_RULES`: until the project has a default Storage bucket.
- `VOICE_IMAGE`: until you deploy the voice worker ([guide](../voice-deploy.md)). Its value is the bootstrap output `voice_image`.
- `EAS_PROJECT_ID`, `EXPO_OWNER` and the `EXPO_TOKEN` secret: mobile builds, nothing to do with staging.

## 7. First backend deploy, by hand

💰 The first deploy needs an owner: it grants roles to Google's service agents, lets the functions read each secret, and asks how long to keep build images. CI can do none of that. On an up-to-date `main`:

```bash
pnpm turbo run build --filter=@rdvia/functions...
```

```bash
pnpm --filter @rdvia/infra exec firebase deploy --only functions,firestore:rules,firestore:indexes --project rdvia-staging
```

- "How many days do you want to keep container images": accept the default. If it didn't ask, run `pnpm --filter @rdvia/infra exec firebase functions:artifacts:setpolicy --location europe-west1 --project rdvia-staging`.
- "Permission denied" on a Firestore trigger (Eventarc): a new service agent needs a few minutes. Run the deploy again ([docs](https://docs.cloud.google.com/eventarc/docs/troubleshooting)).
- If it offers to delete field overrides or indexes, answer **No**.

Check the backend, 6 checks:

```bash
pnpm --filter @rdvia/infra smoke -- --project rdvia-staging
```

## 8. Monitoring, backups and budget

After the backend deploy, because the uptime check would report `/health` as down before it.

1. Fill in the two files. `alert_emails` and `billing_account_id` are personal: never commit them.

   ```bash
   cd infra/terraform
   ```

   ```bash
   cp envs/staging.tfvars.example envs/staging.tfvars && cp envs/staging.backend.hcl.example envs/staging.backend.hcl
   ```

   `staging.backend.hcl` needs no change: it names `rdvia-staging-tfstate`, the bucket bootstrap created.

2. 💰 Plan, read it, apply. The plan must **import** `google_firestore_database.default`, never replace or destroy it:

   ```bash
   terraform init -backend-config=envs/staging.backend.hcl
   ```

   ```bash
   terraform plan -var-file=envs/staging.tfvars -out=tfplan
   ```

   ```bash
   terraform apply tfplan
   ```

   It takes 20 minutes or more: one TTL policy per collection group. "Cannot find metric(s) that match type": new log-based metrics take up to 10 minutes to be usable. Wait, then plan and apply again.

3. Give the workflow the same file, then check that CI agrees:

   ```bash
   gh secret set TFVARS -R rdvia-tn/rdvia --env staging < envs/staging.tfvars
   ```

   ```bash
   cd ../..
   ```

   **Actions → Terraform → Run workflow**: target `staging`, **apply** unticked. It must end with "No changes". A missing permission shows here ([section 10](#10-if-something-fails)).

4. In the [Cloud console](https://console.cloud.google.com/monitoring/dashboards?project=rdvia-staging), open the dashboard and check that it shows data. In **Billing → Budgets & alerts**, check the budget. It warns, it never stops spending ([docs](https://docs.cloud.google.com/billing/docs/how-to/budgets)).

## 9. Flip the switch

1. Every push to `main` deploys from now on:

   ```bash
   gh variable set FUNCTIONS_STAGING_PROJECT_ID -R rdvia-tn/rdvia --body rdvia-staging
   ```

2. Deploy now instead of waiting for a merge, and follow it:

   ```bash
   gh workflow run deploy.yml -R rdvia-tn/rdvia --ref main -f target=staging
   ```

   The run must deploy `functions`, `firestore:rules`, `firestore:indexes` and `hosting:landing`, and pass its smoke tests.

3. The same checks from your machine, 8 this time:

   ```bash
   pnpm --filter @rdvia/infra smoke -- --project rdvia-staging --dashboard https://rdvia-staging.web.app/app/
   ```

4. **By hand**, because no smoke test signs in. With a test email and a test number only:
   - open `https://rdvia-staging.web.app`, join the waitlist, and check that the entry is in the `waitlist` collection of **rdvia-staging**, not of `rdvia-b824f`;
   - sign up at `/app/` with email, then with Google;
   - make yourself an operator (**Actions → Platform admin**, target `staging`), approve the account, create a business and book an appointment.

5. Close the loop: tick off #19 and #20, and update `docs/status.md`.

## 10. If something fails

| What you see                                                   | Likely cause and fix                                                                                                                                                                                                                                      |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deploy.yml` or `terraform.yml` is skipped                     | Not run from `main`, or a **repository** variable of step 6 is missing.                                                                                                                                                                                   |
| "VITE_… must be …" or "must be of the same project"            | A variable is missing from the `staging` environment and production's value was used. Set it there (step 6).                                                                                                                                              |
| `unauthorized_client` or "rejected by the attribute condition" | The token isn't from `main` of this repository, or the ids in `bootstrap/variables.tf` are wrong.                                                                                                                                                         |
| `iam.serviceAccounts.getAccessToken` denied                    | The account trusts another workflow file or environment (`bootstrap/github.tf`), or the grant is new: wait 10 minutes ([docs](https://docs.cloud.google.com/iam/docs/access-change-propagation)).                                                         |
| The deploy is denied a permission                              | The message names it. Find the smallest role that holds it, add it to `deploy.roles` in `bootstrap/github.tf` and apply bootstrap. Don't add it in the console: the next person won't know.                                                               |
| "Error generating the service identity"                        | Known open point: the Firebase CLI calls it on every functions deploy and the permission isn't documented. Same fix as above.                                                                                                                             |
| "Failed to authenticate, have you run firebase login?" in CI   | Re-run with `--debug` to see the real error ([firebase-tools#10726](https://github.com/firebase/firebase-tools/issues/10726)).                                                                                                                            |
| A deploy fails after a new `defineSecret` was merged           | Create the secret, then deploy once by hand as an owner (step 7): CI may not grant access to secrets.                                                                                                                                                     |
| "is linked to multiple sites"                                  | `HOSTING_SITE` differs from the `landing` target of `.firebaserc`.                                                                                                                                                                                        |
| Terraform in CI is denied `datastore.*`                        | The custom role is missing a permission. Add it to `database_settings` in `bootstrap/github.tf`. Last resort: `roles/datastore.owner`, which can also read every document.                                                                                |
| Terraform in CI is denied `billing.budgets.*`                  | `billing_account_id` is missing from `bootstrap/envs/staging.tfvars`. Set it and apply bootstrap (step 4).                                                                                                                                                |
| "Error acquiring the state lock"                               | A run was cancelled. Make sure none is active, then `terraform force-unlock <lock id>`.                                                                                                                                                                   |
| A function can't be made public                                | An organization policy restricts who can be granted access ([domain restricted sharing](https://docs.cloud.google.com/resource-manager/docs/organization-policy/restricting-domains)). The organization's administrator has to allow it for this project. |

**To stop all spending:** unlink billing (`gcloud billing projects unlink rdvia-staging`), which also stops the functions. 🔒 `gcloud projects delete rdvia-staging` deletes everything after about 30 days, and the id is gone for good.

## 11. Not proven yet

The tests check what we ask Google and GitHub for, not what they answer. Watch these on the first run, then delete the line:

- each service account's roles, above all the deploy account's (`generateServiceIdentity`) and the custom Firestore role;
- the sign-in itself: `attribute.deployment` and GitHub's claims as they arrive;
- that an environment variable wins over a repository variable of the same name. `deploy.yml` stops if it doesn't;
- the roles of the functions' runtime account in an organization that no longer gives it Editor.
