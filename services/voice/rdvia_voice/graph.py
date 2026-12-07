"""Minimal WhatsApp Calling API client: answer, reject and end calls.

``POST /<PHONE_NUMBER_ID>/calls`` with ``action`` ``pre_accept`` or ``accept`` (with the SDP answer), ``reject`` or
``terminate``; success is ``{"success": true}``. See
https://developers.facebook.com/docs/whatsapp/cloud-api/calling/user-initiated-calls
We do not use Pipecat's ``WhatsAppClient``: it is pinned to graph.facebook.com/v23.0 and logs caller numbers.
"""

from typing import Literal

import aiohttp

CallAction = Literal["pre_accept", "accept", "reject", "terminate"]


def filter_sdp(sdp: str) -> str:
    """WhatsApp accepts only SHA-256 DTLS fingerprints: drop the others (as Pipecat's client does)."""
    lines = [
        line
        for line in sdp.splitlines()
        if not (line.startswith("a=fingerprint:") and not line.startswith("a=fingerprint:sha-256"))
    ]
    return "\r\n".join(lines) + "\r\n"


class GraphCalls:
    def __init__(self, session: aiohttp.ClientSession, base_url: str, version: str, token: str) -> None:
        self._session = session
        self._base = f"{base_url.rstrip('/')}/{version}"
        self._token = token

    async def action(
        self, phone_number_id: str, provider_call_id: str, action: CallAction, sdp_answer: str | None = None
    ) -> bool:
        body: dict[str, object] = {"messaging_product": "whatsapp", "call_id": provider_call_id, "action": action}
        if sdp_answer is not None:
            body["session"] = {"sdp_type": "answer", "sdp": sdp_answer}
        try:
            async with self._session.post(
                f"{self._base}/{phone_number_id}/calls",
                json=body,
                headers={"Authorization": f"Bearer {self._token}"},
                timeout=aiohttp.ClientTimeout(total=10),
            ) as res:
                if res.status // 100 != 2:
                    return False
                data = await res.json(content_type=None)
                return isinstance(data, dict) and data.get("success") is True
        except (aiohttp.ClientError, TimeoutError, ValueError):
            return False
