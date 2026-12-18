import asyncio
import json
import time
from typing import Any, cast

from fastapi.testclient import TestClient

from rdvia_voice.agent_client import EndReason
from rdvia_voice.app import create_app
from rdvia_voice.auth import SIGNATURE_HEADER, sign
from rdvia_voice.call import CallSession, IncomingCall
from rdvia_voice.config import Settings
from rdvia_voice.log import Log

from .fakes import SECRET

SETTINGS = Settings(
    voice_shared_secret=SECRET,
    whatsapp_access_token="tok",
    voice_agent_url="http://127.0.0.1:9/voiceAgent",
    max_calls=1,
)


class FakeSession:
    def __init__(self, call: IncomingCall) -> None:
        self.call = call
        self.stopped: list[EndReason] = []
        self._done = asyncio.Event()

    async def run(self) -> None:
        await self._done.wait()

    async def stop(self, reason: EndReason) -> None:
        self.stopped.append(reason)
        self._done.set()


def post(client: TestClient, path: str, body: dict[str, Any], secret: str = SECRET) -> Any:
    raw = json.dumps(body).encode()
    header = sign(secret, path, raw, int(time.time() * 1000))
    return client.post(path, content=raw, headers={SIGNATURE_HEADER: header, "Content-Type": "application/json"})


CALL = {"callId": "c1", "providerCallId": "wacid.1", "phoneNumberId": "pn1", "sdpOffer": "v=0"}


def test_connect_takes_calls_up_to_max_calls_then_terminate_stops_them() -> None:
    sessions: list[FakeSession] = []

    def factory(call: IncomingCall, _: Log) -> CallSession:
        sessions.append(FakeSession(call))
        return cast(CallSession, sessions[-1])

    with TestClient(create_app(SETTINGS, session_factory=factory)) as client:
        assert post(client, "/v1/calls/connect", CALL).status_code == 202
        assert sessions[0].call == IncomingCall("c1", "wacid.1", "pn1", "v=0")
        # A retried connect for the same call is accepted, and does not start a second session.
        assert post(client, "/v1/calls/connect", CALL).status_code == 202
        assert client.get("/health").json() == {"ok": True, "calls": 1, "maxCalls": 1}
        assert post(client, "/v1/calls/connect", {**CALL, "callId": "c2"}).status_code == 503

        res = post(client, "/v1/calls/terminate", {"callId": "c1"})
        assert res.json() == {"ok": True, "found": True}
        assert sessions[0].stopped == ["caller_hung_up"]
        assert post(client, "/v1/calls/terminate", {"callId": "zz"}).json() == {"ok": True, "found": False}


def test_rejects_unsigned_or_invalid_requests() -> None:
    with TestClient(create_app(SETTINGS, session_factory=lambda c, _: cast(CallSession, FakeSession(c)))) as client:
        assert post(client, "/v1/calls/connect", CALL, secret="wrong").status_code == 401
        # A signature for another endpoint is not valid here.
        raw = json.dumps(CALL).encode()
        header = sign(SECRET, "/v1/calls/terminate", raw, int(time.time() * 1000))
        assert client.post("/v1/calls/connect", content=raw, headers={SIGNATURE_HEADER: header}).status_code == 401
        assert post(client, "/v1/calls/connect", {**CALL, "sdpOffer": ""}).status_code == 400
        assert post(client, "/v1/calls/terminate", {}).status_code == 400


def test_terminate_rejects_unsigned_or_invalid_requests() -> None:
    sessions: list[FakeSession] = []

    def factory(call: IncomingCall, _: Log) -> CallSession:
        sessions.append(FakeSession(call))
        return cast(CallSession, sessions[-1])

    with TestClient(create_app(SETTINGS, session_factory=factory)) as client:
        assert post(client, "/v1/calls/connect", CALL).status_code == 202
        body = {"callId": "c1"}
        raw = json.dumps(body).encode()

        assert post(client, "/v1/calls/terminate", body, secret="wrong").status_code == 401
        assert client.post("/v1/calls/terminate", content=raw).status_code == 401
        # A signature for another endpoint is not valid here.
        header = sign(SECRET, "/v1/calls/connect", raw, int(time.time() * 1000))
        assert client.post("/v1/calls/terminate", content=raw, headers={SIGNATURE_HEADER: header}).status_code == 401
        # An expired signature (outside the 5-minute window) is rejected.
        header = sign(SECRET, "/v1/calls/terminate", raw, int(time.time() * 1000) - 301_000)
        assert client.post("/v1/calls/terminate", content=raw, headers={SIGNATURE_HEADER: header}).status_code == 401

        assert sessions[0].stopped == []
        assert client.get("/health").json()["calls"] == 1
