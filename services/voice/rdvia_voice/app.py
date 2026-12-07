"""HTTP API of the worker, called by the functions (ADR-0011). Every ``/v1`` request is HMAC-signed.

- ``POST /v1/calls/connect``: answer a call. 202 once taken (answering continues in the background), 503 when
  ``MAX_CALLS`` calls are running: the functions then reject the call so it never rings unanswered.
- ``POST /v1/calls/terminate``: Meta ended the call.
- ``GET /health``: uptime check.
"""

import asyncio
import json
import time
import uuid
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from functools import partial
from typing import Any

import aiohttp
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from .agent_client import VoiceAgentClient
from .auth import SIGNATURE_HEADER, verify
from .call import CallSession, IncomingCall, SpeechFactory
from .config import Settings
from .graph import GraphCalls
from .log import Log
from .recording import GcsRecordingStore, RecordingStore

SessionFactory = Callable[[IncomingCall, Log], CallSession]


class CallManager:
    def __init__(self, max_calls: int) -> None:
        self._max = max_calls
        self._calls: dict[str, tuple[CallSession, asyncio.Task[None]]] = {}

    @property
    def active(self) -> int:
        return len(self._calls)

    def start(self, session: CallSession) -> bool:
        """Run a call unless the worker is full. A duplicate connect for a running call is accepted as is."""
        call_id = session.call.call_id
        if call_id in self._calls:
            return True
        if len(self._calls) >= self._max:
            return False
        task = asyncio.create_task(session.run())
        self._calls[call_id] = (session, task)
        task.add_done_callback(lambda _: self._calls.pop(call_id, None))
        return True

    async def terminate(self, call_id: str) -> bool:
        entry = self._calls.get(call_id)
        if entry is None:
            return False
        await entry[0].stop("caller_hung_up")
        return True

    async def shutdown(self) -> None:
        for session, _ in list(self._calls.values()):
            await session.stop("error")
        await asyncio.gather(*(task for _, task in self._calls.values()), return_exceptions=True)


def _str(body: dict[str, Any], key: str) -> str | None:
    value = body.get(key)
    return value if isinstance(value, str) and 0 < len(value) <= 256 else None


def create_app(
    settings: Settings,
    *,
    speech: SpeechFactory | None = None,
    recordings: RecordingStore | None = None,
    session_factory: SessionFactory | None = None,
    now_ms: Callable[[], int] = lambda: int(time.time() * 1000),
) -> FastAPI:
    manager = CallManager(settings.max_calls)
    state: dict[str, Any] = {}

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        async with aiohttp.ClientSession() as http:
            state["graph"] = GraphCalls(
                http, settings.graph_base_url, settings.graph_version, settings.whatsapp_access_token
            )
            state["agent"] = VoiceAgentClient(http, settings.voice_agent_url, settings.voice_shared_secret)
            state["recordings"] = recordings or (
                GcsRecordingStore(settings.recordings_bucket) if settings.recordings_bucket else None
            )
            yield
            await manager.shutdown()

    def default_factory(call: IncomingCall, log: Log) -> CallSession:
        factory: SpeechFactory
        if speech is None:
            from .speech import build_speech  # noqa: PLC0415  (Google clients load only when a call needs them)

            factory = partial(build_speech, settings)
        else:
            factory = speech
        return CallSession(
            call,
            settings=settings,
            graph=state["graph"],
            agent=state["agent"],
            speech=factory,
            recordings=state["recordings"],
            log=log,
        )

    make_session = session_factory or default_factory
    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.manager = manager

    async def signed_body(request: Request, path: str) -> dict[str, Any] | None:
        raw = await request.body()
        if not verify(settings.voice_shared_secret, path, raw, request.headers.get(SIGNATURE_HEADER), now_ms()):
            return None
        try:
            body = json.loads(raw)
        except ValueError:
            return None
        return body if isinstance(body, dict) else None

    @app.get("/health")
    async def health() -> dict[str, Any]:
        return {"ok": True, "calls": manager.active, "maxCalls": settings.max_calls}

    @app.post("/v1/calls/connect")
    async def connect(request: Request) -> JSONResponse:
        body = await signed_body(request, "/v1/calls/connect")
        if body is None:
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        call_id = _str(body, "callId")
        provider_call_id = _str(body, "providerCallId")
        phone_number_id = _str(body, "phoneNumberId")
        offer = body.get("sdpOffer")
        if not call_id or not provider_call_id or not phone_number_id or not isinstance(offer, str) or not offer:
            return JSONResponse({"error": "invalid_request"}, status_code=400)
        log = Log(correlationId=str(uuid.uuid4()), callId=call_id)
        session = make_session(IncomingCall(call_id, provider_call_id, phone_number_id, offer), log)
        if not manager.start(session):
            log.warn("call refused: worker full", calls=manager.active)
            return JSONResponse({"error": "busy"}, status_code=503)
        log.info("call taken", calls=manager.active)
        return JSONResponse({"ok": True}, status_code=202)

    @app.post("/v1/calls/terminate")
    async def terminate(request: Request) -> JSONResponse:
        body = await signed_body(request, "/v1/calls/terminate")
        if body is None:
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        call_id = _str(body, "callId")
        if not call_id:
            return JSONResponse({"error": "invalid_request"}, status_code=400)
        found = await manager.terminate(call_id)
        return JSONResponse({"ok": True, "found": found})

    return app
