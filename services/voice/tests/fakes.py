"""Local stand-ins for Meta's Calls API and the functions' voiceAgent endpoint."""

import json
import time
from collections.abc import Awaitable, Callable
from typing import Any

from aiohttp import web

from rdvia_voice.agent_client import VOICE_AGENT_PATH
from rdvia_voice.auth import SIGNATURE_HEADER, verify

SECRET = "test-secret"


class FakeServer:
    def __init__(self) -> None:
        self.app = web.Application()
        self._runner: web.AppRunner | None = None
        self.url = ""

    async def start(self) -> "FakeServer":
        self._runner = web.AppRunner(self.app)
        await self._runner.setup()
        site = web.TCPSite(self._runner, "127.0.0.1", 0)
        await site.start()
        port = site._server.sockets[0].getsockname()[1]  # type: ignore[union-attr]
        self.url = f"http://127.0.0.1:{port}"
        return self

    async def stop(self) -> None:
        if self._runner:
            await self._runner.cleanup()


class FakeGraph(FakeServer):
    """Records ``POST /<version>/<phone>/calls`` bodies; ``on_action`` can react (e.g. answer the caller's offer)."""

    def __init__(self, success: bool = True) -> None:
        super().__init__()
        self.actions: list[dict[str, Any]] = []
        self.auth: list[str | None] = []
        self.success = success
        self.on_action: Callable[[dict[str, Any]], Awaitable[None]] | None = None
        self.app.router.add_post("/{version}/{phone}/calls", self._calls)

    async def _calls(self, request: web.Request) -> web.Response:
        body = await request.json()
        self.actions.append({**body, "_path": request.path})
        self.auth.append(request.headers.get("Authorization"))
        if self.on_action:
            await self.on_action(body)
        return web.json_response({"success": self.success})


Responder = Callable[[dict[str, Any]], tuple[int, dict[str, Any]]]


class FakeVoiceAgent(FakeServer):
    """Verifies the signature like the functions do, then answers with ``responder``."""

    def __init__(self, responder: Responder) -> None:
        super().__init__()
        self.requests: list[dict[str, Any]] = []
        self.responder = responder
        self.app.router.add_post("/voiceAgent", self._handle)

    async def _handle(self, request: web.Request) -> web.Response:
        raw = await request.read()
        if not verify(SECRET, VOICE_AGENT_PATH, raw, request.headers.get(SIGNATURE_HEADER), int(time.time() * 1000)):
            return web.json_response({"error": "unauthorized"}, status=401)
        body = json.loads(raw)
        self.requests.append(body)
        status, payload = self.responder(body)
        return web.json_response(payload, status=status)


def session_payload(**overrides: Any) -> dict[str, Any]:
    return {
        "language": "fr",
        "sttLanguage": "fr-FR",
        "ttsLanguage": "fr-FR",
        "ttsVoice": "fr-FR-Chirp3-HD-Aoede",
        "greeting": "Bonjour",
        "handoffLine": "Au revoir",
        "handoff": False,
        "recordingPath": None,
        "maxDurationSec": 900,
        **overrides,
    }
