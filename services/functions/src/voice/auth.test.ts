import { describe, expect, it, vi } from "vitest";
import { signVoiceRequest, VOICE_SIGNATURE_HEADER, verifyVoiceRequest } from "./auth.js";
import { httpVoiceWorker } from "./worker.js";

const SECRET = "voice-secret";
const NOW = 1_796_630_400_000;
const body = Buffer.from(JSON.stringify({ action: "session", callId: "c1" }));

describe("voice request signing", () => {
  it("accepts its own signature on the same path and body", () => {
    const sig = signVoiceRequest(SECRET, "/voiceAgent", body, NOW);
    expect(sig).toMatch(/^t=1796630400,v1=[0-9a-f]{64}$/);
    expect(verifyVoiceRequest(SECRET, "/voiceAgent", body, sig, NOW + 1000)).toBe(true);
  });

  it("rejects another path, body, secret, a stale or future timestamp, and malformed headers", () => {
    const sig = signVoiceRequest(SECRET, "/voiceAgent", body, NOW);
    expect(verifyVoiceRequest(SECRET, "/v1/calls/connect", body, sig, NOW)).toBe(false);
    expect(verifyVoiceRequest(SECRET, "/voiceAgent", Buffer.from(`${body.toString()} `), sig, NOW)).toBe(false);
    expect(verifyVoiceRequest("other", "/voiceAgent", body, sig, NOW)).toBe(false);
    expect(verifyVoiceRequest(SECRET, "/voiceAgent", body, sig, NOW + 301_000)).toBe(false);
    expect(verifyVoiceRequest(SECRET, "/voiceAgent", body, sig, NOW - 301_000)).toBe(false);
    expect(verifyVoiceRequest(SECRET, "/voiceAgent", body, undefined, NOW)).toBe(false);
    expect(verifyVoiceRequest(SECRET, "/voiceAgent", body, "t=1,v1=zz", NOW)).toBe(false);
    expect(verifyVoiceRequest(SECRET, "/voiceAgent", body, sig.slice(0, -2), NOW)).toBe(false);
    expect(verifyVoiceRequest("", "/voiceAgent", body, signVoiceRequest("", "/voiceAgent", body, NOW), NOW)).toBe(
      false,
    );
  });

  it("matches the Python worker's scheme (fixed vector)", () => {
    // Same inputs in services/voice/tests/test_auth.py.
    expect(signVoiceRequest("s3cret", "/voiceAgent", '{"a":1}', 1_700_000_000_000)).toBe(
      "t=1700000000,v1=df39fadb9f1c19e8c6cf92c7531a43b425ae9661b680ab4a3c6ff90978e2e162",
    );
  });
});

describe("httpVoiceWorker", () => {
  const call = { callId: "c1", providerCallId: "wacid.X", phoneNumberId: "pn1" };

  it("posts a signed connect and maps the status", async () => {
    const f = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 202 }));
    const worker = httpVoiceWorker({ baseUrl: "https://voice.test/", secret: SECRET, now: () => NOW, fetch: f });
    await expect(worker.connect({ ...call, sdpOffer: "v=0" })).resolves.toBe("accepted");
    const [url, init] = f.mock.calls[0] ?? [];
    expect(url).toBe("https://voice.test/v1/calls/connect");
    const sent = Buffer.from(init?.body as string);
    const header = new Headers(init?.headers).get(VOICE_SIGNATURE_HEADER) ?? undefined;
    expect(verifyVoiceRequest(SECRET, "/v1/calls/connect", sent, header, NOW)).toBe(true);
    expect(JSON.parse(sent.toString())).toEqual({ ...call, sdpOffer: "v=0" });

    f.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await expect(worker.connect({ ...call, sdpOffer: "v=0" })).resolves.toBe("busy");
    f.mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(worker.connect({ ...call, sdpOffer: "v=0" })).resolves.toBe("failed");
    f.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(worker.connect({ ...call, sdpOffer: "v=0" })).resolves.toBe("failed");
  });

  it("swallows terminate failures", async () => {
    const f = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed"));
    const worker = httpVoiceWorker({ baseUrl: "https://voice.test", secret: SECRET, now: () => NOW, fetch: f });
    await expect(worker.terminate(call)).resolves.toBeUndefined();
    expect(f.mock.calls[0]?.[0]).toBe("https://voice.test/v1/calls/terminate");
  });
});
