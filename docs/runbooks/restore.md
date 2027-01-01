# Runbook: restore Firestore data

When data was lost or damaged: a bad deploy that wrote wrong values, a script run against the wrong project, a deleted business. Setup: [ADR-0013](../adr/0013-production-readiness.md), `infra/terraform/firestore.tf`.

**What exists** (production defaults; staging has no weekly backups, but PITR is on while the real waitlist is there, ADR-0025):

| Source                 | Granularity                         | Kept    | Restores into                                             |
| ---------------------- | ----------------------------------- | ------- | --------------------------------------------------------- |
| Point-in-time recovery | any whole minute                    | 7 days  | a **new** database (clone), or an export to Cloud Storage |
| Daily backup           | one per day (time chosen by Google) | 7 days  | a **new** database                                        |
| Weekly backup (Sunday) | one per week                        | 8 weeks | a **new** database                                        |

Neither restore path overwrites `(default)` in place: Firestore restores and clones always create a new database ([backups](https://firebase.google.com/docs/firestore/backups), [PITR](https://firebase.google.com/docs/firestore/use-pitr)). The functions read `(default)`, so a restore means **copying the right documents back**, or, for a total loss, rebuilding `(default)`.

Targets (not measured yet, see "Drill"): RPO 1 minute with PITR, 24 hours from backups alone; RTO 4 hours.

## 1. Contain

1. Stop the writer. Roll back the bad deploy (revert on `main`, which redeploys staging once `deploy.yml` is on; before that, also [deploy the functions by hand](test-environment.md#2-deploy-the-backend). Once production exists, then run Deploy → production), or pause the trigger: `gcloud scheduler jobs pause` for `sweep`, or `gcloud tasks queues pause` for a task queue.
2. Note the **last good minute** in UTC from the logs (Logs Explorer, filter on the `correlationId` or the command name of the bad change).
3. Write down what is affected: which businesses, which collections.

## 2. Get the old data into a side database

Use PITR when the last good minute is less than 7 days ago. Otherwise use the newest backup taken before it.

**PITR clone** (Firebase CLI ≥ 15, needs `datastore.databases.clone`):

```bash
pnpm --filter @rdvia/infra exec firebase firestore:databases:clone "(default)" "restore-$(date -u +%Y%m%d%H%M)" \
  --snapshot-time "2026-12-07T09:41:00Z" --project <project>
```

`gcloud firestore databases clone --source-database='projects/<project>/databases/(default)' --snapshot-time='…' --destination-database='restore-…'` does the same.

**Backup restore**:

```bash
pnpm --filter @rdvia/infra exec firebase firestore:backups:list --project <project>
pnpm --filter @rdvia/infra exec firebase firestore:databases:restore \
  --backup "projects/<project>/locations/<location>/backups/<backup-id>" \
  --database "restore-$(date -u +%Y%m%d%H%M)" --project <project>
```

The new database appears at once, but it stays unreadable until the operation ends (large databases take a while).

The side database has **no security rules for clients and no TTL policies**: only admin tools can reach it, and nothing in it expires. Delete it once you are done (step 4).

## 3. Copy back what was lost

Read from the side database and write to `(default)` with the Admin SDK, using a reviewed one-off script. Rules for the script:

- **scope** it to the affected business ids and collections; never copy a whole database over live data written since;
- run it first with a `--dry-run` that only counts and prints document paths (no client data in the output);
- write with `set()` per document, so a re-run is harmless;
- copy related documents together: for an appointment, its `slotLocks` and `reminders` too, so the booking invariants hold;
- log the run in the incident notes: who ran it, when, how many documents.

For **total loss of `(default)`**: delete protection makes it unlikely. If it happens anyway, restore the newest backup or PITR clone directly into the database id `(default)`, which is free once the old one is gone. Then re-apply the TTL policies (`terraform apply`; TTL is not part of backups) and redeploy the rules and indexes (Deploy workflow).

## 4. Clean up and check

1. Smoke tests: `pnpm --filter @rdvia/infra smoke -- --project <project>`.
2. Spot-check the affected businesses in the dashboard.
3. Delete the side database: `pnpm --filter @rdvia/infra exec firebase firestore:databases:delete restore-… --project <project>`. It holds personal data, so do not leave it running.
4. Resume paused queues and jobs.
5. Write a short incident note: cause, timeline, data affected, what changes.

## Privacy

A restore can bring back data that a client asked to delete since the restore point (`client.delete`). After copying back, re-run the deletion of every `client.delete` audit entry newer than the restore point (`businesses/{id}/auditLog`, action `client.delete`). Then note it in the incident note.

## Drill (each quarter, on staging)

1. Clone staging at a minute 10 minutes ago (PITR on), or restore the latest daily backup.
2. Time it from start to readable.
3. Copy one test business back with the script.
4. Delete the side database, and record the timings in the incident notes. Those timings are the measured RTO.
