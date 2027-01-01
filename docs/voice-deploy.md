# Voice: staging deploy and alerts (manual steps)

How to run WhatsApp calls (ADR-0011) on a project, staging first. Nothing below is automated or has been run. Each step creates billed resources or touches Meta settings, so do them by hand, in order, and confirm the details in the linked docs (they change often). Replace `<project>`, `<domain>` and `<image>`.

## 1. Prerequisites

- **Plan and APIs.** The project is on the Blaze plan and the functions are already deployed (`infra/README.md`). Enable the extra APIs:
  ```bash
  gcloud services enable compute.googleapis.com artifactregistry.googleapis.com \
    speech.googleapis.com texttospeech.googleapis.com --project <project>
  ```
- **Calling on the number.** The WhatsApp number must have a messaging limit of 2,000 or more ([call settings](https://developers.facebook.com/docs/whatsapp/cloud-api/calling/call-settings)).

## 2. Secrets and functions parameters

- **Shared secret.** `VOICE_SHARED_SECRET` signs requests between the functions and the worker. Create it **before** the next functions deploy, because `whatsappWebhook` now declares it:
  ```bash
  openssl rand -hex 32 | firebase functions:secrets:set VOICE_SHARED_SECRET --data-file=- --project <project>
  ```
- **Parameters.** In `services/functions/.env.<project>`, set:
  - `VOICE_WORKER_URL=https://voice.<domain>`
  - `RECORDINGS_BUCKET=<bucket>` (step 3; leave it empty to never record)
  - optionally `VOICE_MIN_INSTANCES` (warm `voiceAgent`, billed while idle)
- **Deploy.** Redeploy functions, indexes and the Storage rules:
  ```bash
  firebase deploy --only functions,firestore:indexes,storage --project <project>
  ```
- **TTL.** The TTL policies on `expireAt` for `calls` and `voiceCalls` come from Terraform (`infra/terraform`, ADR-0013). Without Terraform, set them with `gcloud firestore fields ttls update expireAt --collection-group=<name> --enable-ttl --project <project>` ([TTL docs](https://firebase.google.com/docs/firestore/ttl)).

## 3. Recordings bucket (only if a business will record calls)

Recordings are personal data. Before turning them on for real clients, confirm with the INPDP (ADR-0011, Consequences).

- **Create the bucket.** Use an EU region, uniform access and no public access, with recordings deleted after 90 days (the same retention as messages):
  ```bash
  gcloud storage buckets create gs://<bucket> --project <project> --location=europe-west1 \
    --uniform-bucket-level-access --public-access-prevention
  echo '{"rule":[{"action":{"type":"Delete"},"condition":{"age":90}}]}' > lifecycle.json
  gcloud storage buckets update gs://<bucket> --lifecycle-file=lifecycle.json
  ```
- **Functions runtime service account.** It reads (signed URLs) and deletes recordings (client deletion):
  - `roles/storage.objectAdmin` on the bucket;
  - permission to sign blobs for v4 signed URLs: **Service Account Token Creator** on itself ([signed URLs](https://cloud.google.com/storage/docs/access-control/signed-urls)).

  Check which account your functions run as (Cloud Run service details) before granting.

## 4. Worker image

- **Registry.** `infra/terraform/bootstrap` creates the repository on staging. It deletes images older than 30 days, except the 10 newest: if the VM runs an older one, deploy a recent tag before you recreate the VM. In a project without bootstrap, create it by hand:
  ```bash
  gcloud artifacts repositories create rdvia --repository-format=docker --location=europe-west1 --project <project>
  ```
- **Build and push.** Use either:
  - the `Voice worker image` workflow (`.github/workflows/voice-image.yml`). It needs:
    - repository variables `VOICE_IMAGE`, e.g. `europe-west1-docker.pkg.dev/<project>/rdvia/voice`, and `GCP_WIF_PROVIDER` (already set, `docs/runbooks/staging-setup.md` section 6);
    - in the `staging` environment, variables `GCP_WIF_PROVIDER` and `GCP_VOICE_PUSHER_SA`: `infra/terraform/bootstrap` creates the account, with **Artifact Registry Writer** on the repository only, and the repository itself. No key (ADR-0014): the job logs in with a short-lived access token ([Artifact Registry: access token](https://cloud.google.com/artifact-registry/docs/docker/authentication#token)).

    Changing GitHub settings is the owner's call.

  - or by hand:
    ```bash
    docker build -t <image>:<tag> services/voice
    docker push <image>:<tag>
    ```

## 5. VM

WebRTC media is UDP, so the worker runs on a Compute Engine VM, not Cloud Run (ADR-0011).

### Service account

```bash
gcloud iam service-accounts create rdvia-voice --display-name="Rdvia voice worker" --project <project>
SA=rdvia-voice@<project>.iam.gserviceaccount.com
for s in VOICE_SHARED_SECRET WHATSAPP_ACCESS_TOKEN; do
  gcloud secrets add-iam-policy-binding $s --member=serviceAccount:$SA \
    --role=roles/secretmanager.secretAccessor --project <project>
done
gcloud projects add-iam-policy-binding <project> --member=serviceAccount:$SA --role=roles/speech.client
gcloud projects add-iam-policy-binding <project> --member=serviceAccount:$SA --role=roles/logging.logWriter
gcloud projects add-iam-policy-binding <project> --member=serviceAccount:$SA --role=roles/artifactregistry.reader
gcloud storage buckets add-iam-policy-binding gs://<bucket> --member=serviceAccount:$SA \
  --role=roles/storage.objectCreator   # only with recordings
```

Text-to-Speech: check in the [Text-to-Speech docs](https://cloud.google.com/text-to-speech/docs) whether the account needs a role beyond the enabled API.

### Address, VM and firewall

```bash
gcloud compute addresses create rdvia-voice --region=europe-west1 --project <project>
gcloud compute instances create rdvia-voice --project <project> --zone=europe-west1-b \
  --machine-type=e2-standard-2 --image-family=debian-12 --image-project=debian-cloud \
  --address=rdvia-voice --service-account=$SA --scopes=cloud-platform --tags=rdvia-voice
gcloud compute firewall-rules create rdvia-voice-web --project <project> \
  --allow=tcp:80,tcp:443 --target-tags=rdvia-voice
gcloud compute firewall-rules create rdvia-voice-media --project <project> \
  --allow=udp:1024-65535 --target-tags=rdvia-voice
```

Notes:

- **Media ports.** The worker's WebRTC stack (aiortc) picks random UDP ports, so the media rule opens the high UDP range. Meta does not publish the source ranges of call media that we could find.
- **CPU.** `e2-standard-2` is a starting point for `MAX_CALLS=4` with Google STT. Measure CPU on staging before raising `MAX_CALLS`.
- **Whisper.** `STT_PROVIDER=whisper` needs a GPU VM instead.
- **Real time.** Measure call latency on staging; Speech-to-Text `eu` and the VM are both in Europe.

### On the VM

Install Docker and Caddy from their official instructions, then add a DNS `A` record `voice.<domain>` pointing to the static address.

**`/etc/caddy/Caddyfile`.** Caddy gets the TLS certificate and is the only public HTTP entry:

```
voice.<domain> {
  reverse_proxy 127.0.0.1:8080
}
```

**`/usr/local/bin/rdvia-voice-env`.** Builds the env file from Secret Manager at each start; root only:

```bash
#!/bin/sh
set -eu
umask 077
{
  echo "VOICE_SHARED_SECRET=$(gcloud secrets versions access latest --secret=VOICE_SHARED_SECRET)"
  echo "WHATSAPP_ACCESS_TOKEN=$(gcloud secrets versions access latest --secret=WHATSAPP_ACCESS_TOKEN)"
  echo "VOICE_AGENT_URL=https://europe-west1-<project>.cloudfunctions.net/voiceAgent"
  echo "WHATSAPP_GRAPH_VERSION=v26.0"
  echo "MAX_CALLS=4"
  echo "RECORDINGS_BUCKET=<bucket or empty>"
  echo "ICE_SERVERS=stun:stun.l.google.com:19302"
  echo "HOST=127.0.0.1"
  echo "PORT=8080"
} > /etc/rdvia-voice.env
```

Notes on the env file:

- Take the real `voiceAgent` URL from the deploy output.
- `HOST=127.0.0.1` keeps the worker behind Caddy, because host networking would otherwise expose it.
- The STUN server gives the worker its public address behind Google's 1:1 NAT.

**Run the container** with host networking, so the WebRTC candidates are the VM's addresses:

```bash
gcloud auth configure-docker europe-west1-docker.pkg.dev
/usr/local/bin/rdvia-voice-env
docker run -d --name rdvia-voice --restart unless-stopped --network host \
  --env-file /etc/rdvia-voice.env <image>:<tag>
curl -s https://voice.<domain>/health      # {"ok":true,"calls":0,"maxCalls":4}
```

**Updates.**

1. Check that `/health` reports `"calls":0`, or accept that the running calls drop.
2. `docker pull`, then `docker rm -f rdvia-voice` and run again.
3. Prefer quiet hours.

## 6. Meta: turn calling on

1. **Webhook field.** In the Meta app's webhook settings, subscribe to the `calls` field, in addition to `messages`.
2. **Enable calling on the number** with the Graph API: `POST /<PHONE_NUMBER_ID>/settings` with `{"calling": {"status": "ENABLED"}}`. Optionally add call hours and call icons. Follow the [call settings reference](https://developers.facebook.com/docs/whatsapp/cloud-api/calling/call-settings) for the current body.
3. **Enable voice in the dashboard.** In **Calls**, the business owner turns on "Answer WhatsApp calls with the assistant". Calls are rejected (and flagged "missed call") until then.
4. **Test.** Call the number from a test WhatsApp account. Check:
   - the call in the dashboard inbox;
   - the worker logs (`call taken`, `call answered`, `call finished`);
   - the call record (`status: completed`).

## 7. Alerts (Cloud Monitoring)

**Uptime check.** In Monitoring, go to **Uptime checks** and create one on `https://voice.<domain>/health`. Alert after 2 failed regions.

**Worker logs in Cloud Logging.** The worker writes one JSON object per line to stdout (`severity`, `message`, `callId`, `correlationId`). Two ways to collect them:

- the Ops Agent, with a logging receiver for the Docker container logs and a JSON parser;
- Docker's `gcplogs` log driver.

Check that `severity` and `message` arrive as fields ([Ops Agent logging](https://cloud.google.com/logging/docs/agent/ops-agent/configuration#logging-receivers)).

**Log-based alerts.** In the Logs Explorer, enter a query, then **Create alert**:

| Alert                                                     | Query                                                                             |
| --------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Worker failed a call                                      | `jsonPayload.message="voice call failed"`                                         |
| Functions could not hand a call to the worker (down/full) | `resource.type="cloud_run_revision" jsonPayload.message="voice forward failed"`   |
| voiceAgent request failed                                 | `resource.type="cloud_run_revision" jsonPayload.message="voice call failed"`      |
| Worker refused calls because it was full                  | `jsonPayload.message="call refused: worker full"` (raise `MAX_CALLS` or add a VM) |

**Missed calls.** The dashboard shows them as "Needs attention" with the "missed call" reason.

## Rollback

- **Stop answering calls:** set `VOICE_WORKER_URL` to empty and redeploy the functions. Calls are then rejected and flagged as missed calls. The faster option is to turn voice off per business in the dashboard.
- **Stop calls at Meta:** disable calling on the number (`"status": "DISABLED"`).
