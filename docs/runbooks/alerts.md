# Runbook: alerts

Every alert from `infra/terraform` links here. Start with the alert's **environment** (`[staging]` / `[prod]`) and its time.

The tools:

- **Logs Explorer**. Filter `resource.type="cloud_run_revision"` and add `jsonPayload.correlationId="…"` to follow one request across functions. Logs never hold phone numbers or message text.
- **Monitoring → Dashboards → "Rdvia <env>: overview"**: latency, requests by status, reminders, dead letters, errors.
- **Firestore console**: `deadLetters` (queue, error, `correlationId`, attempts), `webhookEvents` (status).

Severity:

- **CRITICAL**: act now; clients are affected.
- **ERROR**: act today.
- **WARNING**: look within a working day.

## Task dead-lettered (ERROR)

A task ran out of retries; the queue is in the alert labels.

1. Find the newest documents in `deadLetters` with that `queue`. Read `error` and `attempts`, and follow the `correlationId` in the logs.
2. What to do by queue:
   - `processInbound`: the client's conversation is already flagged for the team (`needsAttention`, reason `error`). Make sure someone answers it.
   - `sendReminder`: the reminder was not sent. If the appointment is still ahead, tell the business so they can call the client.
   - `processPayment`: the deposit outcome is unknown. Check the payment in the Flouci dashboard before doing anything with the booking.
   - `sendPush`: a push was lost. Nothing to do for the client; check the push provider status if it repeats.
   - `forwardCall`: the voice worker didn't answer, so the call was rejected and the conversation flagged as a missed call for the team. Check the worker VM (`/health`) if it repeats.
3. Provider outage (WhatsApp, Flouci, Expo, Anthropic)? Check their status pages, then wait it out. A code bug? Fix it, deploy, and replay the payload ids by hand if needed.

## Functions error rate (WARNING)

More than 10 ERROR logs in 5 minutes from one function.

1. In Logs Explorer, filter on that `resource.labels.service_name` and `severity>=ERROR`, then group by `jsonPayload.message`.
2. One message dominating, right after a deploy? Roll back (revert on `main`, then Deploy → production).
3. `command failed` comes with a stack trace. `agent tool failed` comes with the tool name. `inbound processing failed` retries on its own, so look at the dead-letter alert as well.

## Signature rejections (WARNING)

More than 20 refused signatures in 10 minutes. The source label says which endpoint.

- `webhook signature rejected` (WhatsApp): was the Meta app secret rotated? Update `WHATSAPP_APP_SECRET` (`firebase functions:secrets:set`, then redeploy). If nothing was rotated, it is probing: the requests are refused, so just watch the volume.
- `payment webhook signature rejected` (Flouci): the same, for the Flouci keys.
- `voice request signature rejected`: `VOICE_SHARED_SECRET` differs between the functions and the voice worker VM.

## Public endpoints returning 5xx (ERROR)

More than 5 server errors in 5 minutes from one public function.

- `whatsappwebhook`: Meta retries failed deliveries for a while ([webhooks](https://developers.facebook.com/docs/graph-api/webhooks/getting-started)), and the event ids make retries harmless. Fix fast, and messages will arrive late but not get lost. Check Firestore and Cloud Tasks health in the logs.
- `health` returning 503: Firestore did not answer. Check the [Google Cloud status page](https://status.cloud.google.com/).
- Right after a deploy: roll back.

## Health check failing (CRITICAL)

`/health` failed from at least two regions for 2 minutes.

1. Open the URL yourself: `https://europe-west1-<project>.cloudfunctions.net/health`.
2. A 503 with `firestore: error` is a Firestore problem: check the status page. A timeout or 5xx without a body means the function itself failed: check its logs and the latest deploy.
3. Voice worker check: SSH to the VM and look at the container status and logs (`docs/voice-deploy.md`).

## Payment amount mismatch (CRITICAL)

The gateway confirmed an amount different from the deposit. The booking was **not** confirmed. The payment stays `pending`, so the deposit hold can expire and free the slot.

1. Find the `paymentId` in the log entry and look at the payment in Flouci.
2. Do not confirm by hand until the business agrees. Refund through Flouci if needed, then mark it in the dashboard (`payment.markRefunded`).
3. Several in a row point at a pricing bug: check recent changes to services and deposit settings.

## SLO burn-rate alerts

- **webhook-latency, fast burn (CRITICAL)**: webhook answers are slow, and Meta may time out.
  - Check instance counts and cold starts on the dashboard, and the latency of Firestore writes in the logs.
  - Raising min instances costs money: decide with the owner.
- **webhook-latency, slow burn (WARNING)**: a creeping regression. Compare p95 before and after the last deploys.
- **reminder-delivery (fast / slow)**: reminders are failing, missed or late.
  - Look at `reminder failed` logs (`providerCode`) and `sendReminder` dead letters.
  - `reminder missed`: the `sweep` schedule did not run for more than 30 minutes (check Cloud Scheduler and the `sweep` logs). Missed reminders are not sent afterwards.
  - `reminder sent` with `timeliness: "late"`: tasks run late. Check the `sendReminder` queue (backlog, retries) and the `lateMs` values.
  - Common causes: the template was paused or rejected by Meta, the access token expired, or the template name is wrong (`REMINDER_TEMPLATE`).

## After any alert

If clients were affected, write a short incident note: what happened, the impact, the fix, and the follow-up. If the alert was noise, tune its threshold in `infra/terraform` through a PR rather than muting it.
