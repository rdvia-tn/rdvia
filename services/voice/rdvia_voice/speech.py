"""Speech services for one call, chosen from the session language (``VOICE_LANGUAGES`` in @rdvia/shared)."""

from pipecat.processors.frame_processor import FrameProcessor
from pipecat.services.google.stt import GoogleSTTService
from pipecat.services.google.tts import GoogleTTSService
from pipecat.transcriptions.language import Language

from .agent_client import Session
from .config import Settings


def build_stt(settings: Settings, session: Session) -> FrameProcessor:
    language = Language(session.stt_language)
    if settings.stt_provider == "whisper":
        # Optional extra (`uv sync --extra whisper`); Derja fine-tunes are listed in ADR-0011.
        from pipecat.services.whisper.stt import WhisperSTTService  # noqa: PLC0415

        return WhisperSTTService(
            settings=WhisperSTTService.Settings(model=settings.whisper_model, language=language),
        )
    return GoogleSTTService(
        location=settings.google_stt_location,
        settings=GoogleSTTService.Settings(model=settings.google_stt_model, languages=[language]),
    )


def build_speech(settings: Settings, session: Session) -> tuple[FrameProcessor, FrameProcessor]:
    return build_stt(settings, session), build_tts(session)


def build_tts(session: Session) -> FrameProcessor:
    return GoogleTTSService(
        settings=GoogleTTSService.Settings(voice=session.tts_voice, language=Language(session.tts_language)),
    )
