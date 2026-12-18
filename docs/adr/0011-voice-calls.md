---
status: accepted
date: 2026-12-07
decision-makers: [Rdvia tech lead]
---

# Voice: WhatsApp calls answered by a self-hosted Pipecat worker, agent turns in TypeScript

## Context and problem statement

Many Tunisian clients prefer to call. The receptionist must answer calls in Tunisian Arabic (Derja) and French, book with the same rules and tools as on WhatsApp chat, and show the call in the owner's inbox. Phone minutes in Tunisia are expensive through cloud telephony vendors: Twilio's Tunisia price page (October 2026) lists a local number at $120/month and receiving calls at $0.7692/min, before speech or AI costs ([Twilio Tunisia voice pricing](https://www.twilio.com/en-us/voice/pricing/tn)). The team asked for an open-source option.

## Decision drivers

- Cost per call minute for small businesses.
- One agent: the same prompt, tools, tenancy and booking rules as chat (ADR-0007, ADR-0008). The LLM never writes to the database.
- Speech that handles Derja and Derja/French code-switching.
- Privacy (Law 2004-63): minimum data, no phone numbers or utterances in logs, recordings only with notice.
- Only documented third-party behaviour.

## Considered options

**Entry channel**

- **WhatsApp Business Calling API, user-initiated calls** (chosen). "All user-initiated calls are free" ([pricing](https://developers.facebook.com/docs/whatsapp/cloud-api/calling/pricing)), and user-initiated calling is available wherever Cloud API is ([availability](https://developers.facebook.com/docs/whatsapp/cloud-api/calling)). It uses the number and webhook we already run. Limit: calling can only be enabled on a number with a messaging limit of 2,000 or more ([call settings](https://developers.facebook.com/docs/whatsapp/cloud-api/calling/call-settings)).
- PSTN through Twilio ConversationRelay: fastest to build, highest per-minute cost.
- PSTN through a Tunisian carrier SIP trunk into self-hosted SIP: carrier prices and licensing are unknown. Left for later; Pipecat's `SIPTransport` can carry it without changing the agent side.

**Voice framework**

- **Pipecat** (BSD-2-Clause, chosen). It has a WhatsApp calling integration that can be self-hosted (WebRTC peer connection, `SmallWebRTCConnection`), Google Speech-to-Text V2, Google TTS, local Whisper, and a SIP transport for later.
- LiveKit Agents + LiveKit SIP (Apache-2.0). Its Node SDK would run our TypeScript agent in-process. However, its WhatsApp connector runs on LiveKit Cloud only ([connector](https://docs.livekit.io/telephony/connectors/whatsapp.md)), its SIP server does not support SIP REGISTER ([features](https://docs.livekit.io/telephony.md)), and its Google STT/TTS plugins are Python-only.

**Speech**

- STT: **Google Speech-to-Text V2 `chirp_3`, `ar-TN`, location `eu`** is the default. `ar-TN` is listed for `chirp_3` in `eu` ([languages](https://docs.cloud.google.com/speech-to-text/v2/docs/speech-to-text-supported-languages)).
- Local Whisper (faster-whisper) is the alternative, selected with `STT_PROVIDER=whisper` and a CTranslate2 model (`WHISPER_MODEL`).
  - `montachouig/whisper-large-v3-tunisian` is Apache-2.0, but its card publishes no WER, and it is a LoRA adapter: it must be merged into Whisper large-v3 and converted to CTranslate2 before faster-whisper can load it.
  - `TheBiggyBang/whisper-small-tunisian-derja-ct2` is Apache-2.0 and already in CTranslate2 format (WER 30.4 % on its card).
  - The best published WER (`oddadmix/Whisperv3-tunisian-codeswitch`, 17.3 %) has no licence, so it is not usable commercially.
  - We choose between `chirp_3` and Whisper after measuring word error rate on our own recorded calls.
- TTS: **Google Cloud TTS Chirp 3 HD voices** (`ar-XA-Chirp3-HD-Aoede`, `fr-FR-…`, `en-US-…`, [voice list](https://docs.cloud.google.com/text-to-speech/docs/list-voices-and-types)). The Arabic voice speaks Modern Standard Arabic.
  - No open Derja TTS model we found allows commercial use: Habibi-TTS is CC-BY-NC-SA-4.0, and Nouira-Oussema/Tunisian-TTS is CC-BY-NC-4.0. The other Tunisian models found have no licence and are fine-tunes of XTTS-v2.

**Where the agent runs**

- **In `services/functions`, called once per turn** (chosen): the prompt, tools, domain functions, tenancy and logging stay in one place, shared with chat.
- Re-implementing the tools in Python would duplicate the booking rules. Running the LLM in Python with tools that call back to TypeScript would split one agent turn across two services.

## Decision outcome

**Signaling.** Meta sends call webhooks (`field: "calls"`) to the existing `whatsappWebhook`, which verifies `X-Hub-Signature-256` first, as for messages.

- **Routing.** The function maps `metadata.phone_number_id` to the business (`whatsappNumbers`). It stores `businesses/{b}/calls/{callId}` and a global index `voiceCalls/{sha256(callId)}`.
- **Off the webhook request.** The webhook only writes Firestore, queues a `forwardCall` task (Cloud Tasks) and answers 200, so a slow worker never adds to the webhook latency SLO (p95 < 2 s). The SDP offer travels in the task and is not written to Firestore; Cloud Tasks keeps it only until the task finishes (media details, no personal data). If the task can't be queued, the call is removed and the webhook answers 500, so Meta's retry queues it again.
- **`connect` event.** The `forwardCall` task forwards the call id, phone number id and SDP offer to the worker (`POST /v1/calls/connect`) if voice is on for the business and a worker is configured. Otherwise it rejects the call through the Calls API (`action: "reject"`). A full worker gets the call rejected at once. A worker that is down is retried once (2 attempts, 1 to 4 s apart, about 20 s at worst plus dispatch and cold starts, within Meta's 30 to 60 seconds to answer; to measure on staging, #37). Early attempts log `voice forward retry`; the last one logs `voice forward failed`, rejects the call and writes a dead letter. If that reject fails too, the call stays ringing until Meta's terminate records it as missed and flags the team. Only a call still ringing is forwarded or rejected, so a caller who already hung up is a no-op, and a repeated connect task reaches the worker again, which accepts it for a call it already runs.
- **`terminate` event.** The webhook records status and duration from Meta; the `forwardCall` task tells the worker to hang up.
- **Idempotency.** Each event (`callId:event`) is handled once; Meta retries are no-ops.

**Media.** The worker (`services/voice`, Python 3.13, Pipecat 1.18.0, FastAPI) answers with its own small Graph client.

- **Answering.** The client `pre_accept`s, then `accept`s, the SDP answer of a `SmallWebRTCConnection`, as documented in [user-initiated calls](https://developers.facebook.com/docs/whatsapp/cloud-api/calling/user-initiated-calls).
- **Why not Pipecat's `WhatsAppClient`.** It is pinned to Graph v23.0 and graph.facebook.com, so it cannot reach a local mock, and it logs caller numbers.
- **Pipeline:** WebRTC in → Silero VAD → STT → `RdviaTurn` → TTS → WebRTC out, with an optional recorder.
- **Turn taking.** `RdviaTurn` collects final transcripts between VAD start and stop, then asks the agent for a reply. If the caller speaks over the bot, it stops the bot and drops the stale reply.

**Agent turns.** The worker calls the internal HTTP function `voiceAgent` with `session` (call settings, before answering), `answered` (once Meta accepted), `turn {callId, seq, text}` and `end`. A call the worker fails to answer ends as `rejected`, one the caller leaves before the answer as `missed`.

- **Tenancy.** The function finds the business from the call id it stored. The worker never names a business.
- **Turns.** The caller's utterance is stored as an inbound message in the client's WhatsApp conversation (`kind: "voice"`, `callId`). The same `runAgentTurn` runs, with a voice turn context: short spoken sentences, no lists or links, times said in words. The reply is stored as an outbound voice message and returned for TTS. A turn retried with the same `seq` returns the stored reply instead of running the model again.
- **Deposits.** During a call, `request_deposit` sends the payment link as a WhatsApp text if the 24-hour window is open. If it is closed, the conversation is flagged for the team.
- **Handoff.** The bot says the fallback line and hangs up. The conversation is flagged in the inbox.

**Auth between functions and worker.** Requests in both directions are HMAC-SHA256 signed over `timestamp.path.body` with `VOICE_SHARED_SECRET` (Secret Manager). Signatures are rejected outside ±5 minutes, and a signature for one endpoint is not valid on another. `voiceAgent` is deployed with public invoker like the other webhooks, and the HMAC is its authentication.

**Recordings.** Off by default (`settings.voice.recordCalls`).

- When on, the greeting says the call is recorded. The worker uploads a stereo WAV to `RECORDINGS_BUCKET` at the path the function chose (`recordings/{businessId}/{callId}.wav`).
- Owners play recordings through a short-lived signed URL from the `api` command `call.recordingUrl`.
- Deleting a client deletes their recordings.
- Storage rules deny all client access.

**Hosting.** One Compute Engine VM in europe-west1 runs the worker container. It has a public IP, UDP open for WebRTC media, and HTTPS on 443 (Caddy) for `/v1/*`. Cloud Run cannot carry WebRTC media because it has no inbound UDP. A GPU is needed only with `STT_PROVIDER=whisper`. `MAX_CALLS` caps concurrent calls per worker. Alerts: an uptime check on `/health`, plus log-based alerts on `voice call failed` and `voice forward failed`.

**Deferred.** Outbound reminder calls. Business-initiated calls are charged per 6-second pulse. They need the client's call permission, and production numbers may send 1 permission request per day and 2 per week per user ([calling](https://developers.facebook.com/docs/whatsapp/cloud-api/calling)). WhatsApp text reminders (ADR-0009) already cover reminders.

### Consequences

- Good: no per-minute telephony charge for client calls, one agent for chat and voice, transcripts in the existing inbox, and a SIP path open for later.
- Bad: a second language (Python: uv, ruff, mypy, pytest) and a VM to operate. Each turn adds an HTTPS hop to Cloud Functions, so keep `voiceAgent` warm with `VOICE_MIN_INSTANCES` (costs money; 0 by default). The 2,000 messaging-limit prerequisite blocks new numbers. Arabic TTS speaks MSA, not Derja.
- Privacy: voice turns are message bodies (same 90-day TTL). Recordings are personal data stored in the EU bucket, which is a transfer abroad under Law 2004-63, like Firestore (ADR-0003); confirm with INPDP before enabling recordings for real clients.

## More information

- Meta: [Calling API](https://developers.facebook.com/docs/whatsapp/cloud-api/calling), [user-initiated calls](https://developers.facebook.com/docs/whatsapp/cloud-api/calling/user-initiated-calls), [call settings](https://developers.facebook.com/docs/whatsapp/cloud-api/calling/call-settings), [pricing](https://developers.facebook.com/docs/whatsapp/cloud-api/calling/pricing).
- Pipecat: [WhatsApp transport](https://docs.pipecat.ai/api-reference/server/services/transport/whatsapp.md), [SIP transport](https://docs.pipecat.ai/api-reference/server/services/transport/sip.md), [Google STT](https://docs.pipecat.ai/api-reference/server/services/stt/google.md).
- Revisit when a Tunisian SIP trunk is priced, when a commercially licensed Derja TTS appears, or when outbound calls are needed.
