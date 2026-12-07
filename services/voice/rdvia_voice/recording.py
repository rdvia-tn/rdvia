"""Call recordings (off by default, ADR-0011): a stereo WAV, caller on the left, bot on the right.

Uploaded to ``RECORDINGS_BUCKET`` at the path ``voiceAgent`` chose. Owners play it through a signed URL from the
dashboard; nothing else reads the bucket.
"""

import asyncio
import io
import wave
from typing import Protocol


def to_wav(pcm: bytes, sample_rate: int, num_channels: int) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(num_channels)
        w.setsampwidth(2)  # Pipecat audio frames are 16-bit PCM
        w.setframerate(sample_rate)
        w.writeframes(pcm)
    return buf.getvalue()


class RecordingStore(Protocol):
    async def upload(self, path: str, wav: bytes) -> None: ...


class GcsRecordingStore:
    """Google Cloud Storage with the VM's service account (Application Default Credentials)."""

    def __init__(self, bucket: str) -> None:
        # Imported here: tests and local runs without a bucket skip it.
        from google.cloud import storage  # type: ignore[attr-defined]  # noqa: PLC0415

        self._bucket = storage.Client().bucket(bucket)

    async def upload(self, path: str, wav: bytes) -> None:
        blob = self._bucket.blob(path)
        await asyncio.to_thread(blob.upload_from_string, wav, content_type="audio/wav")
