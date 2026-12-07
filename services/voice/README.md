# @rdvia/voice: voice worker

Answers WhatsApp calls for Rdvia businesses (ADR-0011). Python 3.13, [Pipecat](https://github.com/pipecat-ai/pipecat) 1.18.0, FastAPI. Every turn of the conversation is answered by the same agent as chat, in `services/functions` (`voiceAgent`). This worker carries audio and speech only.

```
Meta ──calls webhook──▶ whatsappWebhook ──POST /v1/calls/connect (signed)──▶ worker
                                                                              │ pre_accept / accept (Graph)
caller ◀════════════ WebRTC audio (UDP) ════════════▶ SmallWebRTC ─▶ VAD ─▶ STT ─▶ RdviaTurn ─▶ TTS ─▶ caller
                                                                              │
                                             voiceAgent ◀── session / turn / end (signed)
```

## Layout

- `rdvia_voice/app.py`: HTTP API: `POST /v1/calls/connect`, `POST /v1/calls/terminate` (HMAC-signed by the functions), `GET /health`. `MAX_CALLS` caps concurrent calls; beyond it, connect answers 503 and the functions reject the call.
- `rdvia_voice/call.py`: one call:
  1. `session`;
  2. WebRTC answer and pipeline start;
  3. `pre_accept`, media connected, then `accept`;
  4. greeting, turns, time limit and idle timeout;
  5. recording upload and `end`.
- `rdvia_voice/turns.py`: `RdviaTurn`, turn taking: one `voiceAgent` turn per utterance; barge-in stops the bot and drops a stale reply; it hangs up after the last reply has been spoken.
- `rdvia_voice/graph.py`: minimal Calls API client (`pre_accept`, `accept`, `reject`, `terminate`) with a configurable base URL and version.
- `rdvia_voice/agent_client.py`: signed `voiceAgent` client. It retries on 5xx and `turn_in_progress`; turns are idempotent by `seq`.
- `rdvia_voice/auth.py`: the HMAC scheme of `services/functions/src/voice/auth.ts`; both share a test vector.
- `rdvia_voice/speech.py`: Google Speech-to-Text V2 `chirp_3` (`eu`) or local Whisper, and Google TTS Chirp 3 HD voices.
- `rdvia_voice/log.py`: JSON logs with `correlationId` and `callId`. No phone numbers, provider call ids, SDP or utterances. Pipecat's own logs are limited to warnings, without their text.

## Run and test

Needs [uv](https://docs.astral.sh/uv/) 0.11+.

```bash
cd services/voice
uv sync                       # creates .venv from uv.lock
uv sync --extra whisper       # only for STT_PROVIDER=whisper
cp .env.example .env          # local values; never commit .env
pnpm --filter @rdvia/voice test       # = uv run pytest (21 tests, including a whole call over real WebRTC)
pnpm --filter @rdvia/voice lint       # ruff check + ruff format --check
pnpm --filter @rdvia/voice typecheck  # mypy --strict
pnpm --filter @rdvia/voice dev        # worker on 127.0.0.1:8790 with .env
```

The tests need no network or Google credentials. `tests/test_call_flow.py` places a whole call: an aiortc peer acts as the WhatsApp caller, and local fakes stand in for Graph, `voiceAgent` and the speech services.

A real call needs:

- Google credentials: Application Default Credentials, locally from `gcloud auth application-default login`;
- a WhatsApp number with calling enabled (see below);
- a worker reachable from the internet over HTTPS and UDP.

That makes staging the place to try it end to end.

## Configuration

Every variable is documented in `.env.example`. In production:

- **Secrets:** `VOICE_SHARED_SECRET` and `WHATSAPP_ACCESS_TOKEN` come from Secret Manager (the same secrets the functions use).
- **Google APIs:** the VM's service account authenticates them (ADC).
- **Functions side:** set `VOICE_WORKER_URL` to the worker's HTTPS base URL, and the secret `VOICE_SHARED_SECRET`.

## Deploy (staging first)

The worker cannot run on Cloud Run: WebRTC media needs inbound UDP. It runs as a container on one Compute Engine VM in `europe-west1`. The commands are in `docs/voice-deploy.md`. Nothing here creates cloud resources.

## Enabling calls on a number

Calling is enabled per business phone number, with `POST /<PHONE_NUMBER_ID>/settings` and `{"calling": {"status": "ENABLED", ...}}` ([call settings](https://developers.facebook.com/docs/whatsapp/cloud-api/calling/call-settings)).

- The number needs a messaging limit of at least 2,000.
- The app must subscribe to the `calls` webhook field.
- Check the current requirements in Meta's docs before enabling.
