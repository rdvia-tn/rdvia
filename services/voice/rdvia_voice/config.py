"""Worker settings from the environment. Every variable is documented in ``.env.example``."""

import os
from dataclasses import dataclass
from typing import Literal

SttProvider = Literal["google", "whisper"]


@dataclass(frozen=True)
class Settings:
    # Secrets (Secret Manager, passed to the container as environment variables).
    voice_shared_secret: str
    whatsapp_access_token: str
    # The functions' voiceAgent URL, e.g. https://europe-west1-<project>.cloudfunctions.net/voiceAgent.
    voice_agent_url: str
    graph_base_url: str = "https://graph.facebook.com"
    graph_version: str = "v26.0"
    max_calls: int = 4
    stt_provider: SttProvider = "google"
    # Speech-to-Text V2 location: chirp_3 lists ar-TN in "eu".
    google_stt_location: str = "eu"
    google_stt_model: str = "chirp_3"
    # A CTranslate2 Whisper model (Hugging Face id or local path), required with STT_PROVIDER=whisper.
    whisper_model: str = ""
    recordings_bucket: str = ""
    # STUN/TURN for the WebRTC leg, comma separated (e.g. stun:stun.l.google.com:19302). Empty: host candidates only.
    ice_servers: tuple[str, ...] = ()
    # How long to wait for the media connection after pre-accept (Meta gives 30 to 60 s to answer).
    connect_timeout_s: float = 20.0
    # Hang up after this long without speech from either side.
    idle_timeout_s: float = 45.0
    log_level: str = "INFO"


def _required(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise RuntimeError(f"missing environment variable {name}")
    return value


def load_settings() -> Settings:
    env = os.environ
    stt = env.get("STT_PROVIDER", "google")
    if stt not in ("google", "whisper"):
        raise RuntimeError("STT_PROVIDER must be google or whisper")
    if stt == "whisper" and not env.get("WHISPER_MODEL", "").strip():
        raise RuntimeError("STT_PROVIDER=whisper needs WHISPER_MODEL (a CTranslate2 model)")
    return Settings(
        voice_shared_secret=_required("VOICE_SHARED_SECRET"),
        whatsapp_access_token=_required("WHATSAPP_ACCESS_TOKEN"),
        voice_agent_url=_required("VOICE_AGENT_URL"),
        graph_base_url=env.get("WHATSAPP_GRAPH_BASE_URL", Settings.graph_base_url),
        graph_version=env.get("WHATSAPP_GRAPH_VERSION", Settings.graph_version),
        max_calls=int(env.get("MAX_CALLS", str(Settings.max_calls))),
        stt_provider="whisper" if stt == "whisper" else "google",
        google_stt_location=env.get("GOOGLE_STT_LOCATION", Settings.google_stt_location),
        google_stt_model=env.get("GOOGLE_STT_MODEL", Settings.google_stt_model),
        whisper_model=env.get("WHISPER_MODEL", "").strip(),
        recordings_bucket=env.get("RECORDINGS_BUCKET", ""),
        ice_servers=tuple(s.strip() for s in env.get("ICE_SERVERS", "").split(",") if s.strip()),
        connect_timeout_s=float(env.get("CONNECT_TIMEOUT_S", str(Settings.connect_timeout_s))),
        idle_timeout_s=float(env.get("IDLE_TIMEOUT_S", str(Settings.idle_timeout_s))),
        log_level=env.get("LOG_LEVEL", Settings.log_level),
    )
