"""One WhatsApp call, from the forwarded SDP offer to the end report (ADR-0011).

1. ``voiceAgent`` ``session``: language, voices, greeting, recording path. An unknown or closed call is rejected.
2. Answer the offer with a ``SmallWebRTCConnection`` and start the pipeline, so the media connection can come up.
3. ``pre_accept`` with the SDP answer, wait for the media connection, then ``accept``, in the order Meta documents
   (https://developers.facebook.com/docs/whatsapp/cloud-api/calling/user-initiated-calls); report ``answered``.
4. Greet, then run turns until the caller hangs up, the agent ends the call, the time limit or the idle timeout.
5. Upload the recording if the call is recorded, and report the end to ``voiceAgent``.
"""

import asyncio
from collections.abc import Callable
from dataclasses import dataclass

from pipecat.audio.vad.silero import SileroVADAnalyzer
from pipecat.audio.vad.vad_analyzer import VADParams
from pipecat.frames.frames import (
    BotSpeakingFrame,
    EndFrame,
    TranscriptionFrame,
    TTSSpeakFrame,
    VADUserStartedSpeakingFrame,
)
from pipecat.pipeline.pipeline import Pipeline
from pipecat.pipeline.worker import PipelineParams, PipelineWorker
from pipecat.processors.audio.audio_buffer_processor import AudioBufferProcessor
from pipecat.processors.audio.vad_processor import VADProcessor
from pipecat.processors.frame_processor import FrameProcessor
from pipecat.transports.base_transport import TransportParams
from pipecat.transports.smallwebrtc.connection import SmallWebRTCConnection
from pipecat.transports.smallwebrtc.transport import SmallWebRTCTransport
from pipecat.workers.runner import WorkerRunner

from .agent_client import AgentError, EndReason, Reply, Session, VoiceAgentClient
from .config import Settings
from .graph import GraphCalls, filter_sdp
from .log import Log
from .recording import RecordingStore, to_wav
from .turns import RdviaTurn

SpeechFactory = Callable[[Session], tuple[FrameProcessor, FrameProcessor]]


@dataclass(frozen=True)
class IncomingCall:
    call_id: str
    provider_call_id: str
    phone_number_id: str
    sdp_offer: str


class _CallTurns:
    def __init__(self, agent: VoiceAgentClient, call_id: str) -> None:
        self._agent = agent
        self._call_id = call_id

    async def turn(self, seq: int, text: str) -> Reply:
        return await self._agent.turn(self._call_id, seq, text)


