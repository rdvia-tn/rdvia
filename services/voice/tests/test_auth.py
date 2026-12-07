from rdvia_voice.auth import sign, verify

NOW = 1_700_000_000_000


def test_matches_the_typescript_signer() -> None:
    # Same vector as services/functions/src/voice/auth.test.ts.
    assert sign("s3cret", "/voiceAgent", b'{"a":1}', NOW) == (
        "t=1700000000,v1=df39fadb9f1c19e8c6cf92c7531a43b425ae9661b680ab4a3c6ff90978e2e162"
    )


def test_verifies_its_own_signature() -> None:
    header = sign("s3cret", "/v1/calls/connect", b"{}", NOW)
    assert verify("s3cret", "/v1/calls/connect", b"{}", header, NOW)
    assert verify("s3cret", "/v1/calls/connect", b"{}", header.upper().replace("T=", "t=").replace("V1=", "v1="), NOW)


def test_rejects_wrong_secret_path_body_or_time() -> None:
    header = sign("s3cret", "/v1/calls/connect", b"{}", NOW)
    assert not verify("other", "/v1/calls/connect", b"{}", header, NOW)
    assert not verify("s3cret", "/v1/calls/terminate", b"{}", header, NOW)
    assert not verify("s3cret", "/v1/calls/connect", b'{"x":1}', header, NOW)
    assert not verify("s3cret", "/v1/calls/connect", b"{}", header, NOW + 301_000)
    assert verify("s3cret", "/v1/calls/connect", b"{}", header, NOW + 299_000)


def test_rejects_missing_or_malformed_input() -> None:
    header = sign("s3cret", "/p", b"{}", NOW)
    assert not verify("", "/p", b"{}", header, NOW)
    assert not verify("s3cret", "/p", b"", header, NOW)
    assert not verify("s3cret", "/p", b"{}", None, NOW)
    assert not verify("s3cret", "/p", b"{}", "t=abc,v1=00", NOW)
    assert not verify("s3cret", "/p", b"{}", "v1=" + "0" * 64, NOW)
