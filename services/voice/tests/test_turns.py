import asyncio

from pipecat.frames.frames import (
    BotStartedSpeakingFrame,
    BotStoppedSpeakingFrame,
    InterimTranscriptionFrame,
    InterruptionFrame,
    TextFrame,
    TranscriptionFrame,
    TTSSpeakFrame,
    VADUserStartedSpeakingFrame,
    VADUserStoppedSpeakingFrame,
)
from pipecat.processors.frame_processor import FrameDirection
from pipecat.tests.utils import SleepFrame, run_test

from rdvia_voice.agent_client import AgentError, EndReason, Reply
from rdvia_voice.log import Log
from rdvia_voice.turns import RdviaTurn


class FakeAgent:
    def __init__(self, reply: Reply | None = None, delay: float = 0.0) -> None:
        self.turns: list[tuple[int, str]] = []
        self.reply = reply or Reply("Pour quel jour ?", False)
        self.delay = delay

    async def turn(self, seq: int, text: str) -> Reply:
        self.turns.append((seq, text))
        await asyncio.sleep(self.delay)
        if self.reply.text == "!error":
            raise AgentError(503)
        return self.reply


def t(text: str) -> TranscriptionFrame:
    return TranscriptionFrame(text=text, user_id="caller", timestamp="")


def make(agent: FakeAgent, hangups: list[EndReason]) -> RdviaTurn:
    async def on_hangup(reason: EndReason) -> None:
        hangups.append(reason)

    return RdviaTurn(
        agent,
        handoff_line="Au revoir",
        on_hangup=on_hangup,
        log=Log(),
        transcript_grace_s=0.05,
        hangup_settle_s=0.05,
        hangup_fallback_s=5,
    )


def spoken(frames: object) -> list[str]:
    return [f.text for f in frames if isinstance(f, TTSSpeakFrame)]  # type: ignore[attr-defined]


async def test_one_turn_per_utterance_and_transcripts_never_reach_tts() -> None:
    agent = FakeAgent()
    hangups: list[EndReason] = []
    down, _ = await run_test(
        make(agent, hangups),
        frames_to_send=[
            VADUserStartedSpeakingFrame(),
            InterimTranscriptionFrame(text="Bonj", user_id="caller", timestamp=""),
            t("Bonjour,"),
            t("je voudrais un rendez-vous"),
            VADUserStoppedSpeakingFrame(),
            SleepFrame(sleep=0.3),
        ],
    )
    assert agent.turns == [(1, "Bonjour, je voudrais un rendez-vous")]
    assert spoken(down) == ["Pour quel jour ?"]
    assert not [f for f in down if isinstance(f, TextFrame)]
    assert hangups == []


async def test_a_late_final_transcript_is_still_sent() -> None:
    agent = FakeAgent()
    await run_test(
        make(agent, []),
        frames_to_send=[
            VADUserStartedSpeakingFrame(),
            VADUserStoppedSpeakingFrame(),
            SleepFrame(sleep=0.02),
            t("Demain"),
            SleepFrame(sleep=0.3),
        ],
    )
    assert agent.turns == [(1, "Demain")]


async def test_barge_in_interrupts_and_drops_the_stale_reply() -> None:
    agent = FakeAgent(delay=0.3)
    down, up = await run_test(
        make(agent, []),
        frames_to_send=[
            VADUserStartedSpeakingFrame(),
            t("Bonjour"),
            VADUserStoppedSpeakingFrame(),
            SleepFrame(sleep=0.15),  # the reply is on its way
            VADUserStartedSpeakingFrame(),
            t("en fait demain"),
            VADUserStoppedSpeakingFrame(),
            SleepFrame(sleep=0.8),
        ],
    )
    assert [seq for seq, _ in agent.turns] == [1, 2]
    assert agent.turns[1] == (2, "en fait demain")
    assert spoken(down) == ["Pour quel jour ?"]  # only the reply to turn 2
    assert any(isinstance(f, InterruptionFrame) for f in up)


async def test_hangs_up_after_the_last_reply_has_been_spoken() -> None:
    agent = FakeAgent(reply=Reply("Quelqu'un vous rappellera.", True))
    hangups: list[EndReason] = []
    down, _ = await run_test(
        make(agent, hangups),
        frames_to_send=[
            VADUserStartedSpeakingFrame(),
            t("Je veux parler à quelqu'un"),
            VADUserStoppedSpeakingFrame(),
            SleepFrame(sleep=0.2),
            BotStartedSpeakingFrame(),
            SleepFrame(sleep=0.2),
            # The caller speaking over the goodbye neither interrupts it nor starts a turn.
            VADUserStartedSpeakingFrame(),
            t("Merci"),
            VADUserStoppedSpeakingFrame(),
            BotStoppedSpeakingFrame(),
            SleepFrame(sleep=0.3),
        ],
    )
    assert spoken(down) == ["Quelqu'un vous rappellera."]
    assert len(agent.turns) == 1
    assert hangups == ["handoff"]


async def test_agent_failure_says_the_handoff_line_and_ends_with_error() -> None:
    hangups: list[EndReason] = []
    down, _ = await run_test(
        make(FakeAgent(reply=Reply("!error", False)), hangups),
        frames_to_send=[
            VADUserStartedSpeakingFrame(),
            t("Bonjour"),
            VADUserStoppedSpeakingFrame(),
            SleepFrame(sleep=0.2),
            BotStartedSpeakingFrame(),
            BotStoppedSpeakingFrame(),
            SleepFrame(sleep=0.2),
        ],
    )
    assert spoken(down) == ["Au revoir"]
    assert hangups == ["error"]


async def test_upstream_frames_pass_through() -> None:
    _, up = await run_test(
        make(FakeAgent(), []),
        frames_to_send=[BotStartedSpeakingFrame(), BotStoppedSpeakingFrame()],
        frames_to_send_direction=FrameDirection.UPSTREAM,
    )
    assert [type(f) for f in up] == [BotStartedSpeakingFrame, BotStoppedSpeakingFrame]