class CallSession:
    def __init__(
        self,
        call: IncomingCall,
        *,
        settings: Settings,
        graph: GraphCalls,
        agent: VoiceAgentClient,
        speech: SpeechFactory,
        recordings: RecordingStore | None,
        log: Log,
    ) -> None:
        self.call = call
        self._settings = settings
        self._graph = graph
        self._agent = agent
        self._speech = speech
        self._recordings = recordings
        self._log = log
        self._reason: EndReason | None = None
        self._worker: PipelineWorker | None = None
        self._aborted = asyncio.Event()
        self._accepted = False
        self._hanging_up = False

    async def run(self) -> None:
        uploaded = False
        try:
            try:
                session = await self._agent.session(self.call.call_id)
            except AgentError as err:
                self._log.warn("call session refused", status=err.status, code=err.code)
                await self._provider("reject")
                self._reason = "error"
                return
            uploaded = await self._run_media(session)
        except Exception:
            self._log.error("voice call failed", exc=True)
            self._reason = "error"
            await self._provider("terminate" if self._accepted else "reject")
        finally:
            reason: EndReason = self._reason or "error"
            try:
                await self._agent.end(self.call.call_id, reason, uploaded)
            except AgentError as err:
                self._log.error("voice end report failed", status=err.status, code=err.code)
            self._log.info("call finished", reason=reason, recorded=uploaded)

    async def stop(self, reason: EndReason) -> None:
        """Meta ended the call (terminate webhook) or the worker shuts down."""
        if self._reason is None:
            self._reason = reason
        self._aborted.set()
        if self._worker is not None:
            await self._worker.cancel()

    async def _provider(self, action: str) -> bool:
        if action not in ("reject", "terminate"):
            raise ValueError(action)
        ok = await self._graph.action(
            self.call.phone_number_id,
            self.call.provider_call_id,
            "reject" if action == "reject" else "terminate",
        )
        if not ok:
            self._log.warn("call action refused", action=action)
        return ok

    async def _run_media(self, session: Session) -> bool:
        s = self._settings
        conn = SmallWebRTCConnection(ice_servers=list(s.ice_servers) or None)
        await conn.initialize(sdp=self.call.sdp_offer, type="offer")
        answer = conn.get_answer()
        if not answer or not answer.get("sdp"):
            raise RuntimeError("no SDP answer")
        sdp_answer = filter_sdp(str(answer["sdp"]))

        transport = SmallWebRTCTransport(
            webrtc_connection=conn,
            params=TransportParams(audio_in_enabled=True, audio_out_enabled=True),
        )
        stt, tts = self._speech(session)
        turn = RdviaTurn(
            _CallTurns(self._agent, self.call.call_id),
            handoff_line=session.handoff_line,
            on_hangup=self._hangup,
            log=self._log,
        )
        recorder = (
            AudioBufferProcessor(num_channels=2) if session.recording_path and self._recordings is not None else None
        )
        audio: list[bytes] = []
        rate = {"sample_rate": 16000, "channels": 2}
        if recorder is not None:

            @recorder.event_handler("on_audio_data")
            async def on_audio_data(_: object, pcm: bytes, sample_rate: int, num_channels: int) -> None:
                audio.append(pcm)
                rate.update(sample_rate=sample_rate, channels=num_channels)

        processors: list[FrameProcessor] = [
            transport.input(),
            VADProcessor(vad_analyzer=SileroVADAnalyzer(params=VADParams(stop_secs=0.6))),
            stt,
            turn,
            tts,
            transport.output(),
        ]
        if recorder is not None:
            processors.append(recorder)
        worker = PipelineWorker(
            Pipeline(processors),
            params=PipelineParams(),
            enable_rtvi=False,
            idle_timeout_secs=s.idle_timeout_s,
            idle_timeout_frames=(BotSpeakingFrame, TranscriptionFrame, VADUserStartedSpeakingFrame),
            cancel_on_idle_timeout=False,
        )
        self._worker = worker
        started = asyncio.Event()
        connected = asyncio.Event()

        @worker.event_handler("on_pipeline_started")
        async def on_started(_: object, __: object) -> None:
            started.set()

        @worker.event_handler("on_idle_timeout")
        async def on_idle(_: object) -> None:
            await self._hangup("idle")

        @transport.event_handler("on_client_connected")
        async def on_connected(_: object, __: object) -> None:
            connected.set()

        @transport.event_handler("on_client_disconnected")
        async def on_disconnected(_: object, __: object) -> None:
            if self._reason is None:
                self._reason = "caller_hung_up"
            await worker.cancel()

        runner = WorkerRunner(handle_sigint=False)
        await runner.add_workers(worker)
        run_task = asyncio.create_task(runner.run())
        limit_task: asyncio.Task[None] | None = None
        try:
            if not await self._wait(started, s.connect_timeout_s):
                raise RuntimeError("pipeline did not start")
            if not await self._graph.action(
                self.call.phone_number_id, self.call.provider_call_id, "pre_accept", sdp_answer
            ):
                raise RuntimeError("pre_accept refused")
            if not await self._wait(connected, s.connect_timeout_s):
                raise RuntimeError("media did not connect")
            if not await self._graph.action(
                self.call.phone_number_id, self.call.provider_call_id, "accept", sdp_answer
            ):
                raise RuntimeError("accept refused")
            self._accepted = True
            self._log.info("call answered", language=session.language, recorded=recorder is not None)
            try:
                await self._agent.answered(self.call.call_id)
            except AgentError as err:
                # Turns still work; the call record keeps its ringing status until Meta's terminate.
                self._log.warn("answered report failed", status=err.status, code=err.code)

            if recorder is not None:
                await recorder.start_recording()
            if session.handoff:
                turn.end_after_speaking("handoff")
                await worker.queue_frame(TTSSpeakFrame(session.handoff_line))
            else:
                await worker.queue_frame(TTSSpeakFrame(session.greeting))
            limit_task = asyncio.create_task(self._time_limit(worker, turn, session))
            await run_task
        except BaseException:
            if not run_task.done():
                await worker.cancel()
                await asyncio.gather(run_task, return_exceptions=True)
            raise
        finally:
            if limit_task is not None:
                limit_task.cancel()
            await conn.disconnect()
            self._worker = None

        if self._reason is None:
            self._reason = "caller_hung_up"
        if recorder is None or not audio or not session.recording_path or self._recordings is None:
            return False
        try:
            await self._recordings.upload(
                session.recording_path, to_wav(b"".join(audio), rate["sample_rate"], rate["channels"])
            )
            return True
        except Exception:
            self._log.error("recording upload failed", exc=True)
            return False

    async def _wait(self, event: asyncio.Event, timeout_s: float) -> bool:
        """Wait for an event unless the call is aborted first."""
        waiters = [asyncio.ensure_future(event.wait()), asyncio.ensure_future(self._aborted.wait())]
        try:
            await asyncio.wait(waiters, timeout=timeout_s, return_when=asyncio.FIRST_COMPLETED)
        finally:
            for w in waiters:
                w.cancel()
        if self._aborted.is_set():
            raise asyncio.CancelledError
        return event.is_set()

    async def _time_limit(self, worker: PipelineWorker, turn: RdviaTurn, session: Session) -> None:
        await asyncio.sleep(session.max_duration_s)
        turn.end_after_speaking("max_duration")
        await worker.queue_frame(TTSSpeakFrame(session.handoff_line))

    async def _hangup(self, reason: EndReason) -> None:
        """The worker ends the call: tell Meta, then let the pipeline finish."""
        if self._hanging_up or (self._reason is not None and self._reason != reason):
            return
        self._hanging_up = True
        self._reason = reason
        await self._provider("terminate")
        if self._worker is not None:
            await self._worker.queue_frame(EndFrame())
