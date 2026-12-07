"""Request signing between the functions and the worker (ADR-0011), both directions.

Same scheme as ``services/functions/src/voice/auth.ts``: header ``X-Rdvia-Signature: t=<unix seconds>,v1=<hex>``,
HMAC-SHA256 with ``VOICE_SHARED_SECRET`` over ``<t>.<path>.<raw body>``. The path binds a signature to one endpoint;
the timestamp limits replay to +/- 5 minutes.
"""

import hashlib
import hmac
import re

SIGNATURE_HEADER = "x-rdvia-signature"
TOLERANCE_S = 300

_T = re.compile(r"^[0-9]{1,12}$")
_V1 = re.compile(r"^[0-9a-fA-F]{64}$")


def _digest(secret: str, t: str, path: str, body: bytes) -> str:
    mac = hmac.new(secret.encode(), f"{t}.{path}.".encode(), hashlib.sha256)
    mac.update(body)
    return mac.hexdigest()


def sign(secret: str, path: str, body: bytes, now_ms: int) -> str:
    t = str(now_ms // 1000)
    return f"t={t},v1={_digest(secret, t, path, body)}"


def verify(secret: str, path: str, body: bytes, header: str | None, now_ms: int) -> bool:
    if not secret or not body or not header:
        return False
    parts: dict[str, str] = {}
    for kv in header.split(","):
        key, _, value = kv.partition("=")
        parts[key.strip()] = value.strip()
    t = parts.get("t", "")
    v1 = parts.get("v1", "")
    if not _T.match(t) or not _V1.match(v1):
        return False
    if abs(now_ms / 1000 - int(t)) > TOLERANCE_S:
        return False
    return hmac.compare_digest(_digest(secret, t, path, body), v1.lower())
