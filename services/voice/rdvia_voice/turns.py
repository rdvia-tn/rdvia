"""Turn taking between the caller and the agent (ADR-0011).

``RdviaTurn`` sits between STT and TTS. It collects the caller's final transcripts between VAD start and stop, sends
them as one turn to ``voiceAgent`` and speaks the reply. When the caller speaks over the bot, or before a reply
arrives, it interrupts the bot and drops the stale reply. Transcripts never go downstream: TTS would read them.
"""

import asyncio
from collections.abc import Awaitable, Callable
from typing import Protocol

from pipecat.frames.frames import (
    BotStartedSpeakingFrame,
    BotStoppedSpeakingFrame,
    Frame,
    InterimTranscriptionFrame,
    TranscriptionFrame,
    TTSSpeakFrame,
    VADUserStartedSpeakingFrame,
    VADUserStoppedSpeakingFrame,
)
from pipecat.processors.frame_processor import FrameDirection, FrameProcessor

from .agent_client import AgentError, EndReason, Reply
from .log import Log

# Mirrors MAX_UTTERANCE_LENGTH in @rdvia/shared.
MAX_UTTERANCE_LENGTH = 1500


class TurnAgent(Protocol):
    async def turn(self, seq: int, text: str) -> Reply: ...


Hangup = Callable[[EndReason], Awaitable[None]]


class RdviaTurn(FrameProcessor):
    def __init__(
        self,
        agent: TurnAgent,
        *,
        handoff_line: str,
        on_hangup: Hangup,
        log: Log,
        transcript_grace_s: float = 0.5,
        hangup_settle_s: float = 0.8,
        hangup_fallback_s: float = 20.0,
    ) -> None:
        super().__init__(name="RdviaTurn")
        self._agent = agent
        self._handoff_line = handoff_line
        self._on_hangup = on_hangup
        self._log = log
        self._grace_s = transcript_grace_s
        self._settle_s = hangup_settle_s
        self._fallback_s = hangup_fallback_s

        self._pending: list[str] = []
        self._seq = 0
        # Bumped on every barge-in: a reply for an older generation is dropped.
        self._generation = 0
        self._user_speaking = False
        self._bot_speaking = False
        self._awaiting_reply = False
        self._ending: EndReason | None = None
        self._hung_up = False
        self._flush_task: asyncio.Task[None] | None = None
        self._hangup_task: asyncio.Task[None] | None = None

    @property
    def turns(self) -> int:
        return self._seq

    async def say(self, text: str, *, then_hangup: EndReason | None = None) -> None:
        """Speak a line (greeting, handoff, time limit); optionally hang up once it has been said."""
        if self._ending is not None:
            return
        if then_hangup is not None:
            self.end_after_speaking(then_hangup)
        await self.push_frame(TTSSpeakFrame(text))

    async def process_frame(self, frame: Frame, direction: FrameDirection) -> None:
        await super().process_frame(frame, direction)

        if isinstance(frame, VADUserStartedSpeakingFrame):
            self._user_speaking = True
            await self._cancel_flush()
            if self._ending is None and (self._bot_speaking or self._awaiting_reply):
                self._generation += 1
                self._awaiting_reply = False
                await self.broadcast_interruption()
        elif isinstance(frame, VADUserStoppedSpeakingFrame):
            self._user_speaking = False
            self._schedule_flush()
        elif isinstance(frame, TranscriptionFrame):
            if frame.text.strip():
                self._pending.append(frame.text.strip())
            if not self._user_speaking:
                self._schedule_flush()
            return
        elif isinstance(frame, InterimTranscriptionFrame):
            return
        elif isinstance(frame, BotStartedSpeakingFrame):
            self._bot_speaking = True
            if self._hangup_task and not self._hangup_task.done() and self._ending is not None:
                # More audio of the last reply: wait for it to finish.
                await self.cancel_task(self._hangup_task)
                self._hangup_task = None
        elif isinstance(frame, BotStoppedSpeakingFrame):
            self._bot_speaking = False
            if self._ending is not None and not self._hung_up:
                self._schedule_hangup(self._settle_s)

        await self.push_frame(frame, direction)

    async def cleanup(self) -> None:
        await self._cancel_flush()
        if self._hangup_task:
            await self.cancel_task(self._hangup_task)
        await super().cleanup()

    def end_after_speaking(self, reason: EndReason) -> None:
        """Hang up once the bot has finished what it is saying (or is about to say)."""
        if self._ending is not None:
            return
        self._ending = reason
        # If the bot never starts or stops speaking (TTS failure), hang up anyway.
        self._schedule_hangup(self._fallback_s)

    def _schedule_hangup(self, delay_s: float) -> None:
        async def run() -> None:
            await asyncio.sleep(delay_s)
            if self._bot_speaking or self._hung_up or self._ending is None:
                return
            self._hung_up = True
            await self._on_hangup(self._ending)

        if self._hangup_task and not self._hangup_task.done():
            self._hangup_task.cancel()
        self._hangup_task = self.create_task(run(), "hangup")

    def _schedule_flush(self) -> None:
        if not self._pending or self._ending is not None:
            return
        if self._flush_task and not self._flush_task.done():
            self._flush_task.cancel()
        self._flush_task = self.create_task(self._flush_after_grace(), "flush")

    async def _cancel_flush(self) -> None:
        if self._flush_task and not self._flush_task.done():
            await self.cancel_task(self._flush_task)
        self._flush_task = None

    async def _flush_after_grace(self) -> None:
        # The final transcript can arrive shortly after VAD says the caller stopped.
        await asyncio.sleep(self._grace_s)
        if self._user_speaking or not self._pending or self._ending is not None:
            return
        text = " ".join(self._pending)[:MAX_UTTERANCE_LENGTH]
        self._pending.clear()
        self._seq += 1
        seq, generation = self._seq, self._generation
        self._awaiting_reply = True
        try:
            reply = await self._agent.turn(seq, text)
        except AgentError as err:
            self._log.error("voice turn failed", seq=seq, status=err.status, code=err.code)
            self._awaiting_reply = False
            await self.say(self._handoff_line, then_hangup="error")
            return
        if generation != self._generation:
            self._log.info("voice reply dropped", seq=seq)
            return
        self._awaiting_reply = False
        if reply.end:
            self.end_after_speaking("handoff")
        await self.push_frame(TTSSpeakFrame(reply.text))
