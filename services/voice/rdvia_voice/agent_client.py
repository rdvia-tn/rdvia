"""Client for the functions' ``voiceAgent`` endpoint (``services/functions/src/voice/agent.ts``).

Every request is signed (``auth.py``) over the logical path ``/voiceAgent``. Requests are retried on network errors,
5xx and ``409 turn_in_progress``: a turn is idempotent by ``(callId, seq)``, so a retry returns the stored reply.
``voiceAgent`` accepts a signature only once (replay protection), so each retry is signed with a later second than
the attempt before it, even when it is sent within the same second.
"""

import asyncio
import json
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal

import aiohttp

from .auth import SIGNATURE_HEADER, sign

VOICE_AGENT_PATH = "/voiceAgent"

EndReason = Literal["caller_hung_up", "handoff", "max_duration", "idle", "error"]


class AgentError(Exception):
    """The endpoint refused the request or stayed unreachable."""

    def __init__(self, status: int | None, code: str | None = None) -> None:
        super().__init__(f"voiceAgent failed: {status} {code}")
        self.status = status
        self.code = code


@dataclass(frozen=True)
class Session:
    language: str
    stt_language: str
    tts_language: str
    tts_voice: str
    greeting: str
    handoff_line: str
    handoff: bool
    recording_path: str | None
    max_duration_s: int


@dataclass(frozen=True)
class Reply:
    text: str
    end: bool


class VoiceAgentClient:
    def __init__(
        self,
        session: aiohttp.ClientSession,
        url: str,
        secret: str,
        *,
        now_ms: Callable[[], int] = lambda: int(time.time() * 1000),
        attempts: int = 3,
        backoff_s: float = 0.5,
        timeout_s: float = 30.0,
    ) -> None:
        self._http = session
        self._url = url
        self._secret = secret
        self._now_ms = now_ms
        self._attempts = attempts
        self._backoff_s = backoff_s
        self._timeout = aiohttp.ClientTimeout(total=timeout_s)

    async def _post(self, payload: dict[str, Any]) -> dict[str, Any]:
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
        status: int | None = None
        code: str | None = None
        signed_s: int | None = None
        for attempt in range(self._attempts):
            if attempt:
                await asyncio.sleep(self._backoff_s * 2 ** (attempt - 1))
            # A new second per attempt gives a new signature; voiceAgent's tolerance covers the few seconds ahead.
            signed_s = max(self._now_ms() // 1000, signed_s + 1 if signed_s is not None else 0)
            headers = {
                "Content-Type": "application/json",
                SIGNATURE_HEADER: sign(self._secret, VOICE_AGENT_PATH, body, signed_s * 1000),
            }
            try:
                async with self._http.post(self._url, data=body, headers=headers, timeout=self._timeout) as res:
                    status = res.status
                    data = await res.json(content_type=None)
            except (aiohttp.ClientError, TimeoutError, ValueError):
                status, code = None, None
                continue
            if status == 200 and isinstance(data, dict):
                return data
            code = data.get("error") if isinstance(data, dict) else None
            retryable = status >= 500 or (status == 409 and code == "turn_in_progress")
            if not retryable:
                break
        raise AgentError(status, code)

    async def session(self, call_id: str) -> Session:
        d = await self._post({"action": "session", "callId": call_id})
        return Session(
            language=str(d["language"]),
            stt_language=str(d["sttLanguage"]),
            tts_language=str(d["ttsLanguage"]),
            tts_voice=str(d["ttsVoice"]),
            greeting=str(d["greeting"]),
            handoff_line=str(d["handoffLine"]),
            handoff=bool(d["handoff"]),
            recording_path=str(d["recordingPath"]) if d.get("recordingPath") else None,
            max_duration_s=int(d["maxDurationSec"]),
        )

    async def answered(self, call_id: str) -> None:
        await self._post({"action": "answered", "callId": call_id})

    async def turn(self, call_id: str, seq: int, text: str) -> Reply:
        d = await self._post({"action": "turn", "callId": call_id, "seq": seq, "text": text})
        return Reply(text=str(d["reply"]), end=bool(d["end"]))

    async def end(self, call_id: str, reason: EndReason, recording_uploaded: bool) -> None:
        await self._post(
            {"action": "end", "callId": call_id, "reason": reason, "recordingUploaded": recording_uploaded}
        )
