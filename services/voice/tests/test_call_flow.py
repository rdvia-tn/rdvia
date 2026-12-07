"""A whole call over real WebRTC (aiortc on both ends), with fake Graph, voiceAgent and speech services."""

import asyncio
from typing import Any

import aiohttp
from aiortc import RTCPeerConnection, RTCSessionDescription
from aiortc.mediastreams import AudioStreamTrack
from pipecat.frames.frames import Frame, TTSAudioRawFrame, TTSSpeakFrame, TTSStartedFrame, TTSStoppedFrame
from pipecat.processors.frame_processor import FrameDirection, FrameProcessor

from rdvia_voice.agent_client import Session, VoiceAgentClient
from rdvia_voice.call import CallSession, IncomingCall
from rdvia_voice.config import Settings
from rdvia_voice.graph import GraphCalls
from rdvia_voice.log import Log

from .fakes import SECRET, FakeGraph, FakeVoiceAgent, session_payload


class FakeTTS(FrameProcessor):
    """Speaks every TTSSpeakFrame as half a second of tone, framed like a real TTS service."""

    def __init__(self, said: list[str]) -> None:
        super().__init__()
        self.said = said

    async def process_frame(self, frame: Frame, direction: FrameDirection) -> None:
        await super().process_frame(frame, direction)
        if isinstance(frame, TTSSpeakFrame):
            self.said.append(frame.text)
            await self.push_frame(TTSStartedFrame())
            for _ in range(5):
                tone = b"\x00\x10\x00\xf0" * 800  # 100 ms at 16 kHz
                await self.push_frame(TTSAudioRawFrame(audio=tone, sample_rate=16000, num_channels=1))
            await self.push_frame(TTSStoppedFrame())
            return
        await self.push_frame(frame, direction)


class PassThrough(FrameProcessor):
    async def process_frame(self, frame: Frame, direction: FrameDirection) -> None:
        await super().process_frame(frame, direction)
        await self.push_frame(frame, direction)


class MemoryRecordings:
    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}

    async def upload(self, path: str, wav: bytes) -> None:
        self.objects[path] = wav


class Caller:
    """The WhatsApp side: sends an audio offer, applies the business's answer when Graph receives pre_accept."""

    def __init__(self) -> None:
        self.pc = RTCPeerConnection()
        self.pc.addTrack(AudioStreamTrack())
        self.connected = asyncio.Event()

        @self.pc.on("connectionstatechange")
        async def on_state() -> None:
            if self.pc.connectionState == "connected":
                self.connected.set()

    async def offer(self) -> str:
        await self.pc.setLocalDescription(await self.pc.createOffer())
        return str(self.pc.localDescription.sdp)

    async def on_graph_action(self, body: dict[str, Any]) -> None:
        if body["action"] == "pre_accept":
            await self.pc.setRemoteDescription(RTCSessionDescription(sdp=body["session"]["sdp"], type="answer"))


SETTINGS = Settings(
    voice_shared_secret=SECRET,
    whatsapp_access_token="tok",
    voice_agent_url="",
    connect_timeout_s=10,
    idle_timeout_s=30,
)


async def run_call(
    payload: dict[str, Any], graph_success: bool = True, hang_up_after: float = 1.5
) -> tuple[FakeGraph, FakeVoiceAgent, list[str], MemoryRecordings, Caller]:
    caller = Caller()
    graph = await FakeGraph(success=graph_success).start()
    graph.on_action = caller.on_graph_action

    def respond(body: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        return (200, payload) if body["action"] == "session" else (200, {"ok": True})

    agent = await FakeVoiceAgent(respond).start()
    said: list[str] = []
    recordings = MemoryRecordings()

    def speech(_: Session) -> tuple[FrameProcessor, FrameProcessor]:
        return PassThrough(), FakeTTS(said)

    try:
        async with aiohttp.ClientSession() as http:
            session = CallSession(
                IncomingCall("call1", "wacid.1", "pn1", await caller.offer()),
                settings=SETTINGS,
                graph=GraphCalls(http, graph.url, "v26.0", "tok"),
                agent=VoiceAgentClient(http, agent.url + "/voiceAgent", SECRET, backoff_s=0.01),
                speech=speech,
                recordings=recordings,
                log=Log(callId="call1"),
            )
            task = asyncio.create_task(session.run())
            if graph_success:
                await asyncio.wait_for(caller.connected.wait(), 15)
                await asyncio.sleep(hang_up_after)
                await session.stop("caller_hung_up")  # Meta's terminate webhook, via the functions
            await asyncio.wait_for(task, 20)
    finally:
        await caller.pc.close()
        await graph.stop()
        await agent.stop()
    return graph, agent, said, recordings, caller


async def test_answers_in_documented_order_greets_records_and_reports_the_end() -> None:
    graph, agent, said, recordings, _ = await run_call(session_payload(recordingPath="recordings/b1/call1.wav"))

    assert [a["action"] for a in graph.actions] == ["pre_accept", "accept"]
    sdp = graph.actions[0]["session"]["sdp"]
    assert graph.actions[1]["session"]["sdp"] == sdp
    fingerprints = [line for line in sdp.splitlines() if line.startswith("a=fingerprint:")]
    assert fingerprints and all(line.startswith("a=fingerprint:sha-256") for line in fingerprints)

    assert said == ["Bonjour"]
    assert list(recordings.objects) == ["recordings/b1/call1.wav"]
    assert recordings.objects["recordings/b1/call1.wav"][:4] == b"RIFF"
    assert agent.requests[:2] == [{"action": "session", "callId": "call1"}, {"action": "answered", "callId": "call1"}]
    assert agent.requests[-1] == {
        "action": "end",
        "callId": "call1",
        "reason": "caller_hung_up",
        "recordingUploaded": True,
    }


async def test_a_conversation_with_the_team_gets_the_handoff_line_then_the_worker_hangs_up() -> None:
    graph, agent, said, recordings, _ = await run_call(session_payload(handoff=True), hang_up_after=4)
    assert said == ["Au revoir"]
    assert [a["action"] for a in graph.actions] == ["pre_accept", "accept", "terminate"]
    assert recordings.objects == {}
    assert agent.requests[-1]["reason"] == "handoff"
    assert agent.requests[-1]["recordingUploaded"] is False


async def test_a_refused_pre_accept_rejects_the_call_and_reports_an_error() -> None:
    graph, agent, said, _, _ = await run_call(session_payload(), graph_success=False)
    assert [a["action"] for a in graph.actions] == ["pre_accept", "reject"]
    assert said == []
    assert [r["action"] for r in agent.requests] == ["session", "end"]
    assert agent.requests[-1] == {"action": "end", "callId": "call1", "reason": "error", "recordingUploaded": False}
