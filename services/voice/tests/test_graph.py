import aiohttp

from rdvia_voice.graph import GraphCalls, filter_sdp

from .fakes import FakeGraph

SDP = "v=0\r\na=fingerprint:sha-256 AA:BB\r\na=fingerprint:sha-384 CC:DD\r\na=fingerprint:sha-512 EE\r\nm=audio 9\r\n"


def test_filter_sdp_keeps_only_sha256_fingerprints() -> None:
    assert filter_sdp(SDP) == "v=0\r\na=fingerprint:sha-256 AA:BB\r\nm=audio 9\r\n"


async def test_actions_post_the_documented_body() -> None:
    graph = await FakeGraph().start()
    try:
        async with aiohttp.ClientSession() as http:
            client = GraphCalls(http, graph.url + "/", "v26.0", "tok")
            assert await client.action("pn1", "wacid.1", "pre_accept", "sdp-answer")
            assert await client.action("pn1", "wacid.1", "terminate")
        assert graph.actions == [
            {
                "messaging_product": "whatsapp",
                "call_id": "wacid.1",
                "action": "pre_accept",
                "session": {"sdp_type": "answer", "sdp": "sdp-answer"},
                "_path": "/v26.0/pn1/calls",
            },
            {"messaging_product": "whatsapp", "call_id": "wacid.1", "action": "terminate", "_path": "/v26.0/pn1/calls"},
        ]
        assert graph.auth == ["Bearer tok", "Bearer tok"]
    finally:
        await graph.stop()


async def test_failure_is_false() -> None:
    graph = await FakeGraph(success=False).start()
    try:
        async with aiohttp.ClientSession() as http:
            assert not await GraphCalls(http, graph.url, "v26.0", "tok").action("pn1", "wacid.1", "accept", "x")
            # Unreachable host.
            assert not await GraphCalls(http, "http://127.0.0.1:9", "v26.0", "tok").action("pn1", "wacid.1", "reject")
    finally:
        await graph.stop()
