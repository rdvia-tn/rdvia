import time
from collections.abc import Callable
from typing import Any

import aiohttp
import pytest

from rdvia_voice.agent_client import AgentError, VoiceAgentClient

from .fakes import SECRET, FakeVoiceAgent, session_payload


def client(
    http: aiohttp.ClientSession, agent: FakeVoiceAgent, now_ms: Callable[[], int] | None = None
) -> VoiceAgentClient:
    if now_ms is None:
        return VoiceAgentClient(http, agent.url + "/voiceAgent", SECRET, backoff_s=0.01)
    return VoiceAgentClient(http, agent.url + "/voiceAgent", SECRET, now_ms=now_ms, backoff_s=0.01)


async def test_session_turn_and_end_are_signed_and_parsed() -> None:
    def respond(body: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        if body["action"] == "session":
            return 200, session_payload(recordingPath="recordings/b/c.wav")
        if body["action"] == "turn":
            return 200, {"reply": "D'accord", "end": True}
        return 200, {"ok": True}

    agent = await FakeVoiceAgent(respond).start()
    try:
        async with aiohttp.ClientSession() as http:
            c = client(http, agent)
            session = await c.session("call1")
            assert session.tts_voice == "fr-FR-Chirp3-HD-Aoede"
            assert session.recording_path == "recordings/b/c.wav"
            await c.answered("call1")
            reply = await c.turn("call1", 1, "Bonjour")
            assert (reply.text, reply.end) == ("D'accord", True)
            await c.end("call1", "handoff", False)
        assert agent.requests == [
            {"action": "session", "callId": "call1"},
            {"action": "answered", "callId": "call1"},
            {"action": "turn", "callId": "call1", "seq": 1, "text": "Bonjour"},
            {"action": "end", "callId": "call1", "reason": "handoff", "recordingUploaded": False},
        ]
    finally:
        await agent.stop()


async def test_retries_server_errors_and_turns_in_progress_with_the_same_seq() -> None:
    answers = iter([(503, {}), (409, {"error": "turn_in_progress"}), (200, {"reply": "Oui", "end": False})])
    agent = await FakeVoiceAgent(lambda _: next(answers)).start()
    try:
        async with aiohttp.ClientSession() as http:
            reply = await client(http, agent).turn("call1", 3, "Bonjour")
        assert reply.text == "Oui"
        assert [r["seq"] for r in agent.requests] == [3, 3, 3]
    finally:
        await agent.stop()


async def test_retries_inside_the_same_second_are_signed_anew_so_they_are_not_replays() -> None:
    frozen = int(time.time() * 1000)
    answers = iter([(503, {}), (503, {}), (200, {"reply": "Oui", "end": False})])
    agent = await FakeVoiceAgent(lambda _: next(answers)).start()
    try:
        async with aiohttp.ClientSession() as http:
            reply = await client(http, agent, now_ms=lambda: frozen).turn("call1", 3, "Bonjour")
        assert reply.text == "Oui"
        assert len(agent.requests) == 3
    finally:
        await agent.stop()


async def test_does_not_retry_client_errors() -> None:
    agent = await FakeVoiceAgent(lambda _: (409, {"error": "call_not_active"})).start()
    try:
        async with aiohttp.ClientSession() as http:
            with pytest.raises(AgentError) as err:
                await client(http, agent).session("call1")
        assert (err.value.status, err.value.code) == (409, "call_not_active")
        assert len(agent.requests) == 1
    finally:
        await agent.stop()
